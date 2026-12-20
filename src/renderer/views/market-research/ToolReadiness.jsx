import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../../api';

/**
 * Market Research tool readiness bar (all three tabs) and SERP Quick Audit.
 * Status comes from SEO-OPS API Connections (no credentials on Desktop), Desktop web tools, connection checks and
 * the evidence the session already has. Quick Audit (agent) lets the selected Agent Provider spend at most 3 SerpApi
 * searches through one permitted tool; it never starts research, rewrites findings or approves anything.
 * Shared SEO-OPS API Capability & Evidence layer: capability tags, evidence stored by any Desktop of the Owner, the
 * server's daily quota and agent-assisted capability discovery. "Chưa xác định" never means "không có".
 */

const DOT = { green: 'Sẵn sàng', yellow: 'Cần kiểm chứng', red: 'Thiếu', gray: 'Không cần', unknown: 'Chưa xác định' };
const REFRESH_GAP_MS = 20000;
const when = (v) => (v ? String(v).slice(0, 16).replace('T', ' ') : '—');
const CALL = { searched: (c) => `lượt mới → ${c.ref}`, reused: (c) => `dùng lại ${c.ref}${c.where === 'server' ? ' (kho SEO-OPS)' : ''}`, refused_budget: () => 'bị từ chối: hết ngân sách', refused_quota: (c) => `chưa xác định / vượt giới hạn: ${c.error || ''}` };

/** Readiness for the website (and open session), refreshed on focus (throttled), on tool events and on demand. */
export function useTools(siteId, sessionRef, provider) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const last = useRef(0);
  // refresh (Owner "Làm mới"): Desktop drops its caches and the failure backoff of the shared evidence layer.
  const reload = useCallback(async (opts) => {
    if (!siteId) return;
    last.current = Date.now();
    setLoading(true);
    // Session unreadable: requirements unknown → keep the last known blocked/sufficiency (fail closed), show a warning.
    try { const next = await unwrap(api.marketResearch.tools(siteId, sessionRef || null, { providerId: provider || null, refresh: !!(opts && opts.refresh === true) })); setData((prev) => (next.requirements_unknown && prev && prev.session_ref === next.session_ref ? { ...next, blocked: prev.blocked, sufficiency: prev.sufficiency } : next)); setError(null); } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [siteId, sessionRef, provider]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    // Back from the SEO-OPS API Connections page (or anywhere else): re-read, at most every 20 s.
    const onFocus = () => { if (Date.now() - last.current > REFRESH_GAP_MS) reload(); };
    const onVis = () => { if (document.visibilityState === 'visible') onFocus(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onVis); };
  }, [reload]);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'marketResearch.tools' || ev.type === 'marketResearch.serpAudit' || (ev.type === 'marketResearch.context') || (ev.type === 'marketResearch.progress' && ev.step === null)) reload();
  }), [reload]);
  return { data, error, loading, reload, blocked: (data && data.blocked) || {}, sufficiency: (data && data.sufficiency) || {} };
}

/** Actions shared by the bar, blocked findings and Quick Audit. */
export function toolActions({ tools, onGo, setQa }) {
  return {
    configure: async (path) => { try { await unwrap(api.openSeoOps(path || (tools.data && tools.data.config_path) || '/seo/settings/api')); } catch (e) { window.alert(e.message); } },
    importData: () => { try { sessionStorage.setItem('se.openTab', 'data'); } catch { /* storage off */ } if (onGo) onGo('skills'); },
    quickAudit: () => setQa(true),
  };
}

const CAP = { verified: 'Đã xác minh', declared: 'Khai báo, chưa xác minh', discovered: 'Agent phát hiện, chưa xác minh', failed: 'Lỗi', stale: 'Xác minh đã cũ', unknown: 'Chưa xác định' };

