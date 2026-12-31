import React, { useMemo, useState } from 'react';
import { api, unwrap, useAction, useStore } from './data';
import { Advanced, Badge, KV, LoadState, Rows, SiteSelect, Table, day, fmt } from './ui';
import { Readable } from '../../../RichText';
import { QA_PHASES, findingsOf, nextSearchView, quickAuditView, sessionState, sourceRows } from './model.mjs';
import { Back, Head, Notice, useKeepScroll } from './industryUi';
import { Failure, ReviewBadge, anchorOf, useEvidenceReview, useRun } from './researchUi';
import { sourceGroups } from './researchModel.mjs';
import { QuickAudit, toolActions, useTools } from '../../market-research/ToolReadiness';
import { DataTab } from '../../skill-ecosystem/DataImport';

/** Nguồn dữ liệu: what the report stands on, what it still lacks and how to get it. Technical facts only on demand. */

const TOOL_LABEL = { serp_search: 'Kết quả Google (SerpApi)', trend_search: 'Xu hướng tìm kiếm' };
const GL = { vn: 'Việt Nam', us: 'Hoa Kỳ' };
const HL = { vi: 'tiếng Việt', en: 'tiếng Anh' };
const DEVICE = { desktop: 'máy tính', mobile: 'điện thoại' };
const CONNECTION = { verified: ['Đã xác minh', 'ok'], connected: ['Đã kết nối', 'info'], none: ['Chưa kết nối', ''], loading: ['Đang tải…', null], unknown: ['Không đọc được', null], not_needed: ['Không cần kết nối', null] };

function MissBadge({ value, onClick, testId }) {
  if (!value) return <span className={`p2-miss ${value === 0 ? 'zero' : 'none'}`} data-p2-miss={testId} data-p2-miss-value={value === 0 ? '0' : ''}>{value === 0 ? 0 : '—'}</span>;
  return <button type="button" className="p2-miss hot" onClick={onClick} title="Xem các phát hiện thiếu bằng chứng cần nguồn này" data-p2-miss={testId} data-p2-miss-value={value}>{value} phát hiện</button>;
}

/** What was done with the evidence of one capability; never a statement about how much evidence is missing. */
function SourceWork({ row, state, open }) {
  const w = row.work;
  if (!w) return <span className="p2-note" data-p2-work={row.key}>{state === 'error' ? 'Không đọc được' : 'Đang tải…'}</span>;
  const parts = [w.evaluated ? `${w.evaluated} đã đánh giá` : null, w.skipped ? `${w.skipped} đã bỏ qua` : null, w.waiting ? `${w.waiting} chờ bằng chứng` : null].filter(Boolean);
  return (
    <span data-p2-work={row.key} data-p2-new-ev={row.key} data-p2-new-ev-value={row.stored ? row.fresh : ''}>
      {w.pending > 0 && <button type="button" className="p2-link" onClick={() => open('reaudit')}><Badge tone="warn">{w.pending} chờ đánh giá lại</Badge></button>}
      {(parts.length > 0 || !w.pending) && <span className="p2-note">{w.pending > 0 ? ' ' : ''}{parts.join(', ') || '—'}</span>}
    </span>
  );
}

