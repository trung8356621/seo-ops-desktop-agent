import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { Advanced, LoadState, day, fmt } from './ui';
import { DETAILS, Explorer } from './IndustryDetails';
import { Compare, VersionHistory } from './IndustryCompare';
import { Back, Head, Notice, StaleNotice, RunNotice, StepList, industryRuns, setView, useIndustryRun, useKept, useKeepScroll } from './industryUi';
import { EXPAND_PARTS, PART_LABEL, STEPS, catalogOutdated, groupBars, industryCounts, industryData, industryFlow, partVersions, slug, updatedAt } from './industryModel.mjs';
import { assetBars, openState } from './model.mjs';
import { IndustryView } from '../../IndustryView';
import './industry.css';

/**
 * Kiến thức ngành (one cluster of websites): the shared base of customers, products, expertise groups, topics and ideas.
 *   Tổng quan → one detail list (search, direct filters, item beside the list) → Quay lại. No further level.
 *   Cập nhật → phân tích → thay đổi được đề xuất → áp dụng / giữ bản đang dùng.
 * The overview draws from industry.summary() alone; the heavier workspace read fills details and proposals later, with
 * its own loading and error. A failed read is always an error with Retry, never "chưa thiết lập".
 */

export function IndustryModule({ ctx }) {
  const { cluster, nav, go } = ctx;
  const key = cluster ? cluster.key : null;
  const sum = useResource(key ? `ind:summary:${key}` : null, () => unwrap(api.industry.summary(key)));
  const versions = useResource(key ? `ind:ws:${key}` : null, () => unwrap(api.industry.workspace(key)));
  const ws = useMemo(() => bothReads(sum, versions), [sum, versions]);
  const [kept, keep] = useKept(key);
  const flow = useMemo(() => industryFlow(sum.data, ws.data, kept), [sum.data, ws.data, kept]);
  const data = useMemo(() => (ws.data ? industryData(ws.data) : null), [ws.data]);
  const view = (screen) => `${key}:${screen}`;
  const screen = nav.screen;
  /** Opens a list from the overview (from = null) or from an item of another list. */
  const open = (target, v = {}, from = null) => { setView(view(target), { q: '', page: v.sel ? null : 1, sel: null, kind: '', groupId: '', scroll: 0, ...v }); go('industry', target, from ? { from } : {}); };
  const home = () => go('industry');

  if (!cluster) return <Setup ctx={ctx} />;
  if (!sum.data) return <LoadState state={sum.status === 'error' ? sum : { status: 'loading' }} what="kiến thức ngành" onRetry={sum.reload} testId="industry-summary" />;
  if (DETAILS[screen]) {
    const from = DETAILS[nav.params.from] ? nav.params.from : null;
    return <Explorer key={screen} screen={screen} viewId={view(screen)} data={data} ws={ws} from={from} onBack={() => (from ? go('industry', from) : home())} open={(target, v) => open(target, v, screen)} />;
  }
  if (screen === 'diff') return <Compare key={nav.params.version || 'review'} ctx={ctx} ws={ws} kept={kept} onKeep={keep} viewId={view('diff')} onBack={() => (nav.params.version ? go('industry', 'history') : home())} />;
  if (screen === 'history') return <VersionHistory ws={ws} kept={kept} viewId={view('history')} onBack={home} onOpen={(version) => { setView(view('diff'), {}); go('industry', 'diff', { version }); }} onReview={(part) => { keep({ [part]: 0 }); go('industry', 'diff'); }} />;
  if (screen === 'update') return <Update ctx={ctx} sum={sum} ws={ws} flow={flow} onBack={home} />;
  if (!flow.usable) return <Setup ctx={ctx} sum={sum} ws={ws} flow={flow} />;
  return <Overview ctx={ctx} sum={sum} ws={ws} flow={flow} viewId={view('main')} open={open} />;
}

/** The next step needs the numbers and the versions of the same moment: while one is still being read again (or failed), neither is final. */
const bothReads = (sum, ws) => (sum.data && sum.status !== 'ready' && ws.status === 'ready' ? { ...ws, status: sum.status, message: sum.message, kind: sum.kind, reload: () => { sum.reload(); ws.reload(); } } : ws);