/** Declared capability: what the connection or Desktop tool says it can do (not proof of anything). */
function capabilityText(i) {
  if (i.server_tag) return CAP[i.server_tag.state] || i.server_tag.state;
  if (i.connections && i.connections.length) return 'Có kết nối';
  return i.state === 'red' ? 'Chưa có công cụ' : 'Công cụ Desktop';
}
/** Verified connection / readiness: whether the tool was actually reachable. */
function readinessText(i) {
  if (i.connections && i.connections.length) return i.connections.map((c) => `${c.label}: ${c.status_label}${c.usage_label ? ` · ${c.usage_label}` : ''}`).join('; ');
  if (i.tool_verified) return 'Đã kiểm tra hoạt động';
  return DOT[i.state] || i.state;
}
/** Evidence coverage in this research session: a green connection alone is never "enough evidence". */
function evidenceText(i) {
  const n = (i.evidence || []).length;
  const level = i.coverage && i.coverage.level;
  if (!i.required && !n) return 'Phiên này không cần';
  if (!n) return `Chưa có bằng chứng${i.needing ? ` · ${i.needing} phát hiện cần` : ''}`;
  return `${n} bằng chứng${level === 'sample' ? ' (mẫu, chưa đại diện)' : level ? ` (${level})` : ''}${i.needing ? ` · ${i.needing} phát hiện cần` : ''}`;
}

/**
 * Tools and evidence, one table: declared capability · verified readiness · evidence coverage · what to do.
 * Collapsed by default; the summary line says how many findings still lack evidence.
 */