export function Sources({ ctx, sess, session, open }) {
  const st = sessionState(sess.data);
  const host = useKeepScroll(`${ctx.cluster.key}:rs-sources`);
  const tools = useTools(anchorOf(ctx.cluster), st.ref, ctx.provider);
  const ta = { ...toolActions({ tools, onGo: (t) => ctx.go(t), setQa: () => open('audit') }), importData: () => open('import') };
  const hi = ctx.nav.params.capability || null;
  const ev = useEvidenceReview(st.ref, sess.data);
  const run = useRun(st.ref);
  const rv = session === sess.data ? ev.review : null;
  const next = nextSearchView(rv);
  const toolsState = tools.error ? 'error' : tools.loading || !tools.data ? 'loading' : 'ready';
  const rows = sourceRows(session, tools.data, { toolsState, review: rv });
  const groups = useMemo(() => sourceGroups(session), [session]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const missing = rows.filter((r) => r.missing > 0);
  const red = findingsOf(session).filter((f) => f.claim === 'missing_evidence').length;
  const serp = rows.find((r) => r.key === 'serp_snapshot');
  const qa = tools.data && tools.data.quick_audit && tools.data.quick_audit.agent;
  const pending = rv ? rv.counts.pending + rv.counts.stale + rv.counts.failed : 0;
  const searchable = (r) => (r.key === 'serp_snapshot' || r.key === 'trend_tool') && r.connected;
  const act = (r) => (searchable(r) ? <button type="button" className="p2-link" onClick={() => open('audit')} data-p2-cap-act={r.key}>Tìm thêm bằng chứng</button> : r.key === 'imported_research' ? <button type="button" className="p2-link" onClick={ta.importData} data-p2-cap-act={r.key}>Nhập dữ liệu</button> : r.connection === 'none' && !r.stored ? <button type="button" className="p2-link" onClick={() => ta.configure()} data-p2-cap-act={r.key}>Kết nối công cụ</button> : null);
  const state = (r) => [r.key === 'imported_research' ? (r.stored ? null : 'Chưa nhập') : CONNECTION[r.connection][0], r.stored ? `${r.stored} mẫu đã lưu` : null].filter(Boolean).join(', ');
  return (
    <div className="ik-sheet" ref={host} data-rs-screen="sources">
      <Back onClick={() => open('main')} />
      <Head title="Nguồn dữ liệu" testId="sources" meta={[`${fmt(total)} nguồn đã có`, missing.length ? `${fmt(missing.length)} loại nguồn còn thiếu` : 'Không thiếu nguồn nào']} text="Những gì báo cáo dựa vào và phần cần bổ sung để kết luận chắc hơn."
        actions={<button type="button" className="p2-btn ghost" onClick={ta.importData} data-p2-secondary="import">Nhập dữ liệu SEO</button>} />
      {pending > 0
        ? <Notice tone="warn" testId="sources-reaudit" title={`${rv.new_evidence} bằng chứng mới chưa được đánh giá`} text={`${pending} phát hiện chờ Agent đánh giá lại. Bước này không tốn lượt tìm kiếm.`}><button type="button" className="p2-btn" onClick={() => open('reaudit')} data-p2-primary="reaudit">Xem phần đánh giá lại</button></Notice>
        : rv && rv.counts.proposed > 0
        ? <Notice testId="sources-proposals" title={`${rv.counts.proposed} đề xuất cập nhật chờ bạn xem`} text="Agent đã đánh giá lại các phát hiện có bằng chứng mới."><button type="button" className="p2-btn" onClick={() => open('reaudit')} data-p2-primary="reaudit">Xem đề xuất</button></Notice>
        : rv && next.allowed && serp && serp.connected && missing.some(searchable)
        ? <Notice testId="sources-qa" title="Agent có thể tìm thêm kết quả Google" text={`Dùng lại dữ liệu đã lưu trước, tối đa ${(qa && qa.max_requests) || 3} lượt tìm kiếm mới.`}><button type="button" className="p2-btn ghost" onClick={() => open('audit')} data-p2-primary="audit">Xem phạm vi</button></Notice>
        : null}
      {(tools.error || (tools.data && tools.data.tools_error)) && <div data-p2-error="tools"><Notice tone="err" testId="tools" title="Không đọc được trạng thái kết nối" text="Bằng chứng đã lưu vẫn dùng được." detail={tools.error || tools.data.tools_error.message}><button type="button" className="p2-btn ghost" disabled={tools.loading} onClick={() => tools.reload({ refresh: true })} data-p2-retry="tools">Thử lại</button></Notice></div>}
      {ev.status === 'error' && !ev.review && <div data-p2-error="sources-evidence"><Notice tone="err" testId="sources-evidence" title="Không đọc được bằng chứng đã lưu trên máy này"><button type="button" className="p2-btn ghost" onClick={ev.reload} data-p2-retry="sources-evidence">Thử lại</button></Notice></div>}
      {run && run.notes.map((n) => <Notice key={n} tone="warn" testId="sources-gsc-missed" title={n} text="Số liệu Search Console chung của các website này vẫn được dùng." />)}
      <div className="rs-two">
        <section data-p2-card="sources-have">
          <h3>Đã có</h3>
          {!groups.length && <p className="ik-quiet">Báo cáo chưa ghi nguồn nào.</p>}
          {groups.map((g) => <SourceGroup key={g.type} g={g} />)}
        </section>
        <section data-p2-card="sources-missing">
          <h3>Còn thiếu</h3>
          {red > 0 && <p className="ik-quiet" data-p2-tools-advisory="1">{red} phát hiện chưa đủ căn cứ. Thiếu công cụ chỉ là cảnh báo: bạn vẫn duyệt được báo cáo và làm bước tiếp theo.</p>}
          {!missing.length && <p className="ik-quiet">Không có phát hiện nào thiếu bằng chứng.</p>}
          {missing.map((r) => (
            <div key={r.key} className={`rs-miss${hi === r.key ? ' on' : ''}`} data-rs-missing={r.key}>
              <span><b>{r.label}</b><em>{state(r)}</em></span>
              <MissBadge value={r.missing} testId={r.key} onClick={() => open('list', { capability: r.key, claim: null, from: 'sources' })} />
              <span className="rs-miss-act">{act(r)}</span>
            </div>
          ))}
        </section>
      </div>
      <Advanced label="Chi tiết kỹ thuật: kết nối và bằng chứng đã lưu" testId="sources-tech">
        {() => (
          <>
            <Table testId="sources" rowKey={(r) => r.key} rows={rows} columns={[
              { key: 'label', label: 'Loại nguồn', strong: true, render: (r) => <span data-p2-cap={r.key}>{r.label}</span> },
              { key: 'conn', label: 'Kết nối', render: (r) => { const [text, tone] = CONNECTION[r.connection]; return <span data-p2-conn={r.key} data-p2-conn-state={r.connection}>{tone == null || r.connection === 'none' ? <span className="p2-note">{text}</span> : <Badge tone={tone}>{text}</Badge>}</span>; } },
              { key: 'ev', label: 'Bằng chứng đã lưu', render: (r) => <span className={r.stored ? '' : 'p2-note'} data-p2-stored={r.key} data-p2-stored-value={r.stored == null ? '' : r.stored}>{!r.tracked ? '—' : r.stored == null ? ((r.key === 'imported_research' ? toolsState : ev.status) === 'error' ? 'Không đọc được' : 'Đang tải…') : r.stored ? `${r.stored} mẫu${r.expired ? `, ${r.expired} hết hạn` : ''}` : 'Chưa có'}</span> },
              { key: 'work', label: 'Xử lý', render: (r) => <SourceWork row={r} state={ev.status} open={open} /> },
            ]} />
            <button type="button" className="p2-link" onClick={() => ta.configure()} data-p2-go="configure">Mở cài đặt kết nối trên SEO-OPS</button>
          </>
        )}
      </Advanced>
    </div>
  );
}

function SourceGroup({ g }) {
  const [all, setAll] = useState(false);
  return (
    <details className="rs-group" data-rs-group={g.type} data-rs-value={g.items.length}>
      <summary><b>{g.label}</b><span>{fmt(g.items.length)} nguồn</span><em>{g.used ? `${fmt(g.used)} được dẫn trong phát hiện` : 'Chưa được dẫn'}</em></summary>
      <ul>
        {(all ? g.items : g.items.slice(0, 8)).map((s) => <li key={s.ref}><span>{s.title}{s.url && <code className="rs-url">{s.url}</code>}</span><em>{[s.cited ? `${s.cited} phát hiện` : null, s.at ? day(s.at) : null].filter(Boolean).join(', ')}</em></li>)}
      </ul>
      {g.items.length > 8 && <button type="button" className="p2-link" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `Xem đủ ${g.items.length} nguồn`}</button>}
    </details>
  );
}