/** The previous full screens, kept working for grouping websites and technical work. */
function IndustryLegacy({ ctx, open = false }) {
  return (
    <Advanced label="Công cụ quản lý đầy đủ (gán website vào ngành hàng, tạo lại từng phần)" testId="industry-legacy" open={open}>
      {() => <IndustryView siteId={null} dataLanguage="all" provider={ctx.provider} providers={ctx.providers} siteLabel="Phạm vi cụm" resourceCount={ctx.resourceCount} onGo={(t) => ctx.go(t)} onLifecycleChanged={ctx.onLifecycleChanged} />}
    </Advanced>
  );
}

const providerKind = (ctx) => ((ctx.providers || []).find((p) => p.id === ctx.provider) || {}).kind || 'acp';

/** Starts an analysis with what this cluster already has; the result is saved as a proposal. */
function useAnalyze(ctx, ws) {
  const [error, setError] = useState(null);
  const analyze = async (parts, notes = '') => {
    setError(null);
    try {
      return await industryRuns.start({ key: ctx.cluster.key, name: (ws.data && ws.data.name) || ctx.cluster.name, parts, notes: notes.trim(), provider: ctx.provider, providerKind: providerKind(ctx), seed: (ws.data && ws.data.generation_seed) || {} });
    } catch (e) { setError(e.message); return null; }
  };
  return { analyze, error };
}

// ───────────── Tổng quan ─────────────

const NEXT = {
  core: { title: 'Cần phân tích khách hàng và sản phẩm', act: 'Phân tích ngành hàng' },
  expand: { title: 'Cần mở rộng chủ đề và chuẩn hóa tên gọi', act: 'Phân tích tiếp' },
  catalog: { title: 'Cần xếp nhóm chuyên môn, chủ đề và ý tưởng', act: 'Phân tích tiếp' },
};

/** The one thing to do now, in one line with its button. */
function NextNotice({ ctx, ws, flow, run }) {
  const act = useAction();
  const store = useStore();
  const { analyze, error } = useAnalyze(ctx, ws);
  const n = flow.next;
  if (run && run.key === ctx.cluster.key && run.status === 'running') return <RunNotice run={run} />;
  if (ws.status === 'error') return <StaleNotice state={ws} title={ws.data ? undefined : 'Chưa kiểm tra được đề xuất mới và dữ liệu chi tiết'} />;
  if (ws.status === 'loading') return ws.data ? <Notice testId="refreshing" title="Đang đọc lại dữ liệu…" /> : null;
  if (!n) return null;
  if (n.action === 'review') {
    return <Notice tone="warn" testId="pending" title="Có thay đổi chờ bạn duyệt" text={`${n.parts.map((p) => PART_LABEL[p]).join(', ')}. Chỉ cần xem phần thay đổi.`}><button type="button" className="p2-btn" onClick={() => ctx.go('industry', 'diff')} data-p2-act="industry-diff">Xem thay đổi</button></Notice>;
  }
  if (n.action === 'apply') {
    const apply = () => act.run('confirm', async () => {
      const r = await unwrap(api.industry.confirmIndustrySetup(ctx.cluster.key));
      store.invalidate('ind:', 'ws:', 'fnd:status:');
      if (r.failed_count) throw new Error(`${r.failed_count} website chưa xác nhận được: ${(r.failed || []).slice(0, 3).map((f) => `${f.domain || f.site_id} (${f.reason || 'lỗi'})`).join('; ')}`);
      return r;
    });
    return (
      <Notice tone={act.error ? 'err' : 'warn'} testId="apply" title={act.error ? 'Chưa áp dụng đủ cho các website' : `${flow.total - flow.ready} website chưa xác nhận dùng kiến thức ngành này`} text={act.error || 'Xác nhận để các website tiếp tục lập chiến lược và kế hoạch.'}>
        <button type="button" className="p2-btn" onClick={apply} disabled={!!act.busy} data-ik-act="confirm">{act.busy ? 'Đang xác nhận…' : `Áp dụng cho ${flow.total} website`}</button>
      </Notice>
    );
  }
  const text = n.stale ? `Khách hàng và sản phẩm đã đổi, nên cần phân tích lại: ${n.parts.map((p) => PART_LABEL[p].toLowerCase()).join(', ')}.` : 'Kết quả được lưu thành đề xuất để bạn duyệt.';
  return (
    <>
      {run && run.key === ctx.cluster.key && <RunNotice run={run} />}
      <Notice tone={error ? 'err' : 'warn'} testId="analyze" title={error ? 'Chưa bắt đầu được' : NEXT[n.step].title} text={error || text}><button type="button" className="p2-btn" onClick={() => analyze(n.parts)} data-ik-act="analyze">{NEXT[n.step].act}</button></Notice>
    </>
  );
}

