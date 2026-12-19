import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../../api';
import {
  PRIMARY, LABEL, KNOWLEDGE, ANALYSIS, WRITE, SECURITY, DATA, REQ_STATE, LEVEL, TOOL_STATUS, TOOL_TONE, SECTION_TYPE, ORIGIN,
  SECTION_STATUS, GAP, IMPLEMENTATION, REMEDIATION, JOB_TYPE, ITEM_STATUS, INSTALL_STATE, UPDATE_STATUS, LIFECYCLE, COST, KIND,
  SCHEDULES, INTEGRATION, INTEGRATION_HINT, INTEGRATION_TONE, MODE, lbl, fmtDate, shortSha, matchesFilter, matchesText, coverageText,
} from './labels';
import { DataTab, freshnessText } from './DataImport';
import { ExecutionPanel } from './SkillExecution';

export const TABS = [
  ['library', 'Thư viện kỹ năng'],
  ['knowledge', 'Kho kiến thức'],
  ['tools', 'Công cụ'],
  ['data', 'Dữ liệu nhập'],
  ['demand', 'Nhu cầu công cụ'],
  ['updates', 'Cập nhật & lịch sử'],
];

const tone = (state) => (state === 'available' ? 'ok' : ['partial', 'stale', 'disconnected', 'requires_review'].includes(state) ? 'warn' : state === 'unauthorized' ? 'err' : 'muted');

export function Badge({ tone: t = 'muted', children, title }) {
  return <span className={`se-badge se-${t}`} title={title}>{children}</span>;
}

/**
 * Skills & Knowledge: community skills separated into knowledge, requirements and execution.
 * `systemSkills` renders the existing SEO-OPS system skills (kept as its own tab).
 */
export function SkillEcosystemView({ siteId, connected, onOpenSettings, systemSkills }) {
  // One-shot hint from Market Research ("Nhập dữ liệu" for a missing-evidence finding) opens the data tab.
  const [tab, setTab] = useState(() => { try { const h = sessionStorage.getItem('se.openTab'); if (h) { sessionStorage.removeItem('se.openTab'); return h; } } catch { /* storage off */ } return 'library'; });
  const [overview, setOverview] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState('');
  const [msg, setMsg] = useState(null);
  const [rev, setRev] = useState(0);
  const [importVendor, setImportVendor] = useState(null);
  const goImport = useCallback((vendor) => { setDetailId(null); setImportVendor(vendor || 'generic'); setTab('data'); }, []);
  const load = useCallback(async () => { setOverview(await unwrap(api.skillEco.overview(siteId || null))); }, [siteId]);
  useEffect(() => { load().catch((e) => setMsg({ tone: 'danger', text: e.message })); }, [load, rev]);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'skillEco.changed') setRev((r) => r + 1);
    if (ev.type === 'skillEco.job' && ['completed', 'partial', 'failed', 'cancelled'].includes(ev.job.status)) setRev((r) => r + 1);
    if (ev.type === 'seoData.changed') setRev((r) => r + 1);
    if (ev.type === 'skillEco.updates') setMsg({ tone: 'info', text: `Có ${ev.available} kỹ năng có bản cập nhật. Xem tab Cập nhật & lịch sử.` });
  }), []);
  const run = useCallback(async (fn, ok) => {
    setMsg(null);
    try { const r = await fn(); setRev((x) => x + 1); if (ok) setMsg({ tone: 'ok', text: typeof ok === 'function' ? ok(r) : ok }); return r; } catch (e) { setMsg({ tone: 'danger', text: e.message }); return null; }
  }, []);
  const openImport = (src = '') => { setImportSource(src); setImportOpen(true); };
  const jobs = overview ? overview.jobs.filter((j) => ['queued', 'running'].includes(j.status)) : [];
  return (
    <div className="se" data-view="skill-ecosystem">
      <div className="se-head">
        <div>
          <h2>Skills &amp; Knowledge</h2>
          <div className="muted small">Kiến thức chuyên môn được giữ độc lập với công cụ. Kết nối thêm công cụ là kỹ năng tự dùng được, không cần chuyển đổi lại.</div>
        </div>
        <div className="row">
          <button onClick={() => run(() => api.skillEco.recheck(siteId || null), 'Đã kiểm tra lại khả năng đáp ứng.')} data-act="recheck-all">Kiểm tra lại</button>
          <button className="primary" onClick={() => openImport()} data-act="add-skill">+ Thêm kỹ năng</button>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-se-tab={k}>{label}</button>)}
        {systemSkills && <button className={tab === 'system' ? 'on' : ''} onClick={() => setTab('system')} data-se-tab="system">Skill hệ thống SEO-OPS</button>}
      </div>
      {msg && <div className={`banner ${msg.tone}`} data-se-msg>{msg.text} <button className="link" onClick={() => setMsg(null)}>Đóng</button></div>}
      {!connected && tab !== 'system' && <div className="banner neutral small">Chưa kết nối SEO-OPS: công cụ SEO-OPS hiển thị “Chưa kết nối”. Kiến thức của kỹ năng vẫn xem được.</div>}
      {jobs.length > 0 && <JobStrip jobs={jobs} onCancel={(id) => run(() => api.skillEco.cancel(id), 'Đã gửi yêu cầu hủy.')} onOpen={() => setImportOpen(true)} />}
      {!overview ? <div className="skeleton">Đang tải…</div> : (
        <>
          {tab === 'library' && <LibraryTab overview={overview} siteId={siteId} onOpen={setDetailId} onImport={openImport} run={run} onInstallDemo={() => run(() => api.skillEco.installDemo(), (r) => (r.installed.length ? `Đã cài ${r.installed.length} kỹ năng mẫu (demo, không dùng AI).` : 'Kỹ năng mẫu đã có sẵn.'))} />}
          {tab === 'knowledge' && <KnowledgeTab rev={rev} onOpen={setDetailId} />}
          {tab === 'tools' && <ToolsTab siteId={siteId} rev={rev} run={run} onOpenSkill={setDetailId} onOpenSettings={onOpenSettings} onImport={goImport} />}
          {tab === 'data' && <DataTab siteId={siteId} rev={rev} onChanged={() => setRev((r) => r + 1)} initialVendor={importVendor} onConsumedVendor={() => setImportVendor(null)} />}
          {tab === 'demand' && <DemandTab siteId={siteId} rev={rev} onOpenSkill={setDetailId} />}
          {tab === 'updates' && <UpdatesTab overview={overview} siteId={siteId} run={run} onOpen={setDetailId} />}
          {tab === 'system' && systemSkills}
        </>
      )}
      {detailId && <SkillDrawer id={detailId} siteId={siteId} rev={rev} run={run} onClose={() => setDetailId(null)} onOpenSettings={onOpenSettings} onImport={goImport} />}
      {importOpen && <ImportWizard initialSource={importSource} siteId={siteId} recommended={overview ? overview.recommended : []} onClose={() => { setImportOpen(false); setRev((r) => r + 1); }} />}
    </div>
  );
}