/** The existing SEO data import, opened here so the way back is one click. Data always belongs to one website. */
export function ImportData({ ctx, open }) {
  const { cluster } = ctx;
  const store = useStore();
  const [siteId, setSiteId] = useState(anchorOf(cluster));
  const fromList = ctx.nav.params.from === 'list';
  // A tool's guide opens the import for that tool; closing the wizard leaves the plain import screen.
  const [vendor, setVendor] = useState(ctx.nav.params.vendor || null);
  return (
    <div className="ik-sheet" data-rs-screen="import">
      <Back label={fromList ? 'Phát hiện nghiên cứu' : 'Nguồn dữ liệu'} onClick={() => open(fromList ? 'list' : 'sources')} />
      <Head title="Nhập dữ liệu SEO" testId="import" text="Dữ liệu nhập ở đây được dùng cho lần nghiên cứu tiếp theo; báo cáo hiện tại không tự thay đổi." />
      <div className="ik-tools"><label className="rs-site">Website <SiteSelect sites={cluster.sites} value={siteId} onChange={setSiteId} testId="import" /></label></div>
      <DataTab key={siteId} siteId={siteId} rev={0} onChanged={() => store.invalidate('mr:ov:')} initialVendor={vendor} onConsumedVendor={() => setVendor(null)} />
    </div>
  );
}