export function ToolPanel({ tools, actions, sessionRef, qaOpen, setQa, provider = '', providers = [] }) {
  const [disc, setDisc] = useState(null);
  const d = tools.data;
  if (!d && !tools.error) return <div className="mr-toolbar muted small" data-mr-toolbar="loading">Đang đọc trạng thái công cụ…</div>;
  const items = (d && d.items) || [];
  const fresh = (d && d.new_connections) || [];
  const se = (d && d.server_evidence) || null;
  const due = se && se.state === 'available' ? (se.discovery || []).filter((x) => x.due) : [];
  const pSel = provider ? (providers.find((p) => p.id === provider) || { id: provider, label: provider }) : null;
  const lacking = items.filter((i) => i.required && !(i.evidence || []).length);
  const affected = items.reduce((n, i) => n + (i.affected || 0), 0);
  const discover = async (cref) => {
    setDisc({ busy: cref });
    try { const r = await unwrap(api.marketResearch.capabilityDiscovery(cref, { providerId: provider || null })); setDisc({ result: r }); tools.reload({ refresh: true }); } catch (e) { setDisc({ error: e.message }); }
  };
  return (
    <details className="mr-toolbar-wrap" data-mr-toolbar="1" data-mr-tools-lacking={lacking.length}>
      <summary className="small">
        <b>Công cụ &amp; bằng chứng</b>
        <span className="muted"> · {lacking.length ? `${lacking.length} nguồn cần cho phiên này chưa có bằng chứng${affected ? ` (${affected} phát hiện đang chờ)` : ''}` : 'không thiếu bằng chứng bắt buộc'} · kiểm tra {d ? when(d.checked_at) : '—'}</span>
      </summary>
      <div className="stack mr-gap8">
        <div className="row between wrap small">
          <span className="muted">Khả năng khai báo không chứng minh dữ liệu: một kết nối xanh chưa có nghĩa là phiên đã đủ bằng chứng.</span>
          <button type="button" className="mini" disabled={tools.loading} onClick={() => tools.reload({ refresh: true })} data-mr-act="tools-refresh" title="Đọc lại trạng thái API Connections, chức năng và bằng chứng dùng chung">{tools.loading ? '…' : '↻ Làm mới'}</button>
        </div>
        {tools.error && <div className="banner err small" data-mr-tools-error="1">Không đọc được trạng thái công cụ: {tools.error}</div>}
        {d && d.requirements_unknown && <div className="banner warn small" data-mr-tools-error="session">Không đọc được phiên nghiên cứu ({d.session_error ? d.session_error.message : 'lỗi'}). Giữ trạng thái chặn audit gần nhất; bấm Làm mới để thử lại.</div>}
        {d && d.tools_error && <div className="banner warn small" data-mr-tools-error="api">Không đọc được API Connections từ SEO-OPS: {d.tools_error.message}. Trạng thái API hiển thị là chưa xác định.</div>}
        {items.length > 0 && (
          <table className="dt small mr-tool-table" data-mr-tool-table={items.length}>
            <thead><tr><th>Nguồn</th><th>Khả năng khai báo</th><th>Kết nối / sẵn sàng</th><th>Bằng chứng trong phiên</th><th>Việc nên làm</th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.key} data-mr-tool={i.key} data-mr-tool-state={i.state} data-mr-tool-coverage={i.coverage ? i.coverage.level : 'none'} data-mr-tool-affected={i.affected || 0}>
                  <td><span className={`mr-tool mr-tool-${i.state}`}><span className="mr-dot" aria-hidden="true" /></span> <b>{i.label}</b><div className="muted">{i.detail}</div></td>
                  <td>{capabilityText(i)}</td>
                  <td>{readinessText(i)}</td>
                  <td data-mr-tool-evidence={(i.evidence || []).length}>{evidenceText(i)}{(i.evidence || []).length > 0 && <div className="muted">{i.evidence.slice(0, 4).join(', ')}{i.evidence.length > 4 ? '…' : ''}</div>}</td>
                  <td>
                    <div className="row wrap">
                      {(i.actions || []).map((a) => (
                        a.kind === 'configure' ? <button key="cfg" type="button" className="mini" onClick={() => actions.configure(a.path)} data-mr-tool-act="configure">{a.label} ↗</button>
                          : a.kind === 'import' ? <button key="imp" type="button" className="mini" onClick={actions.importData} data-mr-tool-act="import" title={`Skills & Knowledge → Dữ liệu · loại: ${a.dataset_types.join(', ')}`}>{a.label}</button>
                            : a.kind === 'quick_audit' ? <button key="qa" type="button" className="mini" disabled={!sessionRef} title={sessionRef ? 'Agent chọn truy vấn, dùng ngân sách lượt hiện có' : 'Cần một phiên nghiên cứu để lưu bằng chứng'} onClick={() => setQa(true)} data-mr-tool-act="quick-audit">Quick Audit (agent)</button>
                              : a.kind === 'connection_check' ? <button key="cc" type="button" className="mini" disabled={!sessionRef} title="Không tốn lượt tìm kiếm" onClick={() => setQa(true)} data-mr-tool-act="connection-check">Kiểm tra kết nối</button> : null
                      ))}
                    </div>
                    {!i.required && <div className="muted">Tùy chọn, không chặn duyệt.</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {se && se.state !== 'none' && (
          <div className={`small ${se.state === 'available' ? 'muted' : 'banner warn'}`} data-mr-server-evidence={se.state}>
            {se.state === 'available'
              ? <>Kho bằng chứng SEO-OPS dùng chung cho mọi máy Desktop{se.sync && se.sync.added ? ` · vừa nhận ${se.sync.added} bằng chứng từ máy khác` : ''}{se.sync && se.sync.uploaded ? ` · đã gửi ${se.sync.uploaded} bằng chứng của máy này` : ''}{se.quota && se.quota.daily_cap != null ? <> · SerpApi hôm nay <b data-mr-server-quota={se.quota.used_today}>{se.quota.used_today}/{se.quota.daily_cap}</b> lượt</> : ''}.</>
              : se.state === 'unavailable' ? <>Máy chủ SEO-OPS chưa có kho bằng chứng dùng chung: Desktop dùng bằng chứng đã lưu trên máy này; Google Trends chưa dùng được.</>
                : <>Chưa xác định trạng thái kho bằng chứng dùng chung ({se.error || 'không đọc được'}). Không có nghĩa là không có bằng chứng; bấm Làm mới để thử lại.</>}
          </div>
        )}
        {due.length > 0 && (
          <div className="small row wrap" data-mr-discovery-due={due.map((x) => x.connection_ref).join(',')}>
            <span className="muted">Chưa khám phá chức năng của {due.map((x) => x.provider).join(', ')} ({due[0].reason === 'connection_changed' ? 'kết nối đã đổi' : due[0].reason === 'expired' ? 'quá 30 ngày' : 'chưa chạy lần nào'}). Agent chỉ đọc tài liệu công khai, không gọi API, không tốn lượt.</span>
            <button type="button" className="mini" disabled={!pSel || !!(disc && disc.busy)} title={pSel ? `Chạy trên ${pSel.label}` : 'Chọn Agent Provider ở thanh trên cùng'} onClick={() => discover(due[0].connection_ref)} data-mr-act="capability-discovery">{disc && disc.busy ? 'Đang đọc tài liệu…' : 'Khám phá chức năng (agent)'}</button>
          </div>
        )}
        {disc && disc.result && <div className="banner ok small" data-mr-discovery-result={disc.result.ran ? 'ran' : 'skipped'}>{disc.result.ran ? <>{disc.result.provider.label}: đọc {disc.result.docs_read.length} trang tài liệu · {disc.result.accepted.length} chức năng đề xuất (chưa xác minh) · {disc.result.rejected.length + disc.result.local_rejected.length} bị loại · 0 lượt API.</> : 'Không cần khám phá lại lúc này.'}</div>}
        {disc && disc.error && <div className="banner err small" data-mr-discovery-error="1">{disc.error}</div>}
        {fresh.length > 0 && !qaOpen && (
          <div className="banner ok small row wrap" data-mr-new-connection={fresh.map((c) => c.provider).join(',')}>
            <span>Kết nối mới trên SEO-OPS: <b>{fresh.map((c) => c.label).join(', ')}</b>. Kết nối chưa có nghĩa là đã có dữ liệu phù hợp.</span>
            {fresh.some((c) => c.quick_audit) && <button type="button" className="mini" disabled={!sessionRef} title={sessionRef ? undefined : 'Cần một phiên nghiên cứu để lưu bằng chứng'} onClick={() => setQa(true)} data-mr-act="quick-audit-offer">Kiểm tra / Quick Audit</button>}
          </div>
        )}
      </div>
    </details>
  );
}

/**
 * SERP Quick Audit panel. Default = agent-driven: the global Agent Provider chooses the queries and calls SerpApi
 * through Desktop's serp_search tool (max 3 real searches, stored evidence reused for free). "Kiểm tra kết nối" is
 * a separate deterministic check (account read, 0 searches). The manual query form stays under "Nâng cao".
 */
export function QuickAudit({ tools, sessionRef, onClose, provider = '', providers = [], auditProviders = [] }) {
  const qa = (tools.data && tools.data.quick_audit) || { max_queries: 3, agent: null };
  const ag = qa.agent || { max_requests: 3, findings: [], trend_findings: [], tools: ['serp_search'], stored_evidence: 0, last: null, running: null };
  const trendN = (ag.trend_findings || []).length;
  const sb = ag.server_budget || null;
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [conn, setConn] = useState(null);
  const sel = provider ? (providers.find((p) => p.id === provider) || { id: provider, label: provider }) : null;
  const supported = !sel || !auditProviders.length || auditProviders.some((p) => p.id === sel.id);
  const why = !sel ? 'Chưa chọn Agent Provider: chọn ở thanh trên cùng.' : !supported ? `${sel.label} chưa hỗ trợ Market Research (hỗ trợ: ${auditProviders.map((p) => p.label).join(', ')}).` : !ag.findings.length && !trendN ? 'Phiên này không có phát hiện nào cần dữ liệu SERP hoặc xu hướng.' : sb && sb.remaining_today === 0 && !ag.stored_evidence ? `Đã dùng hết giới hạn ${sb.daily_cap} lượt/ngày của SEO-OPS cho SerpApi.` : null;
  const running = ag.running;
  const run = async (name, fn) => { setBusy(name); setError(null); try { return await fn(); } catch (e) { setError(e.message); return null; } finally { setBusy(null); } };
  const check = () => run('check', async () => { setConn(await unwrap(api.marketResearch.serpConnectionCheck(sessionRef))); tools.reload(); });
  const startAgent = () => run('agent', async () => { await unwrap(api.marketResearch.serpAgentAudit(sessionRef, { providerId: sel ? sel.id : null })); setConn(null); tools.reload(); });
  const expected = Math.min(ag.max_requests, sb && sb.remaining_today != null ? sb.remaining_today : ag.max_requests);
  const stop = () => run('stop', async () => { await unwrap(api.marketResearch.stopAudit(sessionRef)); });
  const last = running ? null : ag.last;
  return (
    <div className="card mr-qa" data-mr-quick-audit="agent">
      <div className="row between wrap"><b>Quick Audit SERP (agent)</b><button type="button" className="mini" onClick={onClose} data-mr-act="quick-audit-close">Đóng</button></div>
      <div className="muted small">Agent tự chọn truy vấn từ các phát hiện cần SERP, Industry Context và GSC của cụm, rồi lấy SERP qua SerpApi (công cụ duy nhất được cho phép). Tối đa <b data-mr-qa-expected={expected}>{expected} lượt thật</b>{trendN ? ' (dùng chung cho SERP và Google Trends)' : ''}; bằng chứng đã lưu trên SEO-OPS hoặc máy này, còn hạn, được dùng lại miễn phí.{sb && sb.daily_cap != null ? <> Giới hạn ngày của SEO-OPS: đã dùng <b data-mr-qa-daily={sb.used_today}>{sb.used_today}/{sb.daily_cap}</b>.</> : ''} Không chạy lại nghiên cứu, không sửa hay duyệt phát hiện.</div>
      <div className="row wrap small" data-mr-qa-agent-provider={sel ? sel.id : ''}>
        <span>Agent: <b>{sel ? sel.label : '—'}</b> <span className="muted">(theo Agent Provider)</span></span>
        <span className="muted">· {ag.findings.length} phát hiện cần SERP{trendN ? ` · ${trendN} phát hiện cần xu hướng` : ''} · {ag.stored_evidence} bằng chứng đã có · công cụ: <span data-mr-qa-tools={(ag.tools || ['serp_search']).join(',')}>{(ag.tools || ['serp_search']).join(', ')}</span></span>
      </div>
      <div className="row wrap">
        {running
          ? <><span className="small" data-mr-qa-agent-running="1">Đang chạy{running.provider ? ` trên ${running.provider.label}${running.provider.model ? ` / ${running.provider.model}` : ''}` : ''}…</span><button type="button" className="mini" disabled={!!busy} onClick={stop} data-mr-act="qa-agent-stop">Dừng</button></>
          : <button type="button" className="primary" disabled={!!why || !!busy} title={why || undefined} onClick={startAgent} data-mr-act="qa-agent-run">{busy === 'agent' ? 'Đang khởi động…' : `Chạy Quick Audit (tối đa ${expected} lượt)`}</button>}
        <button type="button" disabled={!!busy || !!running} onClick={check} data-mr-act="qa-connection-check" title="Đọc tài khoản SerpApi qua SEO-OPS: khóa, gói, lượt còn lại. Không tốn lượt tìm kiếm.">{busy === 'check' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}</button>
      </div>
      {trendN > 0 && <div className="muted small" data-mr-qa-trends="1">Google Trends (SerpApi qua SEO-OPS) trả chỉ số quan tâm tương đối 0–100 theo khu vực và giai đoạn: không phải volume. Chức năng có thể chưa được xác minh trên gói của Owner; lỗi sẽ được ghi là khoảng trống.</div>}
      {why && !running && <div className="muted small" data-mr-qa-agent-why="1">{why}</div>}
      {conn && <div className={`banner small ${conn.ok ? 'ok' : 'err'}`} data-mr-qa-connection={conn.ok ? 'ok' : 'failed'}>{conn.ok ? <>Kết nối hoạt động · {conn.plan.label} (kết nối #{conn.plan.connection_id}) · còn <b data-mr-qa-credits={conn.plan.credits_remaining}>{conn.plan.credits_remaining ?? '?'}</b> lượt{conn.plan.plan_label ? ` (gói ${conn.plan.plan_label})` : ''} · không dùng lượt nào. Kết nối hoạt động chưa có nghĩa là phiên đã có bằng chứng.</> : <>Kiểm tra kết nối lỗi: {conn.error && conn.error.message}</>}</div>}
      {error && <div className="banner err small" data-mr-qa-error="1">{error}</div>}
      {last && <AgentAuditResult rec={last} />}
      <details className="small mr-qa-manual" data-mr-qa-manual="1"><summary>Nâng cao: tự nhập truy vấn</summary><ManualQuickAudit tools={tools} sessionRef={sessionRef} /></details>
    </div>
  );
}

function AgentAuditResult({ rec }) {
  const b = rec.budget || {};
  const res = rec.result;
  return (
    <div className="stack mr-gap8" data-mr-qa-agent-result={rec.status}>
      <div className={`banner small ${rec.status === 'completed' ? 'ok' : rec.status === 'cancelled' ? 'warn' : 'err'}`}>
        {rec.status === 'completed' ? 'Quick Audit xong' : rec.status === 'cancelled' ? 'Đã dừng Quick Audit' : 'Quick Audit lỗi'} · {rec.provider.label}{rec.provider.model ? ` / ${rec.provider.model}` : ''} · <span data-mr-qa-used={b.used || 0}>{b.used || 0}/{b.max_requests} lượt thật</span> · {b.reused || 0} lần dùng lại{b.refused ? ` · ${b.refused} lần bị từ chối (ngân sách hoặc giới hạn)` : ''}{b.credits_after != null ? ` · còn ${b.credits_after}` : ''} · {when(rec.ended_at || rec.started_at)}.
        {rec.unlocked && rec.unlocked.length > 0 && <> Có bằng chứng mẫu để audit lại: <b data-mr-qa-unlocked={rec.unlocked.length}>{rec.unlocked.join(', ')}</b>.</>}
        {rec.quota_stop && <div data-mr-qa-quota-stop="1">Chưa xác định / vượt giới hạn: {rec.quota_stop}. Không thử lại tự động.</div>}
        {rec.error && <div>{rec.error.message}</div>}
        {rec.refs && rec.refs.length > 0 && rec.status !== 'completed' && <div>Bằng chứng đã lưu: {rec.refs.join(', ')}</div>}
      </div>
      {(rec.calls || []).length > 0 && (
        <div className="small" data-mr-qa-calls={rec.calls.length}>Truy vấn agent chọn:
          <ul className="mr-serp-list">{rec.calls.map((c, i) => <li key={i} data-mr-qa-call={c.result} data-mr-qa-call-tool={c.tool || 'serp_search'}>{c.tool === 'trend_search' ? 'Trends ' : ''}“{c.query}” · {CALL[c.result] ? CALL[c.result](c) : `lỗi: ${c.error || ''}`}{c.reason ? <span className="muted"> — {c.reason}</span> : null}</li>)}</ul>
        </div>
      )}
      {res && (
        <div className="stack mr-gap8" data-mr-qa-findings={res.findings.length}>
          <div className="banner warn small" data-mr-qa-advisory="1">Tư vấn, chưa áp dụng: phát hiện không bị sửa, nghiên cứu không bị duyệt. {rec.coverage ? rec.coverage.note : 'Vài truy vấn chỉ là mẫu, không đại diện toàn thị trường.'}{rec.trend_coverage && rec.trend_coverage.level !== 'none' ? ` ${rec.trend_coverage.note}` : ''}</div>
          {res.findings.map((f) => (
            <div key={f.finding} className="mr-qa-finding small" data-mr-qa-finding={f.finding} data-mr-qa-sufficiency={f.sufficiency}>
              <div><b>{f.finding}</b> <span className="muted">· {f.sufficiency === 'sample' ? 'có bằng chứng mẫu' : 'chưa có bằng chứng'}</span></div>
              {f.observations.length > 0 && <ul>{f.observations.map((o, i) => <li key={i}>{o.text} <span className="muted">[{o.evidence_refs.join(', ')}]</span></li>)}</ul>}
              <div className="muted" data-mr-qa-gaps={f.remaining_gaps.length}>Còn thiếu: {f.remaining_gaps.join(' · ')}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Manual SERP Quick Audit (advanced): plan (requests + searches left) → explicit confirm → evidence with provenance. */
function ManualQuickAudit({ tools, sessionRef }) {
  const qa = (tools.data && tools.data.quick_audit) || { max_queries: 3, suggested: [], defaults: { gl: 'vn', hl: 'vi', device: 'desktop' } };
  const [queries, setQueries] = useState(() => (qa.suggested && qa.suggested.length ? qa.suggested.slice(0, 1) : ['']));
  const [cfg, setCfg] = useState(() => ({ ...qa.defaults }));
  const [plan, setPlan] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const clean = queries.map((q) => q.trim()).filter(Boolean);
  const body = { queries: clean, ...cfg };
  const change = (fn) => { setPlan(null); setResult(null); fn(); };
  const run = async (name, fn) => { setBusy(name); setError(null); try { return await fn(); } catch (e) { setError(e.message); return null; } finally { setBusy(null); } };
  const preview = () => run('plan', async () => setPlan(await unwrap(api.marketResearch.quickAuditPlan(sessionRef, body))));
  const go = () => run('run', async () => { const r = await unwrap(api.marketResearch.quickAudit(sessionRef, body)); setResult(r); setPlan(null); tools.reload(); });
  const p = plan && plan.plan;
  const rec = result && result.quick_audit;
  return (
    <div className="mr-qa-manual-body" data-mr-quick-audit="manual">
      <div className="muted small">Tự nhập 1–{qa.max_queries} truy vấn thật. Mỗi truy vấn dùng 1 lượt tìm kiếm của gói SerpApi. Không chạy lại nghiên cứu, không gọi AI. Kết quả lưu làm bằng chứng SERP kèm nguồn gốc.</div>
      <div className="stack mr-gap8">
        {queries.map((q, i) => (
          <div key={i} className="row">
            <input type="text" value={q} maxLength={120} placeholder="Truy vấn, ví dụ: may balo theo yêu cầu" onChange={(e) => change(() => setQueries(queries.map((x, j) => (j === i ? e.target.value : x))))} data-mr-qa-query={i} />
            {queries.length > 1 && <button type="button" className="mini" onClick={() => change(() => setQueries(queries.filter((_, j) => j !== i)))} aria-label="Bỏ truy vấn">✕</button>}
          </div>
        ))}
        <div className="row wrap small">
          {queries.length < qa.max_queries && <button type="button" className="mini" onClick={() => change(() => setQueries([...queries, '']))} data-mr-act="qa-add">+ Thêm truy vấn</button>}
          {(qa.suggested || []).filter((s) => !queries.includes(s)).slice(0, 3).map((s) => <button key={s} type="button" className="mini" disabled={queries.length >= qa.max_queries && !queries.includes('')} onClick={() => change(() => setQueries(queries.includes('') ? queries.map((x) => (x === '' ? s : x)).filter((x, j, a) => a.indexOf(x) === j) : [...queries, s].slice(0, qa.max_queries)))} title="Truy vấn GSC nhiều hiển thị nhất của cụm">+ {s}</button>)}
        </div>
        <div className="row wrap small">
          <label>Quốc gia <input type="text" size={3} value={cfg.gl || ''} onChange={(e) => change(() => setCfg({ ...cfg, gl: e.target.value.toLowerCase().slice(0, 2) }))} data-mr-qa-gl="1" /></label>
          <label>Ngôn ngữ <input type="text" size={5} value={cfg.hl || ''} onChange={(e) => change(() => setCfg({ ...cfg, hl: e.target.value.slice(0, 5) }))} data-mr-qa-hl="1" /></label>
          <label>Thiết bị <select value={cfg.device || 'desktop'} onChange={(e) => change(() => setCfg({ ...cfg, device: e.target.value }))} data-mr-qa-device="1"><option value="desktop">desktop</option><option value="mobile">mobile</option></select></label>
          <label>Vị trí <input type="text" size={16} value={cfg.location || ''} placeholder="mặc định của kết nối" onChange={(e) => change(() => setCfg({ ...cfg, location: e.target.value || null }))} /></label>
        </div>
        {!p && !rec && <div className="row"><button type="button" disabled={!clean.length || clean.length > qa.max_queries || !!busy} onClick={preview} data-mr-act="qa-plan">{busy === 'plan' ? 'Đang kiểm tra…' : 'Xem lượt sẽ dùng'}</button><span className="muted small">Bước này không tốn lượt tìm kiếm.</span></div>}
        {p && (
          <div className="banner warn small" data-mr-qa-plan={p.requests}>
            Sẽ dùng <b>{p.requests} lượt</b> tìm kiếm {p.label} (kết nối #{p.connection_id}) · {p.credits_remaining != null ? <>còn <b data-mr-qa-credits={p.credits_remaining}>{p.credits_remaining}</b> lượt{p.plan_label ? ` (gói ${p.plan_label})` : ''}</> : 'không đọc được số lượt còn lại'} · {[p.config.gl, p.config.hl, p.config.device, p.config.location].filter(Boolean).join(' / ')} · top {p.config.num}.
            <div className="row"><button type="button" className="primary" disabled={!!busy} onClick={go} data-mr-act="qa-run">{busy === 'run' ? 'Đang lấy SERP…' : `Chạy Quick Audit (${p.requests} lượt)`}</button><button type="button" onClick={() => setPlan(null)}>Hủy</button></div>
          </div>
        )}
        {error && <div className="banner err small" data-mr-qa-error="1">{error}</div>}
        {rec && <QuickAuditResult rec={rec} evidence={result.evidence} />}
      </div>
    </div>
  );
}

function QuickAuditResult({ rec, evidence }) {
  return (
    <div className="stack mr-gap8" data-mr-qa-result={rec.status}>
      <div className={`banner small ${rec.status === 'completed' ? 'ok' : rec.status === 'partial' ? 'warn' : 'err'}`}>
        {rec.status === 'failed' ? 'Quick Audit lỗi' : 'Quick Audit xong'} · đã dùng {rec.requests_used ?? '?'} lượt{rec.credits_after != null ? ` · còn ${rec.credits_after}` : ''} · {when(rec.ran_at)}.
        {rec.status !== 'failed' && <> Công cụ hoạt động với dữ liệu thật.</>}
        {rec.unlocked.length > 0 ? <> Có bằng chứng mẫu để audit lại: <b data-mr-qa-unlocked={rec.unlocked.length}>{rec.unlocked.join(', ')}</b>.</> : rec.status !== 'failed' && rec.affected_findings.length ? ` Phát hiện liên quan: ${rec.affected_findings.join(', ')}.` : ''}
      </div>
      {rec.status !== 'failed' && rec.coverage && <div className="banner warn small" data-mr-qa-coverage={rec.coverage.level}>{rec.coverage.note} Các phát hiện vẫn cần thêm truy vấn hoặc dữ liệu khác nếu muốn kết luận chung.</div>}
      {rec.results.filter((r) => !r.ok).map((r) => <div key={r.query} className="small se-err-text">“{r.query}”: {r.error || r.status}</div>)}
      {evidence.map((e) => {
        const feats = Object.entries(e.features || {});
        return (
          <details key={e.ref} className="mr-serp small" data-mr-serp={e.ref}>
            <summary><b>{e.ref}</b> · “{e.query}” · {(e.organic || []).length} kết quả organic · có: {feats.filter(([, f]) => f.status === 'present').map(([, f]) => `${f.label}${f.sample && f.sample.length ? '' : ' (chưa lấy nội dung)'}`).join(', ') || 'không thấy tính năng nào'}</summary>
            <div className="muted">Nguồn: SerpApi · search_id {e.provenance && e.provenance.search_id} · {when(e.retrieved_at)} · {[e.config && e.config.gl, e.config && e.config.hl, e.config && e.config.device].filter(Boolean).join('/')}{e.provenance && e.provenance.google_url ? <> · {e.provenance.google_url}</> : null}</div>
            <ol className="mr-serp-list">{(e.organic || []).slice(0, 10).map((o) => <li key={`${o.position}-${o.link}`}>{o.domain} — {o.title}</li>)}</ol>
            <div>Không thấy trong lần lấy này (không có nghĩa là không tồn tại): {feats.filter(([, f]) => f.status === 'not_observed').map(([, f]) => f.label).join(', ') || '—'}</div>
            {(e.present_unparsed || []).length > 0 && <div className="muted">Khối khác chưa phân tích: {e.present_unparsed.join(', ')}</div>}
            {e.limits && <div className="muted" data-mr-serp-limits="1">{e.limits}</div>}
          </details>
        );
      })}
    </div>
  );
}
