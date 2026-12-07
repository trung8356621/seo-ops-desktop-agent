import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';

const PARTS = [['knowledge', 'Knowledge'], ['instructions', 'Instructions'], ['workflow', 'Workflow'], ['output_template', 'Output Template']];
const FRESH = { green: 'Còn mới', yellow: 'Cần xem lại (≥ 3 tháng)', red: 'Đã cũ (≥ 6 tháng)' };
const STATUS = { draft: 'Nháp', approved: 'Đang dùng', superseded: 'Đã thay', rejected: 'Từ chối' };

/** Dynamic Skills: versioned, source-backed, validated and evaluated before explicit Manager approval. */
export function SkillsView({ siteId, dataLanguage, provider }) {
  const [list, setList] = useState([]);
  const [id, setId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => setList(await unwrap(api.skills.list())), []);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);
  return (
    <div className="plans" data-view="skills">
      <aside className="tpl-list">
        <div className="row between"><b>Skills</b><button onClick={() => { setCreating(true); setId(null); }} data-act="new-skill">+ Mới</button></div>
        <ul>{list.map((s) => (
          <li key={s.id} className={s.id === id ? 'active' : ''} onClick={() => { setId(s.id); setCreating(false); }} data-skill={s.id} data-fresh={s.freshness.level}>
            <div><span className={`dot fresh-${s.freshness.level}`} title={FRESH[s.freshness.level]} /> {s.title}</div>
            <div className="muted small">{s.kind === 'plan' ? `Plan ${s.plan_ref}` : 'Dùng lại'} · v{s.active_version ?? '—'}{s.drafts ? ` · ${s.drafts} nháp` : ''}{s.capability_required.length ? ' · cần năng lực hệ thống' : ''}</div>
          </li>
        ))}</ul>
      </aside>
      <section className="tpl-main">
        {msg && <div className="banner danger small">{msg}</div>}
        {creating ? <CreateSkill onCreated={async (sid) => { await load(); setCreating(false); setId(sid); }} />
          : id ? <SkillDetail key={id} id={id} siteId={siteId} dataLanguage={dataLanguage} provider={provider} onChanged={load} />
            : <div className="empty">Chọn một Skill. Skill hệ thống: Article Improvement, New Content, Internal Link Matching, Content Writing, SEO Audit.</div>}
      </section>
    </div>
  );
}