// ───────────── Tìm thêm bằng chứng (Quick Audit) ─────────────

export function AuditScreen({ ctx, sess, open }) {
  const session = sess.data;
  const st = sessionState(session);
  const tools = useTools(anchorOf(ctx.cluster), st.ref, ctx.provider);
  const act = useAction();
  const qa = (tools.data && tools.data.quick_audit) || null;
  const ag = (qa && qa.agent) || null;
  const sb = ag && ag.server_budget;
  const sel = ctx.provider ? (ctx.providers.find((p) => p.id === ctx.provider) || { id: ctx.provider, label: ctx.provider }) : null;
  const expected = ag ? Math.min(ag.max_requests, sb && sb.remaining_today != null ? sb.remaining_today : ag.max_requests) : null;
  const ev = useEvidenceReview(st.ref, session);
  const next = nextSearchView(ev.review);
  const [expand, setExpand] = useState(false);
  // Anti-loop: the button follows the lifecycle (re-audit first, then gaps / expired evidence / Owner expansion).
  const why = !ag ? null : !sel ? 'Chưa chọn Agent Provider ở thanh trên cùng.' : !ev.review && ev.status !== 'error' ? 'Đang đọc bằng chứng đã lưu…' : !next.allowed && !(next.expand && expand) ? next.reason : next.mode !== 'gaps' && !ag.findings.length && !(ag.trend_findings || []).length ? 'Không có phát hiện nào cần dữ liệu SERP hoặc xu hướng.' : sb && sb.remaining_today === 0 && !ag.stored_evidence ? 'Đã hết giới hạn tìm kiếm trong ngày.' : null;
  // The run itself lives in the main process (toolReadiness().quick_audit.agent): leaving and reopening the screen
  // shows the same phase or outcome; the start call only says it began.
  const view = quickAuditView(ag);
  const statements = useMemo(() => new Map(findingsOf(session).map((f) => [f.uid, f.statement])), [session]);
  const run = () => act.run('run', async () => { await unwrap(api.marketResearch.serpAgentAudit(st.ref, { providerId: sel ? sel.id : null, ...(next.expand && expand ? { expand: true } : {}) })); tools.reload(); });
  const stop = () => act.run('stop', async () => { await unwrap(api.marketResearch.stopAudit(st.ref)); tools.reload(); });
  const retryLabel = next.mode === 'run' && view && view.state !== 'running' && view.canRetry ? 'Thử lại' : { 'Chạy Quick Audit': 'Bắt đầu tìm', 'Thử lại Quick Audit': 'Thử lại' }[next.label] || next.label;
  const pendingN = ev.review ? ev.review.counts.pending + ev.review.counts.stale + ev.review.counts.failed : 0;
  const budgetText = expected != null ? `Lượt tiếp theo: tối đa ${expected} lượt tìm kiếm mới${sb && sb.daily_cap != null ? `, hôm nay còn ${sb.remaining_today != null ? sb.remaining_today : sb.daily_cap - sb.used_today}/${sb.daily_cap}` : ''}.` : null;
  const finding = (uid) => open('finding', { uid, from: 'audit' });
  return (
    <div className="ik-sheet" data-rs-screen="audit">
      <Back label="Nguồn dữ liệu" onClick={() => open('sources')} />
      <Head title="Tìm thêm bằng chứng" testId="audit" text="Agent tìm trên Google cho các phát hiện còn thiếu và lưu lại làm bằng chứng. Phát hiện không tự thay đổi." />
      {!tools.data && <LoadState state={tools.error ? { status: 'error', message: tools.error } : { status: 'loading' }} what="phạm vi kiểm tra" onRetry={() => tools.reload()} testId="audit-tools" />}
      {view && view.state === 'running'
        ? <Notice testId="audit-running" title={view.label} text={`${view.provider ? `${view.provider.label}. ` : ''}Đã dùng ${view.used}${view.max != null ? `/${view.max}` : ''} lượt tìm kiếm, dùng lại ${view.reused} bằng chứng.`}><button type="button" className="p2-btn ghost" onClick={stop} disabled={!!act.busy} data-p2-secondary="qa-stop">{act.busy === 'stop' ? 'Đang dừng…' : 'Dừng'}</button></Notice>
        : next.mode === 'reaudit_first' && pendingN > 0
        ? <Notice tone="warn" testId="audit-reaudit-first" title={`${pendingN} phát hiện có bằng chứng mới chờ đánh giá lại`} text="Đánh giá lại trước; bước này không tốn lượt tìm kiếm."><button type="button" className="p2-btn" onClick={() => open('reaudit')} data-p2-primary="qa-reaudit">Xem phần đánh giá lại</button></Notice>
        : ag && <Notice tone={why ? 'warn' : ''} testId="audit-run" title={why && next.mode !== 'expand' ? 'Chưa thể tìm' : next.mode === 'expand' ? 'Bằng chứng hiện có đã được đánh giá' : 'Sẵn sàng tìm'} text={[why || next.reason || 'Bằng chứng còn hạn được dùng lại miễn phí.', budgetText].filter(Boolean).join(' ')}><button type="button" className="p2-btn" onClick={run} disabled={!!why || !!act.busy} title={why} data-p2-primary="qa-run">{act.busy === 'run' ? 'Đang khởi động…' : retryLabel}</button></Notice>}
      {next.mode === 'expand' && view && view.state !== 'running' && (
        <label className="p2-check rs-expand" data-p2-qa-expand="1"><input type="checkbox" checked={expand} onChange={(e) => setExpand(e.target.checked)} /> <span>Tôi muốn mở rộng mẫu nghiên cứu (tốn thêm lượt tìm kiếm).</span></label>
      )}
      <Failure act={act} testId="qa-start" />
      {view && view.state === 'running' && <QaPhases phase={view.phase} />}
      {next.mode === 'gaps' && next.gaps.length > 0 && (
        <section className="ik-part" data-p2-card="qa-gaps"><h3>Phần còn thiếu sau khi đánh giá lại</h3>
          <Rows items={next.gaps.map((g) => ({ key: g.finding, main: statements.get(g.finding) || g.finding, side: g.gaps.slice(0, 2).join('; '), onClick: () => finding(g.finding) }))} testId="qa-gaps" />
        </section>
      )}
      {view && view.state !== 'running' && <QaOutcome view={view} statements={statements} byFinding={ev.byFinding} onFinding={finding} onReaudit={() => open('reaudit')} />}
      {ag && (
        <section className="ik-part" data-p2-card="audit-scope"><h3>Phạm vi</h3>
          <KV items={[
            { label: 'Phát hiện cần kiểm tra', value: `${ag.findings.length} cần kết quả Google${(ag.trend_findings || []).length ? `, ${ag.trend_findings.length} cần xu hướng` : ''}` },
            { label: 'Thị trường', value: [GL[(qa.defaults && qa.defaults.gl) || 'vn'] || (qa.defaults && qa.defaults.gl), HL[(qa.defaults && qa.defaults.hl) || 'vi'] || (qa.defaults && qa.defaults.hl), DEVICE[(qa.defaults && qa.defaults.device) || 'desktop'] || (qa.defaults && qa.defaults.device)].join(', '), plain: true },
            { label: 'Công cụ', value: (ag.tools || ['serp_search']).map((t) => TOOL_LABEL[t] || t).join(', '), plain: true },
            { label: 'Mẫu còn hạn', value: `${ag.stored_evidence || 0} bằng chứng đã lưu`, plain: true },
            { label: 'Giới hạn kết luận', value: 'Chỉ là mẫu, không đại diện toàn thị trường', plain: true },
          ]} />
        </section>
      )}
      {tools.data && <Advanced label="Kiểm tra thủ công (nâng cao)" testId="audit-manual">{() => <QuickAudit tools={tools} sessionRef={st.ref} onClose={() => open('sources')} provider={ctx.provider} providers={ctx.providers} />}</Advanced>}
    </div>
  );
}