function JobStrip({ jobs, onCancel, onOpen }) {
  return (
    <div className="se-jobs" data-se="jobs">
      {jobs.map((j) => (
        <div key={j.id} className="se-job">
          <span className="se-spin" />
          <b>{lbl(JOB_TYPE, j.type)}</b>
          <span className="muted small">{j.label} · {j.progress.done}/{j.progress.total || '?'}{j.progress.current ? ` · ${j.progress.current}` : ''}</span>
          <button className="link" onClick={onOpen}>Xem</button>
          <button className="link danger-ghost" onClick={() => onCancel(j.id)}>Hủy</button>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Tab 1 — library
// ---------------------------------------------------------------------------------------------

const FILTERS = [['all', 'Tất cả'], ['active', 'Đang dùng'], ['review', 'Chờ duyệt'], ['update', 'Có cập nhật'], ['missing', 'Thiếu công cụ bắt buộc']];

function LibraryTab({ overview, siteId, onOpen, onImport, run, onInstallDemo }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const skills = overview.skills.filter((s) => matchesFilter(s, filter) && matchesText(`${s.name} ${s.description} ${s.source.repository || ''}`, q));
  const installedRepos = new Set(overview.skills.map((s) => s.source.repository));
  const rec = overview.recommended.filter((r) => !installedRepos.has(r.repository));
  return (
    <div className="stack" data-se="library">
      {overview.demo && (
        <div className="banner warn small" data-se="demo">
          Chế độ demo (DESKTOP_AGENT_SKILL_DEMO=1): kỹ năng mẫu tổng hợp, chuyển đổi bằng bộ chuyển đổi tất định của Native Agent Core — không dùng AI, không phải hướng dẫn SEO chuyên môn.
          {' '}<button onClick={onInstallDemo} data-act="install-demo">Cài kỹ năng mẫu</button>
        </div>
      )}
      {rec.map((r) => <RecommendedCard key={r.id} source={r} onImport={() => onImport(r.url)} />)}
      <div className="se-toolbar">
        <input className="se-search" placeholder="Tìm kỹ năng…" value={q} onChange={(e) => setQ(e.target.value)} data-se="search" />
        <div className="se-seg">{FILTERS.map(([k, l]) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)} data-se-filter={k}>{l}</button>)}</div>
      </div>
      {overview.skills.length === 0
        ? <div className="se-empty"><b>Chưa có kỹ năng nào.</b><div className="muted small">Thêm từ repository GitHub công khai, thư mục hoặc file SKILL.md trên máy.</div><button className="primary" onClick={() => onImport()}>+ Thêm kỹ năng</button></div>
        : <SkillList skills={skills} onOpen={onOpen} actions={(s) => <SkillActions skill={s} siteId={siteId} run={run} onOpen={onOpen} />} />}
    </div>
  );
}

export function RecommendedCard({ source, onImport }) {
  return (
    <div className="se-rec" data-se="recommended" data-repo={source.repository}>
      <div>
        <div className="row"><b>{source.title}</b><Badge tone="info">Đề xuất</Badge><span className="muted small">{source.repository} · {source.license}</span></div>
        <div className="muted small">{source.description}</div>
      </div>
      <button className="primary" onClick={onImport} data-act="import-recommended">Xem kỹ năng</button>
    </div>
  );
}

export function SkillList({ skills, onOpen, actions }) {
  if (!skills.length) return <div className="empty">Không có kỹ năng phù hợp bộ lọc.</div>;
  return (
    <div className="se-list" data-se="skill-list">
      {skills.map((s) => <SkillRow key={s.id} skill={s} onOpen={onOpen} actions={actions} />)}
    </div>
  );
}

export function SkillRow({ skill: s, onOpen, actions }) {
  const cov = coverageText(s.readiness.coverage);
  const primaryTone = s.readiness.primary === 'ready_for_analysis' ? 'ok' : s.readiness.primary === 'blocked' ? 'err' : s.readiness.primary === 'awaiting_review' ? 'info' : 'warn';
  return (
    <div className="se-row" data-skill={s.id} data-primary={s.readiness.primary}>
      <div className="se-row-main" onClick={() => onOpen(s.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(s.id); }}>
        <div className="row">
          <b className="se-name">{s.name}</b>
          <Badge tone={primaryTone}>{lbl(PRIMARY, s.readiness.primary)}</Badge>
          {s.origin && <Badge tone={s.origin.kind === 'fixture' ? 'warn' : 'info'} title={s.origin.detail}><span data-skill-origin={s.origin.kind}>{s.origin.label}</span></Badge>}
          {s.active ? <Badge tone="ok">Đang dùng</Badge> : <Badge>{s.lifecycle === 'awaiting_review' ? 'Chưa kích hoạt' : 'Tạm ngưng'}</Badge>}
          {s.update && s.update.status === 'update_available' && <Badge tone="info">Có cập nhật</Badge>}
        </div>
        <div className="se-desc">{s.description}</div>
        <div className="se-meta">
          <span title="Kiến thức">Kiến thức: <b>{lbl(KNOWLEDGE, s.readiness.knowledge)}</b> ({s.readiness.knowledge_sections} mục)</span>
          <span>Phân tích: <b>{lbl(ANALYSIS, s.readiness.analysis)}</b></span>
          {s.readiness.write !== 'not_applicable' && <span>Ghi dữ liệu: <b>{lbl(WRITE, s.readiness.write)}</b></span>}
          {cov && <span title="Số chức năng bắt buộc đang được một công cụ đáp ứng đầy đủ / tổng số chức năng bắt buộc">{cov}</span>}
        </div>
        {s.missing_required.length > 0 && (
          <div className="se-missing small">Thiếu bắt buộc: {s.missing_required.slice(0, 4).map((m) => m.name).join(' · ')}{s.missing_required.length > 4 ? ` · +${s.missing_required.length - 4}` : ''}</div>
        )}
        <div className="muted small">{s.source.repository || 'Thư mục trên máy'} · v{s.version} · commit {shortSha(s.source.commit)} · cập nhật {fmtDate(s.updated_at)}</div>
      </div>
      {actions && <div className="se-row-actions">{actions(s)}</div>}
    </div>
  );
}

function SkillActions({ skill: s, siteId, run, onOpen }) {
  const [busy, setBusy] = useState(false);
  const act = async (fn, ok) => { setBusy(true); await run(fn, ok); setBusy(false); };
  const candidate = (s.candidates || []).slice(-1)[0];
  return (
    <>
      <button onClick={() => onOpen(s.id)}>Xem chi tiết</button>
      {s.active
        ? <button disabled={busy} onClick={() => act(() => api.skillEco.deactivate(s.id), `Đã tạm ngưng ${s.name}.`)}>Tạm ngưng</button>
        : candidate ? <button className="primary" disabled={busy} onClick={() => onOpen(s.id)} title="Xem lại kết quả trước khi kích hoạt">Duyệt &amp; kích hoạt</button>
          : <button disabled={busy} onClick={() => act(() => api.skillEco.rollback(s.id, null), `Đã kích hoạt lại ${s.name}.`)}>Kích hoạt lại</button>}
      <details className="se-more">
        <summary>…</summary>
        <div className="se-menu">
          {s.update && s.update.status === 'update_available' && <button disabled={busy} onClick={() => act(() => api.skillEco.prepareUpdate(s.id), 'Đang chuẩn bị bản cập nhật (chạy nền).')}>Cập nhật</button>}
          <button disabled={busy} onClick={() => act(() => api.skillEco.recheck(siteId || null), 'Đã kiểm tra lại.')}>Kiểm tra lại</button>
          <button disabled={busy} onClick={() => act(() => api.skillEco.rollback(s.id, null), 'Đã khôi phục phiên bản trước.')}>Khôi phục phiên bản trước</button>
          <button className="danger-ghost" disabled={busy} onClick={() => { if (window.confirm(`Gỡ “${s.name}” khỏi thư viện? Lịch sử phiên bản được giữ lại.`)) act(() => api.skillEco.uninstall(s.id), `Đã gỡ ${s.name}.`); }}>Gỡ khỏi thư viện</button>
        </div>
      </details>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Tab 2 — knowledge
// ---------------------------------------------------------------------------------------------

function KnowledgeTab({ rev, onOpen }) {
  const [index, setIndex] = useState(null);
  const [skill, setSkill] = useState(null);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState(null);
  useEffect(() => { unwrap(api.skillEco.knowledge()).then((x) => { setIndex(x); setSkill((cur) => cur || (x[0] && x[0].skill_id) || null); }).catch((e) => setMsg(e.message)); }, [rev]);
  if (msg) return <div className="banner danger">{msg}</div>;
  if (!index) return <div className="skeleton">Đang tải…</div>;
  if (!index.length) return <div className="empty">Chưa có kỹ năng nào để xem kiến thức.</div>;
  const entry = index.find((x) => x.skill_id === skill) || index[0];
  const allHits = q ? index.flatMap((e) => e.sections.filter((s) => matchesText(`${s.title} ${s.content}`, q)).map((s) => ({ ...s, skill: e }))) : null;
  return (
    <div className="se-kb" data-se="knowledge">
      <aside className="se-kb-side">
        <input className="se-search" placeholder="Tìm trong toàn bộ kiến thức…" value={q} onChange={(e) => setQ(e.target.value)} data-se="kb-search" />
        <ul>{index.map((e) => (
          <li key={e.skill_id} className={e.skill_id === entry.skill_id && !q ? 'on' : ''} onClick={() => { setSkill(e.skill_id); setQ(''); }}>
            <div>{e.name}</div><div className="muted small">{e.summary.content_sections} mục · {lbl(LIFECYCLE, e.lifecycle)}</div>
          </li>
        ))}</ul>
      </aside>
      <section className="se-kb-main">
        <div className="banner info small">Kiến thức dưới đây là tài liệu tham khảo đã được xem xét, không phải lệnh thực thi. Agent dùng nó để lập luận; nó không thể đổi quyền, công cụ hay chính sách của SEO-OPS.</div>
        {allHits ? (
          <>
            <div className="muted small">{allHits.length} kết quả cho “{q}”</div>
            {allHits.slice(0, 80).map((s) => <KnowledgeSection key={`${s.skill.skill_id}:${s.id}`} section={s} skillName={s.skill.name} />)}
          </>
        ) : <KnowledgeBody entry={entry} onOpen={onOpen} />}
      </section>
    </div>
  );
}

export function KnowledgeBody({ entry, onOpen }) {
  const groups = useMemo(() => {
    const g = new Map();
    for (const s of entry.sections) { if (!g.has(s.type)) g.set(s.type, []); g.get(s.type).push(s); }
    return [...g.entries()];
  }, [entry]);
  return (
    <div className="stack" data-kb-skill={entry.skill_id}>
      <div className="row between">
        <div><h3 style={{ margin: 0 }}>{entry.name}</h3><div className="muted small">{entry.source.repository || 'Nguồn trên máy'} · commit {shortSha(entry.source.commit)} · {entry.source.license || 'chưa rõ license'} · v{entry.version}</div></div>
        {onOpen && <button onClick={() => onOpen(entry.skill_id)}>Xem khả năng đáp ứng</button>}
      </div>
      <div className="se-kpis">
        <Kpi label="Mục kiến thức" value={entry.summary.content_sections} />
        <Kpi label="Giữ từ nguồn" value={(entry.summary.by_origin || {}).source || 0} />
        <Kpi label="Model diễn giải" value={(entry.summary.by_origin || {}).adaptation || 0} />
        <Kpi label="Khoảng trống" value={entry.gaps.length} />
      </div>
      {groups.map(([type, list]) => (
        <div key={type}>
          <h4 className="se-group">{lbl(SECTION_TYPE, type)} <span className="muted">({list.length})</span></h4>
          {list.map((s) => <KnowledgeSection key={s.id} section={s} />)}
        </div>
      ))}
      {entry.gaps.length > 0 && (
        <div className="card" data-se="gaps">
          <h4>Thiếu sót và phần không thực thi được</h4>
          <ul className="compact-list small">{entry.gaps.map((g, i) => <li key={i}><b>{lbl(GAP, g.kind)}</b>: {g.item}{g.note ? ` — ${g.note}` : ''}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value }) {
  return <div className="se-kpi"><div className="se-kpi-v">{value}</div><div className="muted small">{label}</div></div>;
}

export function KnowledgeSection({ section: s, skillName }) {
  return (
    <details className="se-sec" data-section={s.id} data-origin={s.origin}>
      <summary>
        <span className="se-sec-title">{s.title}</span>
        {skillName && <span className="muted small"> · {skillName}</span>}
        <Badge tone={s.origin === 'source' ? 'ok' : s.origin === 'host_interpretation' ? 'info' : 'muted'}>{lbl(ORIGIN, s.origin)}</Badge>
        {s.status !== 'preserved' && s.status !== 'adapted' && <Badge tone="warn">{lbl(SECTION_STATUS, s.status)}</Badge>}
        {s.mandatory && <Badge tone="info">Bắt buộc tuân theo</Badge>}
      </summary>
      <div className="se-sec-body">
        <div className="se-pre">{s.content}</div>
        {s.evidence_required && s.evidence_required.length > 0 && <div className="small"><b>Bằng chứng cần có:</b> {s.evidence_required.join('; ')}</div>}
        {s.capabilities && s.capabilities.length > 0 && <div className="small"><b>Liên quan chức năng:</b> {s.capabilities.map((c) => c.name).join(', ')}</div>}
        {s.source_refs && s.source_refs.length > 0 && <div className="muted small">Nguồn: {s.source_refs.slice(0, 4).join(', ')}</div>}
      </div>
    </details>
  );
}

// ---------------------------------------------------------------------------------------------
// Tab 3 — tools
// ---------------------------------------------------------------------------------------------


function ToolsTab({ siteId, rev, run, onOpenSkill, onOpenSettings, onImport }) {
  const [tools, setTools] = useState(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [filter, setFilter] = useState('all');
  const [msg, setMsg] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { unwrap(api.skillEco.tools(siteId || null)).then(setTools).catch((e) => setMsg(e.message)); }, [siteId, rev, tick]);
  if (msg) return <div className="banner danger">{msg}</div>;
  if (!tools) return <div className="skeleton">Đang tải…</div>;
  const cats = [...new Set(tools.map((t) => t.category))];
  const shown = tools.filter((t) => (cat === 'all' || t.category === cat)
    && (filter === 'all' || t.integration === filter)
    && matchesText(`${t.name} ${t.vendor} ${t.description} ${t.provides.map((p) => p.name).join(' ')}`, q));
  const counts = Object.fromEntries(Object.keys(INTEGRATION).map((k) => [k, tools.filter((t) => t.integration === k).length]));
  const groups = Object.keys(INTEGRATION).map((k) => [k, shown.filter((t) => t.integration === k)]).filter(([, l]) => l.length);
  const test = async (t) => {
    if (!siteId) return run(async () => { throw new Error('Chọn một website ở thanh trên để kiểm tra kết nối.'); });
    await run(() => api.skillEco.testTool(t.id, siteId), (r) => `${t.name}: ${lbl(TOOL_STATUS, r.status)}${r.message ? ` — ${r.message}` : ''}`);
    setTick((x) => x + 1);
  };
  return (
    <div className="stack" data-se="tools">
      <div className="se-toolbar">
        <input className="se-search" placeholder="Tìm công cụ hoặc chức năng…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="se-select" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="all">Mọi nhóm</option>
          {cats.map((c) => <option key={c} value={c}>{c === 'seo-ops' ? 'SEO-OPS' : c}</option>)}
        </select>
      </div>
      <div className="se-seg se-integration" data-se="integration-filter">
        <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>Tất cả ({tools.length})</button>
        {Object.entries(INTEGRATION).map(([k, l]) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)} title={INTEGRATION_HINT[k]} data-integration-filter={k}>{l} ({counts[k]})</button>)}
      </div>
      <div className="muted small">Trạng thái lấy từ kết nối thật theo website đang chọn{siteId ? '' : ' (chưa chọn website)'}: backend SEO-OPS, Search Console, dữ liệu đã nhập. “Đề xuất” chỉ hiện khi sản phẩm bổ sung được chức năng còn thiếu cho kỹ năng đã cài; không có nút kết nối giả.</div>
      {groups.map(([k, list]) => (
        <div key={k} className="stack" data-integration-group={k}>
          <h4 className="se-group-title"><Badge tone={INTEGRATION_TONE[k]}>{INTEGRATION[k]}</Badge> <span className="muted small">{INTEGRATION_HINT[k]}</span></h4>
          <div className="se-grid">{list.map((t) => <ToolCard key={t.id} tool={t} all={tools} onTest={() => test(t)} onOpenSkill={onOpenSkill} onConfigure={onOpenSettings} onImport={onImport} onRecheck={() => run(() => api.skillEco.recheck(siteId || null), 'Đã kiểm tra lại khả năng đáp ứng.')} />)}</div>
        </div>
      ))}
    </div>
  );
}

export function ToolCard({ tool: t, all = [], onTest, onOpenSkill, onConfigure, onRecheck, onImport }) {
  const [open, setOpen] = useState(null);
  const caps = new Set(t.provides.map((p) => p.capability));
  const alternatives = all.filter((x) => x.id !== t.id && x.provides.some((p) => caps.has(p.capability)));
  return (
    <div className="se-tool" data-tool={t.id} data-status={t.status} data-integration={t.integration}>
      <div className="row between">
        <div><b>{t.name}</b><div className="muted small">{t.vendor || '—'} · {lbl(KIND, t.kind)} · {lbl(COST, t.cost)}{t.mode ? ` · ${MODE[t.mode]}` : ''}</div></div>
        <div className="se-badges">
          {t.integration && <Badge tone={INTEGRATION_TONE[t.integration]} title={INTEGRATION_HINT[t.integration]}>{INTEGRATION[t.integration]}</Badge>}
          {t.status !== t.integration && <Badge tone={TOOL_TONE[t.status] || 'muted'}>{lbl(TOOL_STATUS, t.status)}</Badge>}
        </div>
      </div>
      {t.description && <div className="small">{t.description}</div>}
      <div className="se-chips">{t.provides.map((p) => <span key={p.capability} className="se-chip" title={p.limitations.join('\n')}>{p.name}{p.quality === 'partial' ? ' (một phần)' : ''}{p.access.includes('write') ? ' · ghi' : ''}</span>)}</div>
      {t.state && t.state.message && !t.gsc && <div className="muted small">{t.state.message}</div>}
      {t.gsc && <GscDetail gsc={t.gsc} />}
      {t.import && <ImportDetail imp={t.import} paid={t.kind !== 'import'} />}
      {t.fills_missing && t.fills_missing.length > 0 && t.integration === 'recommended' && <div className="small">Bổ sung chức năng còn thiếu: {t.fills_missing.map((f) => f.name).join(', ')}</div>}
      {t.permissions.length > 0 && <div className="muted small">Quyền: {t.permissions.join(', ')}</div>}
      {t.limitations.length > 0 && <div className="se-limit small">{t.limitations[0]}{t.limitations.length > 1 ? ` (+${t.limitations.length - 1})` : ''}</div>}
      <div className="se-tool-foot">
        <span className="small">{t.skill_count} kỹ năng hưởng lợi</span>
        <div className="row">
          {t.configure && t.configure.action !== 'open_import' && <button onClick={onConfigure}>{t.configure.label || 'Cấu hình kết nối'}</button>}
          {onImport && t.import && <button onClick={() => onImport(t.import.tool_id.replace(/^import\./, ''))} data-act="tool-import">{t.import.datasets ? 'Nhập thêm dữ liệu' : 'Nhập dữ liệu từ file'}</button>}
          {t.testable && <button onClick={onTest}>Kiểm tra kết nối</button>}
          {t.skill_count > 0 && <button className="link" onClick={() => setOpen(open === 'skills' ? null : 'skills')}>Kỹ năng liên quan</button>}
          {alternatives.length > 0 && <button className="link" onClick={() => setOpen(open === 'alt' ? null : 'alt')}>Công cụ thay thế</button>}
          {t.implementation === 'implemented' && onRecheck && <button className="link" onClick={onRecheck}>Kiểm tra lại</button>}
          {t.homepage && t.implementation !== 'implemented' && <a className="small" href={t.homepage} target="_blank" rel="noreferrer noopener">Trang sản phẩm</a>}
        </div>
      </div>
      {open === 'skills' && <ul className="compact-list small">{t.skills.map((s) => <li key={s.id}><button className="link" onClick={() => onOpenSkill(s.id)}>{s.name}</button> <span className="muted">({lbl(LEVEL, s.level)})</span></li>)}</ul>}
      {open === 'alt' && <ul className="compact-list small">{alternatives.map((a) => <li key={a.id}>{a.name} <span className="muted">— {lbl(TOOL_STATUS, a.status)}</span></li>)}</ul>}
    </div>
  );
}

function GscDetail({ gsc: g }) {
  if (!g.checked) return <div className="muted small">Chưa đọc trạng thái Search Console. Bấm “Kiểm tra kết nối”.</div>;
  if (g.error) return <div className="banner warn small" data-se="gsc">{g.summary}</div>;
  const m = g.metrics;
  return (
    <div className="se-gsc small" data-se="gsc">
      <dl className="se-kv">
        <dt>Kết nối backend</dt><dd>{g.backend.label || g.backend.state}</dd>
        <dt>Property</dt><dd>{g.property.url || '—'}{g.property.mapping_label ? ` · ${g.property.mapping_label}` : ''}</dd>
        <dt>Quyền</dt><dd>{g.permission.label || g.permission.code}</dd>
        <dt>Dữ liệu</dt><dd>{g.data.present_days} ngày{g.data.updated_at ? ` · cập nhật ${String(g.data.updated_at).slice(0, 10)}` : ''}{g.data.coverage && g.data.coverage.label ? ` · ${g.data.coverage.label}` : ''}</dd>
        {m && m.clicks != null && <><dt>12 tháng</dt><dd>{Number(m.clicks).toLocaleString('vi-VN')} clicks · {Number(m.impressions).toLocaleString('vi-VN')} impressions</dd></>}
      </dl>
      <ul className="compact-list">{g.capabilities.map((c) => <li key={c.id}><Badge tone={c.available ? 'ok' : 'muted'}>{c.available ? 'Có' : 'Chưa'}</Badge> {c.label}<div className="muted">{c.reason}</div></li>)}</ul>
    </div>
  );
}

function ImportDetail({ imp, paid }) {
  if (!imp.datasets) return paid ? <div className="muted small">API chưa tích hợp. Có thể nhập file báo cáo xuất từ sản phẩm này (không cần API).</div> : null;
  return (
    <div className="small" data-se="import-summary">
      <b>{imp.datasets} bộ dữ liệu nhập</b> · {imp.rows.toLocaleString('vi-VN')} dòng · {imp.types.join(', ')}
      {imp.latest && <div className="muted">Mới nhất: {imp.latest.file_name} · thu thập {imp.latest.collected_at} · {freshnessText(imp.latest.freshness)}</div>}
      {paid && <div className="muted">API của sản phẩm chưa tích hợp: dữ liệu trên là ảnh chụp từ file.</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Tab 4 — demand
// ---------------------------------------------------------------------------------------------

function DemandTab({ siteId, rev, onOpenSkill }) {
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { unwrap(api.skillEco.demand(siteId || null)).then(setD).catch((e) => setMsg(e.message)); }, [siteId, rev]);
  if (msg) return <div className="banner danger">{msg}</div>;
  if (!d) return <div className="skeleton">Đang tải…</div>;
  return <DemandBody demand={d} onOpenSkill={onOpenSkill} />;
}

export function DemandBody({ demand, onOpenSkill }) {
  const required = demand.rows.filter((r) => r.required > 0);
  const optional = demand.rows.filter((r) => r.required === 0);
  return (
    <div className="stack" data-se="demand">
      <div className="muted small">Tính từ yêu cầu thật của {demand.skills_considered} kỹ năng đã cài, theo website đang chọn. Mỗi kỹ năng chỉ được đếm một lần cho mỗi chức năng, ở mức cao nhất (bắt buộc &gt; khuyến nghị &gt; tùy chọn). Chức năng đã đáp ứng không nằm trong bảng.</div>
      <DemandTable title="Chức năng bắt buộc còn thiếu" rows={required} onOpenSkill={onOpenSkill} kind="required" />
      <DemandTable title="Bổ sung tùy chọn" rows={optional} onOpenSkill={onOpenSkill} kind="optional" />
    </div>
  );
}

function DemandTable({ title, rows, onOpenSkill, kind }) {
  const [open, setOpen] = useState(null);
  return (
    <div className="card" data-demand={kind}>
      <h3>{title} <span className="muted small">({rows.length})</span></h3>
      {!rows.length ? <div className="muted small">Không có.</div> : (
        <div className="table-wrap">
          <table className="se-table">
            <thead><tr><th>Chức năng</th><th>Skill hưởng lợi</th><th>Bắt buộc / KN / TC</th><th>Công cụ đề xuất</th><th>Thay thế sẵn có</th><th>Trạng thái</th></tr></thead>
            <tbody>{rows.map((r) => (
              <React.Fragment key={r.capability}>
                <tr data-capability={r.capability}>
                  <td><b>{r.display_name}</b>{r.unverified && <div className="muted small">Chưa xác minh</div>}</td>
                  <td><button className="link" onClick={() => setOpen(open === r.capability ? null : r.capability)} data-act="demand-skills">{r.affected_skills}</button></td>
                  <td className="small">{r.required} / {r.recommended} / {r.optional}</td>
                  <td className="small">{[...r.implemented_tools, ...r.suggested_tools].map((t) => t.name).join(' · ') || '—'}</td>
                  <td className="small">{r.alternatives.length ? r.alternatives.map((a) => a.name).join(' · ') : '—'}</td>
                  <td className="small">{lbl(IMPLEMENTATION, r.implementation)}</td>
                </tr>
                {open === r.capability && (
                  <tr className="se-subrow"><td colSpan={6}>{r.skills.map((s) => <button key={s.skill_id} className="chip" onClick={() => onOpenSkill(s.skill_id)}>{s.name} · {lbl(LEVEL, s.level)} · {lbl(REQ_STATE, s.state)}</button>)}</td></tr>
                )}
              </React.Fragment>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Tab 5 — updates & history
// ---------------------------------------------------------------------------------------------

function UpdatesTab({ overview, siteId, run, onOpen }) {
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(overview.settings);
  const [compare, setCompare] = useState(null);
  const check = async () => { setBusy(true); const r = await run(() => api.skillEco.checkUpdates()); if (r) setResults(r); setBusy(false); };
  const byId = new Map((results || []).map((r) => [r.skill_id, r]));
  return (
    <div className="stack" data-se="updates">
      <div className="se-toolbar">
        <button className="primary" disabled={busy} onClick={check} data-act="check-updates">{busy ? 'Đang kiểm tra…' : 'Kiểm tra cập nhật'}</button>
        <label className="row small">Tự kiểm tra:
          <select className="se-select" value={settings.updateIntervalHours} onChange={async (e) => { const s = await run(() => api.skillEco.setSettings({ updateIntervalHours: Number(e.target.value) })); if (s) setSettings(s); }}>
            {SCHEDULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <span className="muted small">Lần cuối: {fmtDate(settings.lastUpdateCheck)}. Chỉ so commit và hash nguồn, không gọi AI. Bản mới không bao giờ tự kích hoạt.</span>
      </div>
      {overview.skills.length === 0 ? <div className="empty">Chưa có kỹ năng nào.</div> : overview.skills.map((s) => (
        <UpdateRow key={s.id} skill={s} result={byId.get(s.id)} run={run} onOpen={onOpen} onCompare={async (v) => { const c = await run(() => api.skillEco.compare(s.id, v, siteId || null)); if (c) setCompare({ skill: s, ...c }); }} />
      ))}
      {compare && <CompareModal data={compare} onClose={() => setCompare(null)} onActivate={async () => { const r = await run(() => api.skillEco.activate(compare.skill.id, compare.target), `Đã kích hoạt v${compare.target}.`); if (r) setCompare(null); }} />}
    </div>
  );
}

function UpdateRow({ skill: s, result, run, onOpen, onCompare }) {
  const status = result ? result.status : s.update ? s.update.status : null;
  const candidate = (s.candidates || []).slice(-1)[0];
  return (
    <div className="se-row" data-update={s.id}>
      <div className="se-row-main">
        <div className="row"><b>{s.name}</b>{status && <Badge tone={status === 'update_available' ? 'info' : status === 'error' ? 'err' : 'muted'}>{lbl(UPDATE_STATUS, status)}</Badge>}{candidate && <Badge tone="warn">Có bản chờ duyệt v{candidate}</Badge>}</div>
        <div className="se-meta small">
          <span>Nguồn: {s.source.repository || 'Thư mục trên máy'}{s.source.path ? `/${s.source.path}` : ''}</span>
          <span>Đang dùng: {s.active ? `v${s.version}` : '—'}</span>
          <span>Commit: {shortSha(s.source.commit)}{result && result.latest_commit && result.latest_commit !== s.source.commit ? ` → ${shortSha(result.latest_commit)}` : ''}</span>
          {result && result.changes > 0 && <span>{result.changes} file thay đổi{result.affects_runtime ? ' (có script/phụ thuộc)' : ''}{result.license_changed ? ' · license đổi' : ''}</span>}
          {result && result.error && <span className="se-err">{result.error}</span>}
        </div>
      </div>
      <div className="se-row-actions">
        {status === 'update_available' && <button className="primary" onClick={() => { if (window.confirm('Chuẩn bị cập nhật sẽ gọi Agent Provider (Antigravity) để chuyển đổi lại phần thay đổi. Bản hiện tại vẫn giữ nguyên cho đến khi bạn duyệt. Tiếp tục?')) run(() => api.skillEco.prepareUpdate(s.id), 'Đang chuẩn bị bản cập nhật (chạy nền).'); }}>Chuẩn bị cập nhật</button>}
        {candidate && <button onClick={() => onCompare(candidate)}>So sánh &amp; duyệt</button>}
        <button onClick={() => onOpen(s.id)}>Lịch sử</button>
      </div>
    </div>
  );
}

function CompareModal({ data, onClose, onActivate }) {
  const d = data.diff;
  return (
    <div className="se-overlay" onClick={onClose}>
      <div className="se-modal" onClick={(e) => e.stopPropagation()} data-se="compare">
        <div className="row between"><h3 style={{ margin: 0 }}>{data.skill.name}: v{data.base || '—'} → v{data.target}</h3><button onClick={onClose}>Đóng</button></div>
        {!d ? <div className="muted">Chưa có phiên bản đang dùng để so sánh.</div> : <VersionDiff diff={d} />}
        <div className="row between">
          <span className="muted small">Commit {shortSha(data.base_commit)} → {shortSha(data.target_commit)}</span>
          <button className="primary" onClick={onActivate}>Kích hoạt v{data.target}</button>
        </div>
      </div>
    </div>
  );
}

export function VersionDiff({ diff }) {
  const k = diff.knowledge || {};
  const r = diff.requirements || {};
  const rd = diff.readiness;
  const list = (arr, f) => (arr && arr.length ? <ul className="compact-list small">{arr.slice(0, 30).map((x, i) => <li key={i}>{f(x)}</li>)}</ul> : <div className="muted small">Không có.</div>);
  return (
    <div className="grid2">
      <div className="card"><h4>Kiến thức</h4>
        <div className="small">Thêm: {(k.added || []).length} · Bỏ: {(k.removed || []).length} · Sửa: {(k.changed || []).length}</div>
        {list([...(k.added || []).map((x) => `+ ${x.title || x.id}`), ...(k.removed || []).map((x) => `− ${x.title || x.id}`), ...(k.changed || []).map((x) => `~ ${x.title || x.id}`)], (x) => x)}
      </div>
      <div className="card"><h4>Yêu cầu công cụ</h4>
        {list([...(r.added || []).map((x) => `+ ${x.capability || (x.original || []).join(', ')} (${lbl(LEVEL, x.level)})`), ...(r.removed || []).map((x) => `− ${x.capability} (${lbl(LEVEL, x.level)})`), ...(r.level_changed || []).map((x) => `~ ${x.capability}: ${lbl(LEVEL, x.from)} → ${lbl(LEVEL, x.to)}`)], (x) => x)}
        {(r.unverified_added || []).length > 0 && <div className="muted small">Chức năng mới chưa xác minh: {r.unverified_added.filter(Boolean).join(', ') || r.unverified_added.length}</div>}
        {r.permission_changes && (r.permission_changes.write_added || []).length > 0 && <div className="se-err small">Thêm yêu cầu ghi dữ liệu: {r.permission_changes.write_added.join(', ')}</div>}
      </div>
      <div className="card"><h4>Khả năng đáp ứng</h4>
        {rd && rd.before ? (<>
          <div className="small">Phân tích: {lbl(ANALYSIS, rd.before.analysis)} → {lbl(ANALYSIS, rd.after.analysis)}</div>
          <div className="small">Ghi: {lbl(WRITE, rd.before.write)} → {lbl(WRITE, rd.after.write)}</div>
          <div className="small">Chức năng bắt buộc đáp ứng: {rd.before.coverage} → {rd.after.coverage}</div>
        </>) : <div className="muted small">Không có dữ liệu.</div>}
        {(k.gaps_added || []).length > 0 && <div className="muted small">Khoảng trống mới: {k.gaps_added.length}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Detail drawer
// ---------------------------------------------------------------------------------------------

function SkillDrawer({ id, siteId, rev, run, onClose, onOpenSettings, onImport }) {
  const [d, setD] = useState(null);
  const [dtab, setDtab] = useState('overview');
  const [version, setVersion] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { unwrap(api.skillEco.detail(id, siteId || null, version)).then(setD).catch((e) => setMsg(e.message)); }, [id, siteId, rev, version]);
  return (
    <div className="se-overlay" onClick={onClose}>
      <aside className="se-drawer" onClick={(e) => e.stopPropagation()} data-se="drawer" data-skill={id}>
        <div className="row between se-drawer-head"><span className="muted small">Chi tiết kỹ năng</span><button onClick={onClose}>Đóng</button></div>
        {msg && <div className="banner danger">{msg}</div>}
        {d && (
          <div className="tabs" data-se="drawer-tabs">
            <button className={dtab === 'overview' ? 'on' : ''} onClick={() => setDtab('overview')} data-drawer-tab="overview">Tổng quan</button>
            <button className={dtab === 'exec' ? 'on' : ''} onClick={() => setDtab('exec')} data-drawer-tab="exec">Thực thi &amp; chạy thử</button>
          </div>
        )}
        {d && dtab === 'exec' && <ExecutionPanel skillId={d.id} siteId={siteId} onImport={onImport} />}
        {!d ? <div className="skeleton">Đang tải…</div> : dtab === 'overview' && (
          <SkillDetailBody
            detail={d}
            onOpenSettings={onOpenSettings}
            onPickVersion={setVersion}
            onActivate={(v) => run(() => api.skillEco.activate(d.id, v), `Đã kích hoạt ${d.name} v${v}.`)}
            onRollback={(v) => run(() => api.skillEco.rollback(d.id, v), `Đã chuyển ${d.name} về v${v}.`)}
            onDeactivate={() => run(() => api.skillEco.deactivate(d.id), `Đã tạm ngưng ${d.name}.`)}
          />
        )}
      </aside>
    </div>
  );
}

export function SkillDetailBody({ detail: d, onOpenSettings, onPickVersion, onActivate, onRollback, onDeactivate }) {
  const [focus, setFocus] = useState(null);
  const rd = d.readiness;
  const reqs = d.requirements.filter((r) => !r.mechanism);
  const available = reqs.filter((r) => r.state === 'available' || r.effective === 'alternative');
  const missingReq = reqs.filter((r) => r.level === 'required' && !(r.state === 'available' || r.effective === 'alternative'));
  const optional = reqs.filter((r) => r.level !== 'required' && !(r.state === 'available' || r.effective === 'alternative'));
  const mechanisms = d.requirements.filter((r) => r.mechanism);
  const tools = [...new Map(available.filter((r) => r.selected_tool).map((r) => [r.selected_tool.id, r.selected_tool])).values()];
  const focused = focus ? d.requirements.find((r) => r.id === focus) : null;
  const sectionTitle = new Map(d.knowledge.sections.map((s) => [s.id, s.title]));
  return (
    <div className="stack" data-detail={d.id}>
      <div>
        <h2>{d.name}</h2>
        <div className="muted small">v{d.version} · {lbl(LIFECYCLE, d.lifecycle)} · {d.source.repository || 'Thư mục trên máy'}{d.source.path ? `/${d.source.path}` : ''} · commit {shortSha(d.source.commit_sha)} · {d.source.license || 'chưa rõ license'}</div>
        <div className="small" style={{ marginTop: 6 }}>{d.description}</div>
      </div>
      <div className="se-dims" data-se="dimensions">
        <Dim label="Kiến thức" value={lbl(KNOWLEDGE, rd.dimensions.knowledge.status)} hint={`${rd.dimensions.knowledge.sections} mục`} tone={rd.dimensions.knowledge.status === 'empty' ? 'err' : 'ok'} />
        <Dim label="Phân tích" value={lbl(ANALYSIS, rd.dimensions.execution.analysis)} tone={rd.dimensions.execution.analysis === 'ready' ? 'ok' : rd.dimensions.execution.analysis === 'blocked' ? 'err' : 'warn'} hint={coverageText(rd.dimensions.capabilities.coverage) || 'Không khai báo chức năng bắt buộc'} />
        <Dim label="Ghi dữ liệu" value={lbl(WRITE, rd.dimensions.execution.write)} tone={rd.dimensions.execution.write === 'ready' ? 'ok' : rd.dimensions.execution.write === 'not_applicable' ? 'muted' : 'warn'} />
        <Dim label="Bảo mật" value={lbl(SECURITY, rd.dimensions.security.status)} tone={rd.dimensions.security.status === 'approved' ? 'ok' : rd.dimensions.security.status === 'awaiting_review' ? 'info' : 'err'} />
        <Dim label="Dữ liệu" value={lbl(DATA, rd.dimensions.data.status)} tone={rd.dimensions.data.status === 'ready' ? 'ok' : rd.dimensions.data.status === 'not_applicable' ? 'muted' : 'warn'} />
      </div>
      <div className="row">{rd.labels.map((l) => <Badge key={l} tone="muted">{lbl(LABEL, l)}</Badge>)}</div>
      {d.lifecycle === 'awaiting_review' && (
        <div className="banner info row between">
          <span>Phiên bản này chưa được kích hoạt. Xem kiến thức và yêu cầu công cụ trước khi duyệt.</span>
          {onActivate && <button className="primary" onClick={() => onActivate(d.version)} data-act="activate">Kích hoạt v{d.version}</button>}
        </div>
      )}

      <div className="se-reqs" data-se="requirements">
        <ReqGroup title="Đang đáp ứng" tone="ok" items={available} onPick={setFocus} focus={focus} empty="Chưa có công cụ nào đáp ứng." />
        <ReqGroup title="Thiếu chức năng bắt buộc" tone="err" items={missingReq} onPick={setFocus} focus={focus} empty="Không thiếu chức năng bắt buộc." />
        <ReqGroup title="Bổ sung tùy chọn" tone="info" items={optional} onPick={setFocus} focus={focus} empty="Không có." />
      </div>
      {tools.length > 0 && <div className="small"><b>Công cụ đang dùng:</b> {tools.map((t) => t.name).join(' · ')}</div>}

      {focused && <CapabilityExplainer req={focused} sectionTitle={sectionTitle} onOpenSettings={onOpenSettings} onClose={() => setFocus(null)} />}

      {mechanisms.length > 0 && (
        <details className="se-sec">
          <summary>Cơ chế thực thi gốc không dùng trong SEO-OPS ({mechanisms.length})</summary>
          <div className="se-sec-body small">
            <div className="muted">Script, runtime hoặc thông tin xác thực mà kỹ năng gốc dùng để chạy. SEO-OPS không chạy chúng; chức năng tương ứng (nếu có) nằm trong danh sách yêu cầu ở trên.</div>
            <ul className="compact-list">{mechanisms.map((m) => <li key={m.id}>{m.original.map((o) => o.name).join(', ') || m.name}</li>)}</ul>
          </div>
        </details>
      )}

      {d.execution && d.execution.length > 0 && (
        <details className="se-sec">
          <summary>Các bước thực thi ({d.execution.filter((s) => s.ready).length}/{d.execution.length} đủ điều kiện)</summary>
          <div className="se-sec-body"><ol className="compact-list small">{d.execution.map((s) => <li key={s.id}>{s.title || s.id} {s.ready ? <Badge tone="ok">Đủ công cụ</Badge> : <Badge tone="warn">Chưa đủ</Badge>}</li>)}</ol>
            <div className="muted small">Đủ công cụ không có nghĩa là tự chạy: mọi thao tác vẫn theo quyền và xác nhận của SEO-OPS.</div></div>
        </details>
      )}

      <div className="card" data-se="knowledge-summary">
        <h4>Kiến thức ({d.knowledge.summary.content_sections} mục)</h4>
        <div className="row small">{Object.entries(d.knowledge.summary.by_type || {}).map(([t, n]) => <span key={t} className="se-chip">{lbl(SECTION_TYPE, t)}: {n}</span>)}</div>
        {d.knowledge.gaps.length > 0 && <div className="muted small" style={{ marginTop: 6 }}>{d.knowledge.gaps.length} khoảng trống (xem tab Kho kiến thức).</div>}
      </div>

      <div className="card" data-se="history">
        <h4>Phiên bản</h4>
        <table className="se-table small">
          <thead><tr><th>Phiên bản</th><th>Trạng thái</th><th>Commit</th><th>Chuyển đổi</th><th /></tr></thead>
          <tbody>{((d.history && d.history.versions) || []).map((h) => {
            const v = String(h.version);
            const isActive = String(d.active_version) === v;
            return (
              <tr key={v}>
                <td>v{v}</td>
                <td>{isActive ? 'Đang dùng' : h.status === 'candidate' ? 'Chờ duyệt' : h.status === 'rejected' ? 'Đã từ chối' : 'Bản cũ'}</td>
                <td>{shortSha(h.source_commit)}</td>
                <td>{fmtDate(h.ported_at)}</td>
                <td className="row">
                  {onPickVersion && <button className="link" onClick={() => onPickVersion(v)}>Xem</button>}
                  {!isActive && h.status === 'previous' && onRollback && <button className="link" onClick={() => onRollback(v)}>Dùng bản này</button>}
                  {h.status === 'candidate' && onActivate && <button className="link" onClick={() => onActivate(v)}>Kích hoạt</button>}
                  {isActive && onDeactivate && <button className="link" onClick={onDeactivate}>Tạm ngưng</button>}
                </td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </div>
  );
}

function Dim({ label, value, hint, tone: t }) {
  return <div className={`se-dim se-${t}`}><div className="muted small">{label}</div><b>{value}</b>{hint && <div className="muted small">{hint}</div>}</div>;
}

function ReqGroup({ title, tone: t, items, onPick, focus, empty }) {
  return (
    <div className="se-reqgroup">
      <div className={`se-reqgroup-title se-${t}`}>{title} <span className="muted">({items.length})</span></div>
      {!items.length ? <div className="muted small">{empty}</div> : items.map((r) => (
        <button key={r.id} className={`se-req ${focus === r.id ? 'on' : ''}`} onClick={() => onPick(focus === r.id ? null : r.id)} data-req={r.id} data-state={r.state}>
          <span>{r.name}</span>
          <span className="row">
            {r.access === 'write' && <Badge>ghi</Badge>}
            <Badge tone={r.effective === 'alternative' ? 'ok' : tone(r.state)}>{r.effective === 'alternative' ? 'Có phương án thay thế' : lbl(REQ_STATE, r.state)}</Badge>
          </span>
        </button>
      ))}
    </div>
  );
}

export function CapabilityExplainer({ req: r, sectionTitle = new Map(), onOpenSettings, onClose }) {
  const implemented = r.matching.filter((m) => m.implementation === 'implemented');
  const suggested = r.matching.filter((m) => m.implementation !== 'implemented');
  const usedBy = (r.knowledge_refs || []).map((id) => sectionTitle.get(id)).filter(Boolean);
  const box = useRef(null);
  useEffect(() => { if (box.current && box.current.scrollIntoView) box.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [r.id]);
  return (
    <div className="card se-explain" data-se="explain" data-req={r.id} ref={box}>
      <div className="row between"><h3 style={{ margin: 0 }}>{r.name}</h3>{onClose && <button className="link" onClick={onClose}>Đóng</button>}</div>
      <div className="row"><Badge tone={r.level === 'required' ? 'err' : 'info'}>{lbl(LEVEL, r.level)}</Badge><Badge tone={tone(r.state)}>{lbl(REQ_STATE, r.state)}</Badge>{r.access === 'write' && <Badge>Cần quyền ghi</Badge>}{r.status === 'unverified' && <Badge tone="warn">Chức năng đề xuất, chưa xác minh</Badge>}</div>
      <dl className="se-dl">
        <dt>Vì sao kỹ năng cần</dt>
        <dd>{r.purpose || r.description || 'Kỹ năng gốc dùng chức năng này trong quy trình phân tích.'}{usedBy.length > 0 && <div className="muted small">Dùng ở: {usedBy.slice(0, 5).join(' · ')}</div>}</dd>
        <dt>Khi có chức năng này</dt>
        <dd>{r.enables || (r.description ? `Agent có thể dùng dữ liệu thật: ${r.description}` : 'Agent dùng được bằng chứng thật thay vì chỉ nêu cần kiểm tra gì.')}</dd>
        <dt>Hiện tại</dt>
        <dd>{r.state === 'available' ? `Đáp ứng qua ${r.selected_tool ? r.selected_tool.name : 'công cụ đã kết nối'}.` : r.when_missing || 'Agent chỉ nêu phương pháp và bằng chứng cần có; không tự tạo số liệu hay khẳng định đã kiểm tra.'}{r.remediation && <div className="muted small">Gợi ý: {lbl(REMEDIATION, r.remediation)}</div>}{r.limitations && r.limitations.length > 0 && <ul className="compact-list small">{r.limitations.slice(0, 4).map((l, i) => <li key={i}>{l}</li>)}</ul>}</dd>
        <dt>Công cụ trong SEO-OPS</dt>
        <dd>{implemented.length ? implemented.map((m) => <div key={m.id}>{m.name} — {lbl(REQ_STATE, m.state)}</div>) : <span className="muted">Chưa có.</span>}
          {implemented.some((m) => m.state === 'disconnected' || m.state === 'unauthorized') && onOpenSettings && <div><button onClick={onOpenSettings}>Cấu hình kết nối</button></div>}</dd>
        <dt>Sản phẩm tương thích (đề xuất)</dt>
        <dd>{suggested.length ? suggested.map((m) => <div key={m.id}>{m.name} <span className="muted small">· {lbl(COST, m.cost)}{m.implementation === 'planned' ? ' · dự kiến tích hợp' : ' · chưa tích hợp'}</span></div>) : <span className="muted">Không có.</span>}</dd>
        {r.alternatives && r.alternatives.length > 0 && <><dt>Phương án thay thế</dt><dd>{r.alternatives.map((a) => a.name).join(' · ')}</dd></>}
        {r.original && r.original.length > 0 && <><dt>Tên gốc trong kỹ năng</dt><dd className="small">{r.original.map((o) => o.name).join(', ')}</dd></>}
      </dl>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Import wizard
// ---------------------------------------------------------------------------------------------

function useJob(jobId) {
  const [job, setJob] = useState(null);
  useEffect(() => {
    if (!jobId) { setJob(null); return undefined; }
    unwrap(api.skillEco.job(jobId)).then(setJob).catch(() => {});
    return api.onEvent((ev) => { if (ev.type === 'skillEco.job' && ev.job.id === jobId) setJob(ev.job); });
  }, [jobId]);
  return job;
}

function ImportWizard({ initialSource, siteId, recommended, onClose }) {
  const [source, setSource] = useState(initialSource || '');
  const [discoverId, setDiscoverId] = useState(null);
  const [portId, setPortId] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [preview, setPreview] = useState(null);
  const [chosen, setChosen] = useState(new Set());
  const [msg, setMsg] = useState(null);
  const [q, setQ] = useState('');
  const discover = useJob(discoverId);
  const port = useJob(portId);
  const autoStarted = useRef(false);
  const start = useCallback(async (src) => {
    setMsg(null); setPreview(null); setPortId(null);
    try { const j = await unwrap(api.skillEco.discover(src)); setDiscoverId(j.id); } catch (e) { setMsg(e.message); }
  }, []);
  useEffect(() => { if (initialSource && !autoStarted.current) { autoStarted.current = true; start(initialSource); } }, [initialSource, start]);
  const result = discover && discover.status === 'completed' ? discover.result : null;
  useEffect(() => {
    if (!result) return;
    const rec = (recommended || []).find((r) => r.repository === result.repository);
    const pick = new Set(result.skills.filter((s) => s.install_state !== 'installed' && (!rec || rec.suggested_skills.includes(s.id))).map((s) => s.id));
    setSelected(pick);
  }, [result, recommended]);
  useEffect(() => {
    if (port && port.result && port.result.preview_id && !preview) unwrap(api.skillEco.preview(port.result.preview_id, siteId || null)).then((p) => { setPreview(p); setChosen(new Set(p.items.filter((i) => i.status === 'ported').map((i) => i.skill_id))); }).catch((e) => setMsg(e.message));
  }, [port, preview, siteId]);
  const chosenSkills = result ? result.skills.filter((s) => selected.has(s.id)) : [];
  const tokens = chosenSkills.reduce((n, s) => n + s.estimated_tokens, 0);
  const startPort = async () => {
    if (!window.confirm(`Chuyển đổi ${chosenSkills.length} kỹ năng bằng Agent Provider Google Antigravity (dùng quota tài khoản Google đã đăng nhập trong agy, không dùng API trả phí). Ước tính ~${tokens.toLocaleString('vi-VN')} token đầu vào. Tiếp tục?`)) return;
    setMsg(null);
    try { const j = await unwrap(api.skillEco.port(result.snapshot_id, chosenSkills.map((s) => s.id))); setPortId(j.id); } catch (e) { setMsg(e.message); }
  };
  const activate = async () => {
    setMsg(null);
    try {
      const r = await unwrap(api.skillEco.activatePreview(preview.id, [...chosen]));
      setMsg(`Đã kích hoạt ${r.activated.length} kỹ năng.${r.blocked.length ? ` ${r.blocked.length} kỹ năng chưa kích hoạt được (${r.blocked.map((b) => b.skill_id).join(', ')}).` : ''}`);
      setPreview(await unwrap(api.skillEco.preview(preview.id, siteId || null)));
    } catch (e) { setMsg(e.message); }
  };
  const step = preview ? 'review' : portId ? 'porting' : result ? 'select' : discoverId ? 'discovering' : 'source';
  return (
    <div className="se-overlay">
      <div className="se-modal se-wizard" data-se="import" data-step={step}>
        <div className="row between">
          <h3 style={{ margin: 0 }}>Thêm kỹ năng</h3>
          <button onClick={onClose}>{step === 'porting' ? 'Chạy nền & đóng' : 'Đóng'}</button>
        </div>
        <ol className="se-steps">{[['source', 'Nguồn'], ['select', 'Chọn kỹ năng'], ['porting', 'Chuyển đổi'], ['review', 'Duyệt & kích hoạt']].map(([k, l], i) => <li key={k} className={step === k || (k === 'select' && step === 'discovering') ? 'on' : ''}>{i + 1}. {l}</li>)}</ol>
        {msg && <div className="banner warn small">{msg}</div>}

        {(step === 'source' || step === 'discovering') && (
          <div className="stack">
            <div className="row se-source">
              <input placeholder={"https://github.com/owner/repo, …/tree/main/skills/abc, hoặc D:\\đường-dẫn\\SKILL.md"} value={source} onChange={(e) => setSource(e.target.value)} data-se="source" />
              <button className="primary" disabled={!source.trim() || step === 'discovering'} onClick={() => start(source.trim())}>Tìm kỹ năng</button>
            </div>
            {(recommended || []).map((r) => <RecommendedCard key={r.id} source={r} onImport={() => { setSource(r.url); start(r.url); }} />)}
            {discover && discover.status === 'running' && <div className="row"><span className="se-spin" /> {discover.progress.current || 'Đang xử lý'}…</div>}
            {discover && discover.status === 'failed' && <div className="banner danger small">{discover.error}</div>}
            <div className="muted small">Desktop chỉ tải snapshot nội dung (không chạy script, không cài phụ thuộc). Tìm kỹ năng không dùng AI.</div>
          </div>
        )}

        {step === 'select' && (
          <div className="stack">
            <div className="muted small">{result.repository || 'Thư mục trên máy'} · commit {shortSha(result.commit)} · license {result.license || 'chưa rõ'} · {result.skills.length} kỹ năng</div>
            <div className="row between">
              <input className="se-search" placeholder="Lọc…" value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="row small">
                <button className="link" onClick={() => setSelected(new Set(result.skills.filter((s) => s.install_state !== 'installed').map((s) => s.id)))}>Chọn tất cả</button>
                <button className="link" onClick={() => setSelected(new Set())}>Bỏ chọn</button>
              </div>
            </div>
            <div className="se-picklist">
              {result.skills.filter((s) => matchesText(`${s.name} ${s.description}`, q)).map((s) => (
                <label key={s.id} className={`se-pick ${selected.has(s.id) ? 'on' : ''}`} data-pick={s.id}>
                  <input type="checkbox" checked={selected.has(s.id)} disabled={s.install_state === 'installed'} onChange={(e) => { const n = new Set(selected); if (e.target.checked) n.add(s.id); else n.delete(s.id); setSelected(n); }} />
                  <div>
                    <div className="row"><b>{s.name}</b><Badge tone={s.install_state === 'new' ? 'info' : s.install_state === 'update_available' ? 'warn' : 'muted'}>{lbl(INSTALL_STATE, s.install_state)}</Badge></div>
                    <div className="small se-desc">{s.description}</div>
                    <div className="muted small">~{s.estimated_tokens.toLocaleString('vi-VN')} token · {s.required} yêu cầu bắt buộc phát hiện được{s.installed_version ? ` · đang có v${s.installed_version}` : ''}</div>
                  </div>
                </label>
              ))}
            </div>
            <div className="row between se-wizard-foot">
              <span className="small">Đã chọn <b>{chosenSkills.length}</b> kỹ năng · ước tính ~{tokens.toLocaleString('vi-VN')} token đầu vào (chưa gồm phần trả lời)</span>
              <button className="primary" disabled={!chosenSkills.length} onClick={startPort} data-act="start-port">Chuyển đổi {chosenSkills.length} kỹ năng</button>
            </div>
          </div>
        )}

        {step === 'porting' && port && (
          <div className="stack">
            <div className="row"><span className={['queued', 'running'].includes(port.status) ? 'se-spin' : ''} /> <b>{port.status_text}</b> · {port.progress.done}/{port.progress.total}</div>
            <div className="se-progress"><div style={{ width: `${port.progress.total ? Math.round((port.progress.done / port.progress.total) * 100) : 0}%` }} /></div>
            <ul className="compact-list small">{port.items.map((i) => <li key={i.skill_id}>{i.skill_id}: {lbl(ITEM_STATUS, i.status)}{i.attempt ? ` (lần ${i.attempt})` : ''}{i.error ? ` — ${i.error}` : ''}</li>)}</ul>
            {port.error && <div className="banner danger small">{port.error}</div>}
            <div className="row">
              {['queued', 'running'].includes(port.status) && <button onClick={() => api.skillEco.cancel(port.id)}>Hủy</button>}
              {['failed', 'cancelled', 'partial'].includes(port.status) && <button onClick={async () => { try { await unwrap(api.skillEco.resume(port.id)); } catch (e) { setMsg(e.message); } }}>Tiếp tục phần còn lại</button>}
            </div>
            <div className="muted small">Bạn có thể đóng cửa sổ này và tiếp tục làm việc khác; tiến trình chạy nền và hiện ở đầu trang Skills &amp; Knowledge.</div>
          </div>
        )}

        {step === 'review' && (
          <div className="stack">
            <div className="muted small">Kết quả chuyển đổi chưa được kích hoạt. Chọn kỹ năng đã xem xét để kích hoạt.</div>
            {preview.items.map((i) => (
              <label key={i.skill_id} className={`se-pick ${chosen.has(i.skill_id) ? 'on' : ''}`}>
                <input type="checkbox" disabled={i.status !== 'ported' || (preview.activated || []).includes(i.skill_id)} checked={chosen.has(i.skill_id)} onChange={(e) => { const n = new Set(chosen); if (e.target.checked) n.add(i.skill_id); else n.delete(i.skill_id); setChosen(n); }} />
                <div>
                  <div className="row"><b>{i.name || i.skill_id}</b>{i.status === 'ported' ? <Badge tone="info">{lbl(PRIMARY, i.readiness.primary_label)}</Badge> : <Badge tone="err">{lbl(ITEM_STATUS, i.status)}</Badge>}{(preview.activated || []).includes(i.skill_id) && <Badge tone="ok">Đã kích hoạt</Badge>}</div>
                  {i.status === 'ported' ? (
                    <div className="small">Kiến thức: {i.knowledge.content_sections} mục · Phân tích: {lbl(ANALYSIS, i.readiness.dimensions.execution.analysis)} · {i.requirements} yêu cầu chức năng{i.validation ? ` · kiểm tra an toàn: ${i.validation.valid ? 'đạt' : 'không đạt'} (${i.validation.warnings} cảnh báo)` : ''}{i.missing_required.length ? <div className="muted">Thiếu bắt buộc: {i.missing_required.join(' · ')}</div> : null}</div>
                  ) : <div className="se-err small">{i.error}</div>}
                </div>
              </label>
            ))}
            <div className="row between se-wizard-foot">
              <button onClick={async () => { await unwrap(api.skillEco.rejectPreview(preview.id, [...chosen])).catch(() => {}); onClose(); }}>Từ chối mục đã chọn</button>
              <button className="primary" disabled={!chosen.size} onClick={activate} data-act="activate-preview">Kích hoạt {chosen.size} kỹ năng</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