function GroupChart({ summary, onTopics, onIdeas }) {
  const { rows, max } = useMemo(() => groupBars(summary), [summary]);
  const [tip, setTip] = useState(null);
  if (!rows.length) return <div className="ik-empty" data-ik-empty="chart"><b>Chưa có nhóm chuyên môn</b><span>Biểu đồ hiện sau khi phần nhóm chuyên môn, chủ đề và ý tưởng được duyệt.</span></div>;
  const show = (r) => (e) => { const box = e.currentTarget.closest('.ik-chart').getBoundingClientRect(); const b = e.currentTarget.getBoundingClientRect(); setTip({ r, top: b.bottom - box.top + 4 }); };
  const bar = (r, k, label, fn) => (
    <button type="button" className={`ik-bar ${k}`} onClick={() => fn(r.id)} onFocus={show(r)} onBlur={() => setTip(null)} aria-label={`${r.name}: ${r[k]} ${label}`} data-ik-bar={`${k}:${r.id}`} data-ik-value={r[k]}>
      <i style={{ width: `${(r[k] / max) * 100}%` }} /><b>{fmt(r[k])}</b>
    </button>
  );
  return (
    <div className="ik-chart" data-ik-chart={rows.length} onMouseLeave={() => setTip(null)}>
      <div className="ik-legend"><span className="topics">Chủ đề</span><span className="ideas">Ý tưởng</span><em>Bấm vào thanh để xem danh sách</em></div>
      {rows.map((r) => (
        <div key={r.id} className="ik-chart-row" onMouseEnter={show(r)}>
          <button type="button" className="ik-chart-name" onClick={() => onTopics(r.id)} title={r.name} data-ik-group={r.id}>{r.name}</button>
          <div>{bar(r, 'topics', 'chủ đề', onTopics)}{bar(r, 'ideas', 'ý tưởng', onIdeas)}</div>
        </div>
      ))}
      {tip && <div className="ik-tip" role="tooltip" style={{ top: tip.top }}><b>{tip.r.name}</b><span>{fmt(tip.r.topics)} chủ đề, {fmt(tip.r.ideas)} ý tưởng</span><span>Trung bình {tip.r.topics ? (tip.r.ideas / tip.r.topics).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) : 0} ý tưởng mỗi chủ đề</span></div>}
    </div>
  );
}

/** Where the result is used, with the state each step already has. */
function UsedIn({ ctx }) {
  const { cluster, go } = ctx;
  const r = cluster.research || {};
  const bars = assetBars(cluster);
  const of = (k) => { const u = bars.unread[k]; return u.loading ? 'Đang tải' : u.failed ? 'Chưa đọc đủ trạng thái' : `${bars[k]}/${bars.total} website`; };
  const research = cluster.researchLoad ? (cluster.researchLoad === 'loading' ? 'Đang tải' : 'Chưa đọc được trạng thái')
    : openState(r.open_session) === 'waiting' ? 'Báo cáo chờ duyệt' : openState(r.open_session) === 'running' ? 'Đang nghiên cứu' : r.current_snapshot ? `Đã duyệt${r.current_snapshot.approved_at ? ` ${day(r.current_snapshot.approved_at)}` : ''}` : 'Chưa có báo cáo được duyệt';
  const rows = [
    ['market-research', 'Nghiên cứu thị trường', 'Chọn đúng khách hàng và sản phẩm để nghiên cứu', research],
    ['website-strategy', 'Định hướng website', 'Phân vai cho từng website trong nhóm', of('direction')],
    ['master-strategy', 'Chiến lược chủ đề', 'Chọn nhóm chuyên môn và chủ đề cần phát triển', of('strategy')],
    ['foundation', 'Kho từ khóa', 'Gắn từ khóa vào chủ đề, nhận đúng tên gọi', of('keywords')],
  ];
  return (
    <aside className="ik-used">
      <h3>Kết quả được dùng ở đâu</h3>
      {rows.map(([id, label, why, state]) => <button key={id} type="button" onClick={() => go(id)} data-ik-used={id}><b>{label}</b><em>{state}</em><span>{why}</span></button>)}
    </aside>
  );
}