function QaPhases({ phase }) {
  const at = QA_PHASES.findIndex((p) => p.id === phase);
  return (
    <div className="p2-qa-phases" data-p2-qa-phase={phase}>
      {QA_PHASES.map((p, i) => <span key={p.id} className={`p2-qa-phase${i < at ? ' done' : i === at ? ' on' : ''}`}>{p.label}</span>)}
    </div>
  );
}

/** Outcome of the last search: numbers, the agent's synthesis, what got evidence, what still lacks it. */
function QaOutcome({ view: v, statements, byFinding = new Map(), onFinding, onReaudit }) {
  const name = (uid) => statements.get(uid) || uid;
  return (
    <>
      <section className="ik-part" data-p2-card="qa-outcome">
        <h3>Lần tìm gần nhất <Badge tone={v.tone}>{v.label}</Badge></h3>
        <div data-p2-qa-status={v.state} />
        {v.error && (
          <div className="p2-inline-err" data-p2-qa-error={v.error.kind}>
            <b>{v.error.cause}</b>{v.evidenceKept ? ` Đã giữ ${v.evidenceKept} bằng chứng thu thập được.` : ''}
          </div>
        )}
        <KV items={[
          { label: 'Thời điểm', value: v.endedAt || v.startedAt ? day(v.endedAt || v.startedAt) : null, empty: '—' },
          { label: 'Từ khóa đã tìm', value: String(v.queries), testId: 'qa-queries' },
          { label: 'Bằng chứng mới', value: String(v.newEvidence), testId: 'qa-new' },
          { label: 'Bằng chứng dùng lại', value: String(v.reused), testId: 'qa-reused' },
          { label: 'Lượt tìm kiếm đã dùng', value: `${v.used}${v.max != null ? `/${v.max}` : ''}`, testId: 'qa-used' },
          ...(v.refused ? [{ label: 'Bị từ chối do giới hạn', value: String(v.refused) }] : []),
          ...(v.quotaStop ? [{ label: 'Dừng vì giới hạn', value: v.quotaStop, plain: true }] : []),
        ]} />
      </section>
      {(v.summary || v.improved.length > 0) && (
        <section className="ik-part" data-p2-card="qa-summary"><h3>Phát hiện có thêm bằng chứng</h3>
          {v.summary && <div className="p2-note" data-p2-qa-notes="1"><Readable text={v.summary} /></div>}
          <Rows items={v.improved.map((f) => ({ key: f.finding, main: name(f.finding), side: <>{f.observations.length} nhận xét<ReviewBadge row={byFinding.get(f.finding)} /></>, onClick: () => onFinding(f.finding) }))} testId="qa-improved" empty="Chưa phát hiện nào có thêm bằng chứng." />
          {v.improved.length > 0 && <div className="p2-note">Bằng chứng mới không tự sửa phát hiện. <button type="button" className="p2-link" onClick={onReaudit} data-p2-go="qa-reaudit">Đánh giá lại các phát hiện này</button></div>}
        </section>
      )}
      {v.stillMissing.length > 0 && (
        <section className="ik-part" data-p2-card="qa-missing"><h3>Vẫn thiếu bằng chứng ({v.stillMissing.length})</h3>
          <Rows items={v.stillMissing.map((f) => ({ key: f, main: name(f), side: 'Xem ›', onClick: () => onFinding(f) }))} testId="qa-still-missing" />
        </section>
      )}
      {(v.error || v.calls.length > 0) && (
        <Advanced label="Chi tiết lần chạy" testId="qa-details">
          {() => (
            <div className="p2-qa-details" data-p2-qa-details="1">
              {v.provider && <div>Agent: {v.provider.label}{v.provider.model ? ` / ${v.provider.model}` : ''}</div>}
              {v.error && <div><b>Lỗi:</b> <code>{v.error.kind}</code> {v.error.message}</div>}
              {v.issues.length > 0 && <div><b>Lỗi định dạng:</b> {v.issues.slice(0, 5).map((i) => i.message).join('; ')}</div>}
              {v.calls.length > 0 && <ul>{v.calls.map((c, i) => <li key={i}>{c.tool === 'trend_search' ? 'Xu hướng' : 'Google'} “{c.query}”, {c.result}{c.error ? `, ${c.error}` : ''}</li>)}</ul>}
              <div className="p2-note">Mã lượt chạy: {v.id}</div>
            </div>
          )}
        </Advanced>
      )}
    </>
  );
}