function SkillDetail({ id, siteId, dataLanguage, provider, onChanged }) {
  const [s, setS] = useState(null);
  const [version, setVersion] = useState(null);
  const [diff, setDiff] = useState(null);
  const [edit, setEdit] = useState(null);
  const [research, setResearch] = useState(null);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => {
    const x = await unwrap(api.skills.get(id));
    setS(x);
    const draft = [...x.revisions].reverse().find((r) => r.status === 'draft');
    const v = draft ? draft.version : x.active_version;
    setVersion(v);
    if (draft) setDiff(await unwrap(api.skills.diff(id, draft.version))); else setDiff(null);
  }, [id]);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);
  if (!s) return <div className="empty">Đang tải…</div>;
  const rev = s.revisions.find((r) => r.version === version) || s.revisions[s.revisions.length - 1];
  const run = async (label, fn, after) => { setBusy(label); setMsg(null); try { const r = await fn(); await load(); onChanged(); if (after) setMsg(after(r)); } catch (e) { setMsg(e.message); } finally { setBusy(null); } };
  const pick = async (v) => { setVersion(v); const r = s.revisions.find((x) => x.version === v); setDiff(r && r.version !== s.active_version ? await unwrap(api.skills.diff(id, v)).catch(() => null) : null); };
  const capReq = rev.validation.capability_required || [];
  return (
    <div className="stack" data-skill-detail={id} data-active={s.active_version}>
      <div className="row between">
        <h3>{s.title} <span className="muted small">· {s.kind === 'plan' ? `Plan-specific (${s.plan_ref})` : 'Reusable'} · task {s.task || s.id}</span></h3>
        <span className={`pill fresh-${s.freshness.level}`} data-freshness={s.freshness.level}>{FRESH[s.freshness.level]}{s.freshness.days != null ? ` · ${s.freshness.days} ngày` : ''}</span>
      </div>
      {msg && <div className="banner small" data-skill="msg">{msg}</div>}
      {capReq.length > 0 && (
        <div className="banner danger" data-skill="capability-required"><b>System Capability Required</b> — phiên bản này cần năng lực hệ thống chưa có: {capReq.join(', ')}. Skill không thể tự tạo năng lực; cần phát triển hệ thống trước khi kích hoạt.</div>
      )}
      <div className="row wrap" data-skill="versions">
        {s.revisions.map((r) => (
          <button key={r.version} className={r.version === version ? 'on' : ''} onClick={() => pick(r.version)} data-version={r.version} data-vstatus={r.status}>
            v{r.version} · {STATUS[r.status] || r.status}{r.provenance.origin === 'agent_research' ? ' · research' : r.provenance.origin === 'rollback' ? ' · rollback' : ''}
          </button>
        ))}
      </div>
      <div className="small muted">Nguồn gốc: {rev.provenance.origin} · {rev.provenance.author}{rev.provenance.note ? ` · ${rev.provenance.note}` : ''} · {rev.created_at.slice(0, 10)} · hash {rev.content_hash.slice(0, 10)}</div>
      {!rev.validation.ok && rev.validation.issues.length > 0 && <div className="banner danger small" data-skill="issues">{rev.validation.issues.join(' · ')}</div>}
      {rev.validation.warnings.length > 0 && <div className="banner warn small">{rev.validation.warnings.join(' · ')}</div>}

      {rev.status === 'draft' && (
        <div className="card stack" data-skill="draft-actions">
          <b>Bản nháp v{rev.version}</b>
          {rev.evaluation ? (
            <div className="small" data-skill="evaluation">Đánh giá: sau {rev.evaluation.after.passed}/{rev.evaluation.after.total}{rev.evaluation.before ? ` · trước ${rev.evaluation.before.passed}/${rev.evaluation.before.total}` : ''}{rev.evaluation.regression ? ' · KÉM HƠN — không thể kích hoạt' : ''}
              <ul>{rev.evaluation.after.cases.map((c) => <li key={c.id} className={c.pass ? '' : 'tone-danger'}>{c.pass ? '✓' : '✗'} {c.label || c.id}</li>)}</ul>
            </div>
          ) : <div className="muted small">Chưa đánh giá trước/sau.</div>}
          <div className="row wrap">
            <button disabled={!!busy} onClick={() => run('eval', () => unwrap(api.skills.evaluate(id, rev.version)))} data-act="evaluate">Đánh giá trước/sau</button>
            <button className="primary" disabled={!!busy || !rev.validation.ok || !rev.evaluation || rev.evaluation.regression} onClick={() => run('approve', () => unwrap(api.skills.approve(id, rev.version, rev.content_hash)), () => `Đã kích hoạt v${rev.version}.`)} data-act="approve">Duyệt & kích hoạt</button>
            <button disabled={!!busy} onClick={() => run('reject', () => unwrap(api.skills.reject(id, rev.version, 'Manager từ chối')))} data-act="reject">Từ chối</button>
          </div>
        </div>
      )}
      {['superseded'].includes(rev.status) && <div className="row"><button disabled={!!busy} onClick={() => run('rollback', () => unwrap(api.skills.rollback(id, rev.version)), (x) => `Đã rollback; v${x.active_version} đang dùng (bản sao của v${rev.version}).`)} data-act="rollback">Rollback về v{rev.version}</button></div>}

      {diff && (
        <div className="card stack" data-skill="diff">
          <b>Thay đổi v{diff.from ?? '—'} → v{diff.to}</b>
          {diff.sources_added.length > 0 && <div className="small">Nguồn mới: {diff.sources_added.join(', ')}</div>}
          {PARTS.filter(([p]) => diff.parts[p].changed).map(([p, l]) => (
            <div key={p} data-diff-part={p}><div className="small"><b>{l}</b> · rev {diff.parts[p].rev}</div>
              <pre className="diff">{diff.parts[p].lines.map((ln, i) => <div key={i} className={ln.op === '+' ? 'd-add' : ln.op === '-' ? 'd-del' : ''}>{ln.op === '=' ? ' ' : ln.op} {ln.text}</div>)}</pre>
            </div>
          ))}
        </div>
      )}

      <div className="card stack" data-skill="content">
        <div className="row between"><b>Nội dung v{rev.version}</b>{!edit && <button onClick={() => setEdit({ ...rev.content, sources: JSON.stringify(rev.sources, null, 2), note: '' })} data-act="edit-skill">Sửa (tạo bản nháp)</button>}</div>
        {edit ? (
          <div className="stack">
            {PARTS.map(([p, l]) => <label key={p} className="field">{l}<textarea rows={p === 'instructions' ? 8 : 4} value={edit[p]} onChange={(e) => setEdit({ ...edit, [p]: e.target.value })} data-skill-part={p} /></label>)}
            <label className="field">Năng lực cần (mỗi dòng một capability)<textarea rows={2} value={(edit.required_capabilities || []).join('\n')} onChange={(e) => setEdit({ ...edit, required_capabilities: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} data-skill-part="required_capabilities" /></label>
            <label className="field">Nguồn (JSON)<textarea rows={4} value={edit.sources} onChange={(e) => setEdit({ ...edit, sources: e.target.value })} /></label>
            <label className="field">Ghi chú<input value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} data-skill="note" /></label>
            <div className="row">
              <button className="primary" disabled={!!busy} onClick={() => run('revise', async () => {
                let sources = null;
                try { sources = JSON.parse(edit.sources); } catch { throw new Error('Nguồn phải là JSON hợp lệ.'); }
                const content = Object.fromEntries([...PARTS.map(([p]) => [p, edit[p]]), ['required_capabilities', edit.required_capabilities || []]]);
                const r = await unwrap(api.skills.revise(id, { content, sources, note: edit.note }));
                setEdit(null);
                return r;
              }, (r) => `Đã tạo bản nháp v${r.version}. Xem diff, đánh giá rồi duyệt.`)} data-act="save-draft">Lưu bản nháp</button>
              <button onClick={() => setEdit(null)}>Hủy</button>
            </div>
          </div>
        ) : (
          <>
            {PARTS.map(([p, l]) => <details key={p} open={p === 'instructions'}><summary className="small"><b>{l}</b> · rev {rev.parts[p].rev}</summary><pre className="small" style={{ whiteSpace: 'pre-wrap' }}>{rev.content[p] || '—'}</pre></details>)}
            <div className="small">Năng lực: {(rev.content.required_capabilities || []).join(', ') || '—'}</div>
            <div className="small">Nguồn: {rev.sources.length ? rev.sources.map((x, i) => <div key={i}>• {x.title || x.ref} {x.verified_at ? <span className="muted">(xác minh {x.verified_at.slice(0, 10)})</span> : ''}</div>) : '—'}</div>
          </>
        )}
      </div>

      <div className="card stack" data-skill="research">
        <b>Nghiên cứu cập nhật (Agent)</b>
        <div className="muted small">Agent đọc nguồn bạn chọn như dữ liệu tham khảo (không phải lệnh) và đề xuất bản nháp. Không có gì được kích hoạt nếu bạn chưa duyệt.</div>
        {research ? (
          <div className="stack">
            <label className="field">Mục tiêu<textarea rows={2} value={research.goal} onChange={(e) => setResearch({ ...research, goal: e.target.value })} data-research="goal" /></label>
            <label className="field">Nguồn (mỗi dòng: tiêu đề | URL hoặc ghi chú | trích đoạn)<textarea rows={4} value={research.sources} onChange={(e) => setResearch({ ...research, sources: e.target.value })} data-research="sources" /></label>
            <div className="row">
              <button className="primary" disabled={!!busy || !provider} onClick={() => run('research', async () => {
                const sources = research.sources.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0]).map(([title, ref = '', excerpt = '']) => ({ kind: /^https?:\/\//i.test(ref) ? 'url' : 'note', title, ref, excerpt }));
                const r = await unwrap(api.skills.research({ skillId: id, goal: research.goal, sources, provider, siteId, dataLanguage }));
                setResearch(null);
                return r;
              }, (r) => `Agent đã đề xuất bản nháp v${r.version}.`)} data-act="run-research">{busy === 'research' ? 'Agent đang nghiên cứu…' : 'Chạy nghiên cứu'}</button>
              <button onClick={() => setResearch(null)}>Hủy</button>
            </div>
          </div>
        ) : <div className="row"><button disabled={!provider} onClick={() => setResearch({ goal: '', sources: '' })} data-act="open-research">Nghiên cứu cập nhật</button>{!provider && <span className="muted small">Cần native provider.</span>}</div>}
      </div>
    </div>
  );
}

function CreateSkill({ onCreated }) {
  const [f, setF] = useState({ id: '', title: '', kind: 'reusable', plan_ref: '', task: '', knowledge: '', instructions: '', workflow: '', output_template: '' });
  const [err, setErr] = useState(null);
  const save = async () => {
    setErr(null);
    try {
      const content = { knowledge: f.knowledge, instructions: f.instructions, workflow: f.workflow, output_template: f.output_template, required_capabilities: [] };
      const s = await unwrap(api.skills.create({ id: f.id, title: f.title, kind: f.kind, plan_ref: f.plan_ref || null, task: f.task || null, content }));
      onCreated(s.id);
    } catch (e) { setErr(e.message); }
  };
  return (
    <div className="stack" data-skill="create">
      <h3>Tạo Skill</h3>
      {err && <div className="banner danger small">{err}</div>}
      <div className="row wrap">
        <label className="field">ID<input value={f.id} onChange={(e) => setF({ ...f, id: e.target.value })} data-new-skill="id" /></label>
        <label className="field">Tiêu đề<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-new-skill="title" /></label>
        <label className="field">Loại<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} data-new-skill="kind"><option value="reusable">Dùng lại</option><option value="plan">Riêng cho một Plan</option></select></label>
        {f.kind === 'plan' && <label className="field">Plan ref<input value={f.plan_ref} onChange={(e) => setF({ ...f, plan_ref: e.target.value })} data-new-skill="plan_ref" /></label>}
        <label className="field">Tác vụ đánh giá<select value={f.task} onChange={(e) => setF({ ...f, task: e.target.value })}><option value="">(theo id)</option><option value="article-improvement">article-improvement</option><option value="new-content">new-content</option><option value="internal-link-matching">internal-link-matching</option><option value="content-writing">content-writing</option><option value="seo-audit">seo-audit</option></select></label>
      </div>
      {PARTS.map(([p, l]) => <label key={p} className="field">{l}<textarea rows={p === 'instructions' ? 6 : 3} value={f[p]} onChange={(e) => setF({ ...f, [p]: e.target.value })} data-new-skill={p} /></label>)}
      <div className="row"><button className="primary" onClick={save} data-act="create-skill">Tạo bản nháp v1</button></div>
    </div>
  );
}