function Overview({ ctx, sum, ws, flow, viewId, open }) {
  const { cluster, go, nav } = ctx;
  const run = useIndustryRun();
  const host = useKeepScroll(viewId);
  const s = sum.data;
  const c = industryCounts(s);
  const status = flow.next && flow.next.action === 'apply' ? 'Chờ xác nhận cho website' : !flow.complete ? 'Chưa thiết lập xong' : flow.stale.length ? 'Có phần cần cập nhật' : 'Đang dùng';
  const waits = !!flow.next || (run && run.status === 'running');
  return (
    <div className="ik-sheet" ref={host} data-ik-screen="overview">
      <Head title={s.name || cluster.name} testId="industry"
        meta={[<span key="s" className={`ik-state ${status === 'Đang dùng' ? 'ok' : 'warn'}`} data-ik-status="1">{status}</span>, `${fmt(cluster.sites.length)} website dùng chung`, updatedAt(s) ? `Cập nhật ${day(updatedAt(s))}` : null]}
        text="Nền tảng chung về khách hàng, sản phẩm và chủ đề để mọi website trong nhóm làm nội dung nhất quán."
        actions={<>
          <button type="button" className="p2-link" onClick={() => go('industry', 'history')} data-ik-act="history">Lịch sử phiên bản</button>
          <button type="button" className="p2-btn ghost" onClick={() => go('industry', 'update')} data-p2-act="industry-update">Cập nhật kiến thức</button>
        </>} />
      {nav.params.flash && !(run && run.status === 'running') && <Notice tone="ok" testId="flash" title={nav.params.flash} />}
      <NextNotice ctx={ctx} ws={ws} flow={flow} run={run} />
      <div className="ik-strip" data-ik-metrics={c.main.length}>
        {c.main.map((m) => <button key={m.id} type="button" onClick={() => open(m.id)} disabled={m.value == null} data-ik-metric={m.id} data-ik-value={m.value ?? ''}><strong>{fmt(m.value)}</strong><span>{m.label}</span></button>)}
      </div>
      {c.extra.length > 0 && <div className="ik-extra"><span>Dữ liệu bổ trợ:</span>{c.extra.map((m) => <button key={m.id} type="button" className="p2-link" onClick={() => open(m.id, m.id === 'names' ? { kind: 'alias' } : {})} data-ik-metric={m.id} data-ik-value={m.value}>{fmt(m.value)} {m.label}</button>)}</div>}
      <div className="ik-cols">
        <section>
          <h3>Chủ đề và ý tưởng theo nhóm chuyên môn</h3>
          {ws.data && catalogOutdated(ws.data) && <p className="ik-quiet" data-ik-outdated="1">Nhóm chuyên môn đang xếp theo dữ liệu trước lần đổi gần nhất. <button type="button" className="p2-link" onClick={() => go('industry', 'update', { part: 'catalog' })}>Phân tích lại</button></p>}
          <GroupChart summary={s} onTopics={(id) => open('topics', { groupId: id })} onIdeas={(id) => open('ideas', { groupId: id })} />
        </section>
        <div className="ik-side">
          <UsedIn ctx={ctx} />
          <div className="ik-next"><b>Bước tiếp theo</b><span>{waits ? 'Xử lý việc đang chờ ở trên, sau đó nghiên cứu thị trường.' : 'Nghiên cứu thị trường dựa trên khách hàng và sản phẩm ở đây.'}</span>
            <button type="button" className={`p2-btn${waits ? ' ghost' : ''}`} onClick={() => go('market-research')} data-ik-act="research">Tiếp tục nghiên cứu thị trường</button></div>
        </div>
      </div>
    </div>
  );
}

// ───────────── Chưa thiết lập ─────────────

const INTRO = 'Hãy mô tả lĩnh vực kinh doanh chung của nhóm website. Hệ thống sẽ sử dụng thông tin này để nghiên cứu thị trường, xác định khách hàng, xây dựng chủ đề và đề xuất từ khóa phù hợp.';

function Setup({ ctx, sum = null, ws = null, flow = null }) {
  const { cluster, go } = ctx;
  const run = useIndustryRun();
  const mine = run && (cluster ? run.key === cluster.key : run.fresh);
  const running = mine && run.status === 'running';
  // Main process checkpoint: an analysis that ended before anything was saved leaves its name and websites to reuse.
  const [last, setLast] = useState(null);
  useEffect(() => { let on = true; unwrap(api.industry.runner()).then((r) => on && setLast(r || {})).catch(() => on && setLast({})); return () => { on = false; }; }, []);
  const steps = (current) => STEPS.map((s, i) => ({ ...s, state: i < current ? 'done' : i === current ? 'current' : 'todo' }));
  const waiting = cluster && ws && (ws.status === 'error' || (ws.status !== 'ready' && !ws.data));
  const review = flow && flow.next && flow.next.action === 'review';
  const legacy = <IndustryLegacy ctx={ctx} />;
  if (sum && sum.data && sum.data.reason === 'summary_unavailable') return <><Notice tone="warn" testId="unsupported" title="Máy chủ SEO-OPS này chưa có số liệu tổng quan ngành hàng" text="Dùng công cụ quản lý đầy đủ bên dưới." /><IndustryLegacy ctx={ctx} open /></>;
  return (
    <>
      <div className="ik-sheet" data-ik-screen="setup">
        <Head title="Xác định ngành hàng của bạn" text={INTRO} testId="industry-setup" actions={cluster ? <button type="button" className="p2-link" onClick={() => go('industry', 'history')}>Lịch sử phiên bản</button> : null} />
        {mine && !running && <RunNotice run={run} />}
        {waiting ? <LoadState state={ws.status === 'error' ? ws : { status: 'loading' }} what="tình trạng thiết lập" onRetry={ws.reload} testId="industry-workspace" /> : running ? (
          <div className="ik-setup-run"><StepList steps={steps(1)} /><RunNotice run={run} /></div>
        ) : review ? (
          <div className="ik-setup-run"><StepList steps={flow.steps} /><Notice tone="warn" testId="pending" title="Đã phân tích xong khách hàng và sản phẩm" text="Xem kết quả và duyệt để hệ thống phân tích tiếp."><button type="button" className="p2-btn" onClick={() => go('industry', 'diff')} data-p2-act="industry-diff">Xem kết quả</button></Notice></div>
        ) : last && <SetupForm ctx={ctx} ws={ws} last={last} run={mine ? run : null} />}
      </div>
      {legacy}
    </>
  );
}

function SetupForm({ ctx, ws, last, run }) {
  const { cluster } = ctx;
  const store = useStore();
  const overview = store.peek('ws:industry') || {};
  const industries = overview.industries || [];
  const taken = useMemo(() => { const m = new Map(); industries.forEach((i) => (i.sites || []).forEach((s) => m.set(Number(s.site_id), i))); return m; }, [industries]);
  const sites = (ctx.sites || []).map((s) => ({ id: Number(s.id), label: s.label, owner: taken.get(Number(s.id)) || null }));
  const free = (s) => !s.owner || (cluster && s.owner.key === cluster.key);
  const from = (run && run.form) || (!cluster && last.kind === 'industry.initialize' && last.key && !industries.some((i) => i.key === last.key) ? { name: last.name, about: last.scopeNotes, siteIds: last.siteIds } : {});
  const [name, setName] = useState(from.name || (cluster ? cluster.name : ''));
  const [about, setAbout] = useState(from.about || '');
  const [picked, setPicked] = useState(() => new Set(((from.siteIds || []).length ? from.siteIds : sites.filter(free).map((s) => s.id)).map(Number)));
  const [error, setError] = useState(null);
  const siteIds = sites.filter((s) => free(s) && picked.has(s.id)).map((s) => s.id);
  const key = cluster ? cluster.key : slug(name);
  const dup = !cluster && industries.find((i) => i.key === key);
  const why = !name.trim() ? 'Nhập ngành hàng.' : !key ? 'Tên ngành hàng cần có chữ cái hoặc chữ số.' : dup ? `Ngành hàng "${dup.name}" đã có. Chọn tên khác.` : !siteIds.length ? 'Chọn ít nhất một website.' : null;
  const start = async (e) => {
    e.preventDefault();
    if (why) { setError(why); return; }
    setError(null);
    try {
      await industryRuns.start({ key, name: name.trim(), parts: ['core'], siteIds, scopeNotes: about.trim(), provider: ctx.provider, providerKind: providerKind(ctx), seed: (ws && ws.data && ws.data.generation_seed) || {}, fresh: !cluster, form: { name, about, siteIds } });
    } catch (x) { setError(x.message); }
  };
  return (
    <form className="ik-form" onSubmit={start} data-ik-form="setup">
      <div>
        <label htmlFor="ik-name">Ngành hàng</label>
        <input id="ik-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Sản xuất và gia công balo, túi xách" data-ik-field="name" />
        <label htmlFor="ik-about">Mô tả thêm <span>không bắt buộc</span></label>
        <textarea id="ik-about" rows={5} value={about} maxLength={2000} onChange={(e) => setAbout(e.target.value)} placeholder="Bạn bán gì, bán cho ai, phần nào không làm" data-ik-field="about" />
      </div>
      <fieldset>
        <legend>Website dùng chung kiến thức này ({siteIds.length}/{sites.length})</legend>
        {sites.length === 0 && <p className="ik-quiet">Kết nối này chưa có website nào.</p>}
        {sites.map((s) => (
          <label key={s.id} className="ik-check"><input type="checkbox" checked={free(s) && picked.has(s.id)} disabled={!free(s)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(s.id); else n.delete(s.id); setPicked(n); }} data-ik-site={s.id} /><span>{s.label}{!free(s) && <em>Đang thuộc {s.owner.name}</em>}</span></label>
        ))}
      </fieldset>
      <div className="ik-form-foot">
        <button type="submit" className="p2-btn" data-ik-act="setup-start">Phân tích ngành hàng</button>
        <span className={error ? 'p2-inline-err' : 'ik-quiet'} role={error ? 'alert' : undefined} data-ik-form-note={error ? 'error' : 'info'}>{error || 'AI phân tích trong vài phút. Bạn xem và duyệt kết quả trước khi website sử dụng.'}</span>
      </div>
    </form>
  );
}

// ───────────── Cập nhật ─────────────

function Update({ ctx, sum, ws, flow, onBack }) {
  const run = useIndustryRun();
  const { analyze, error } = useAnalyze(ctx, ws);
  const c = industryCounts(sum.data);
  const v = (id) => fmt(([...c.main, ...c.extra].find((x) => x.id === id) || {}).value);
  const at = (part) => { const a = ws.data && partVersions(ws.data, part).active; return a && a.at ? day(a.at) : null; };
  const options = [
    { id: 'core', parts: ['core'], label: 'Khách hàng và sản phẩm', now: `${v('audiences')} nhóm khách hàng, ${v('products')} dòng sản phẩm`, at: at('core'), note: `Sau khi duyệt, các phần còn lại cần phân tích lại và ${ctx.cluster.sites.length} website cần xác nhận lại.` },
    { id: 'expand', parts: EXPAND_PARTS, label: 'Nguồn chủ đề và tên gọi', now: `${v('discovery')} chủ đề khám phá, ${v('breakout')} hướng mở rộng, ${v('names')} tên gọi`, at: at('discovery'), note: 'Ba phần được phân tích lần lượt. Khách hàng và sản phẩm giữ nguyên.', off: !flow.usable },
    { id: 'catalog', parts: ['catalog'], label: 'Nhóm chuyên môn, chủ đề và ý tưởng', now: `${v('groups')} nhóm, ${v('topics')} chủ đề, ${v('ideas')} ý tưởng`, at: at('catalog'), note: 'Xếp lại từ các phần đang dùng.', off: flow.missing.length > 0, hint: ws.data && catalogOutdated(ws.data) ? 'Đang xếp theo dữ liệu cũ' : null },
  ];
  const suggested = flow.next && flow.next.action === 'analyze' ? flow.next.step : 'core';
  const [picked, setPicked] = useState(ctx.nav.params.part || null);
  const pick = picked || suggested;
  const [notes, setNotes] = useState('');
  const opt = options.find((o) => o.id === pick);
  const running = run && run.status === 'running';
  const mine = run && run.key === ctx.cluster.key;
  const pending = flow.pending.length > 0;
  return (
    <>
      <div className="ik-sheet" data-ik-screen="update">
        <Back onClick={onBack} />
        <Head title="Cập nhật kiến thức" text="Chọn phần cần cập nhật và ghi yêu cầu nếu có. Kết quả là đề xuất: bạn xem thay đổi rồi mới áp dụng." testId="ind-update" />
        {mine && <RunNotice run={run} />}
        {mine && run.status === 'done' && ws.status === 'loading' && <Notice testId="refreshing" title="Phân tích xong. Đang đọc kết quả…" />}
        {ws.status === 'error' && !running && <StaleNotice state={ws} />}
        {pending && !running && ws.status === 'ready' && <Notice tone="warn" testId="pending" title="Có thay đổi chờ bạn duyệt" text="Nên xem đề xuất đang có trước khi phân tích thêm."><button type="button" className="p2-btn" onClick={() => ctx.go('industry', 'diff')} data-p2-act="industry-diff">Xem thay đổi</button></Notice>}
        <div className="ik-form">
          <fieldset disabled={!!running}>
            <legend>Phần cần cập nhật</legend>
            {options.map((o) => (
              <label key={o.id} className={`ik-option${pick === o.id ? ' on' : ''}`}>
                <input type="radio" name="ik-part" checked={pick === o.id} disabled={o.off} onChange={() => setPicked(o.id)} data-ik-part-option={o.id} />
                <span><b>{o.label}</b><em>Hiện có {o.now}{o.at ? `, cập nhật ${o.at}` : ''}{o.hint ? `. ${o.hint}.` : ''}</em>{pick === o.id && <em>{o.note}</em>}</span>
              </label>
            ))}
          </fieldset>
          <div>
            <label htmlFor="ik-notes">Yêu cầu cập nhật <span>không bắt buộc</span></label>
            <textarea id="ik-notes" rows={7} maxLength={4000} value={notes} disabled={!!running} onChange={(e) => setNotes(e.target.value)} placeholder="Ví dụ: thêm dòng túi giữ nhiệt, bỏ nhóm khách hàng xuất khẩu" data-ik-field="notes" />
          </div>
          <div className="ik-form-foot">
            <button type="button" className={`p2-btn${pending ? ' ghost' : ''}`} disabled={!!running || ws.status === 'loading' || !!opt.off} onClick={() => analyze(opt.parts, notes)} data-ik-act="update-start">{running ? 'Đang phân tích…' : 'Bắt đầu phân tích'}</button>
            <span className={error ? 'p2-inline-err' : 'ik-quiet'} role={error ? 'alert' : undefined}>{error || 'AI phân tích trong vài phút. Bản đang dùng không đổi cho đến khi bạn áp dụng.'}</span>
          </div>
        </div>
      </div>
      <IndustryLegacy ctx={ctx} open={!!ctx.nav.params.tools} />
    </>
  );
}
