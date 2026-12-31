import React, { useEffect, useRef, useState } from 'react';
import { Badge } from './ui';
import { Back, Head, Notice, useKeepScroll, useView } from './industryUi';
import { Btn, ExportMenu, Link, TopicBody, TopicFields, plainText } from './StrategyParts';
import { emptyTopic, firstTopicsPayload, groupKeys, groupLabel, objectiveLabel } from './strategyModel.mjs';

/** The first topics of a website, and adding topics later: the Agent proposes, the user reads, edits and decides. */

const groupsOf = (d, catalog) => groupKeys(d, catalog).filter((k) => k !== 'none').map((key) => ({ key, label: groupLabel(key, catalog) }));

/** Where the work stands: four steps in one line. */
const Steps = ({ flow }) => <ol className="ik-steps st-steps" data-p2-flow="topics">{flow.steps.map((x) => <li key={x.id} className={x.state === 'done' ? 'done' : x.state === 'on' ? 'current' : x.state === 'failed' ? 'current failed' : 'todo'} data-p2-flow-step={x.id} data-state={x.state} aria-current={x.state === 'on' ? 'step' : undefined}><i>{x.state === 'done' ? '✓' : x.id + 1}</i><span>{x.label}</span></li>)}</ol>;

function Running({ flow, onStop }) {
  const at = flow.startedAt ? new Date(flow.startedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : null;
  return <div data-p2-action="topics-running"><Notice testId="topics-running" title="Agent đang đề xuất chủ đề" text={`${flow.phase}${at ? `, bắt đầu lúc ${at}` : ''}. Bạn có thể xem phần khác, kết quả được giữ lại ở đây.`}><Link onClick={onStop} data-p2-secondary="topics-stop">Dừng</Link></Notice></div>;
}

export function StrategyFirst({ ctx, row, catalog, viewId, x, fresh, reads, onApprove, onStop, onExport, onCopy, onDownload, backLabel, onBack }) {
  const { act, cond, flow, saved, si, issue } = x;
  const key = JSON.stringify(saved);
  const [v, set] = useView(viewId, { key: null, topics: [], dirty: false, sel: 0, edit: false, scroll: 0 });
  const host = useKeepScroll(viewId);
  const panel = useRef(null);
  // The saved draft fills the screen; edits that are not saved yet are kept and never replaced silently.
  useEffect(() => { if (fresh && !v.dirty && v.key !== key) set({ key, topics: saved, edit: false }); }, [fresh, key, v.dirty, v.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (panel.current) panel.current.scrollTop = 0; }, [v.sel, v.edit]);
  const busy = !!act.busy || flow.running;
  const topics = v.topics;
  const chosen = topics.filter((d) => d.selected !== false && String(d.name || '').trim());
  const d = topics[Math.min(v.sel, topics.length - 1)] || null;
  const at = d ? topics.indexOf(d) : -1;
  const change = (i, p) => set({ topics: topics.map((t, j) => (j === i ? { ...t, ...p } : t)), dirty: true });
  const append = (t) => set({ topics: [...topics, { ...t, selected: true }], dirty: true, sel: topics.length, edit: true });
  const warnings = (si.idea_warnings || []);
  const moved = v.dirty && v.key != null && v.key !== key;
  const payload = () => firstTopicsPayload(topics, si.draft);
  const save = async () => { if (await x.save(payload())) set({ dirty: false }); };
  const one = async () => { const r = await x.proposeOne(topics); const t = r && (r.directions || [])[0]; if (t) append(t); };
  const again = async (i) => { const r = await x.replaceOne(i, topics); const t = r && (r.directions || [])[0]; if (t) change(i, { ...t, selected: topics[i].selected !== false }); };
  const missing = cond.conds.filter((c) => c.ok !== true);
  const fix = missing.find((c) => c.id === 'research') ? ['Mở nghiên cứu thị trường', 'market-research'] : missing.find((c) => c.id === 'direction') ? ['Mở định hướng website', 'website-strategy'] : ['Mở kiến thức ngành', 'industry'];
  const bad = reads.find((r) => r.status === 'error');
  const lock = v.dirty ? 'Lưu phần đang sửa trước khi duyệt.' : !fresh || v.key !== key ? 'Đang đọc bản nháp vừa lưu.' : !chosen.length ? 'Chọn ít nhất một chủ đề.' : null;
  if (x.confirmed || row.active) return <div className="ik-sheet ik-detail" ref={host} data-st-screen="initial"><Back label={backLabel} onClick={onBack} /><div className="ik-empty" data-p2-action="initial-done"><b>{row.domain} đã có chiến lược được duyệt</b><span>Thêm chủ đề bằng phần Mở rộng chủ đề.</span></div></div>;
  return (
    <div className="ik-sheet ik-detail" ref={host} data-st-screen="initial">
      <Back label={backLabel} onClick={onBack} />
      <Head title="Chủ đề đầu tiên" testId="strategy-initial" meta={[row.domain, topics.length ? `${chosen.length}/${topics.length} chủ đề được chọn` : null]} text="Agent đọc định hướng, kiến thức ngành và dữ liệu website rồi đề xuất. Chủ đề chỉ được dùng sau khi bạn duyệt."
        actions={topics.length > 0 && <><ExportMenu make={() => onExport(topics)} onCopy={onCopy} onDownload={onDownload} />
          {v.dirty && <Btn ghost disabled={busy || moved} onClick={save} data-act="save-orientations">{act.busy === 'save' ? 'Đang lưu…' : 'Lưu bản nháp'}</Btn>}
          <Btn disabled={busy || !!lock} title={lock || undefined} onClick={() => onApprove(payload(), chosen.length)} data-p2-primary="initial-confirm">{act.busy === 'approve' ? 'Đang duyệt…' : `Duyệt ${chosen.length} chủ đề`}</Btn></>} />
      <Steps flow={flow} />
      {flow.running && <Running flow={flow} onStop={onStop} />}
      {act.error && !flow.running && <Notice tone="err" testId="first-act" title="Chưa thực hiện được" text={act.error} />}
      {act.notice && !v.dirty && <Notice tone="ok" testId="first-act" title={act.notice} />}
      {bad && <Notice tone="err" testId="first-stale" title="Chưa tải được bản nháp mới nhất" text="Nút duyệt mở lại sau khi tải được."><Btn ghost onClick={() => reads.forEach((r) => r.status === 'error' && r.reload())} data-p2-draft-reload="1">Tải lại</Btn></Notice>}
      {moved && <Notice tone="warn" testId="first-moved" title="Bản nháp trên SEO-OPS vừa thay đổi" text="Phần bạn đang sửa vẫn ở trên màn hình nhưng chưa lưu được để không ghi đè."><Btn ghost onClick={() => set({ key, topics: saved, dirty: false, edit: false })} act="first-reload">Dùng bản mới</Btn></Notice>}
      {!cond.canStart && !topics.length && <div data-p2-action="initial-blocked"><Notice tone="warn" testId="initial-blocked" title="Chưa đủ điều kiện để tạo chủ đề" text={`Còn thiếu: ${missing.map((c) => c.label.toLowerCase()).join(', ') || cond.blockedReason || 'điều kiện từ máy chủ'}.`}><Btn onClick={() => ctx.go(fix[1])} data-p2-primary="initial-fix">{fix[0]}</Btn></Notice></div>}
      <ul className="st-conds" data-p2-card="initial-conditions">{cond.conds.map((c) => <li key={c.id} data-p2-kv={`cond-${c.id}`} className={c.ok ? 'ok' : c.ok === false && !cond.canStart ? 'bad' : ''}>{c.ok ? '✓' : c.ok === false ? '✕' : '?'} {c.label}{c.ok == null ? ' (chưa đọc được)' : c.ok === false ? (cond.canStart ? ': chưa có, vẫn làm được' : ': chưa có') : ''}</li>)}</ul>
      {!topics.length ? !flow.running && cond.canStart && (
        <div className="ik-empty" data-p2-action="initial-ready"><b>{flow.failed ? 'Lượt đề xuất trước chưa xong' : 'Chưa có chủ đề nào'}</b><span>{flow.failed ? plainText(flow.error) : 'Agent đề xuất 5 chủ đề, mỗi chủ đề có mục tiêu, khách hàng, phạm vi và ý tưởng nội dung.'}</span>
          <div className="st-acts"><Btn disabled={busy || !!issue} onClick={x.proposeAll} data-p2-primary="initial-propose">{flow.failed ? 'Chạy lại' : 'Nhờ Agent đề xuất'}</Btn>{x.canRecover && <Btn ghost disabled={busy || !!issue} onClick={x.recover} act="first-recover">Lấy lại kết quả lượt trước</Btn>}<Link disabled={busy} onClick={() => append(emptyTopic())} act="first-add">Tự nhập chủ đề</Link></div>
          {issue && <span data-p2-blocked={issue.code}>{issue.text}</span>}</div>
      ) : (
        <>
          {warnings.length > 0 && !v.dirty && <Notice tone="warn" testId="first-ideas" title={`${warnings.length} chủ đề thiếu ý tưởng nội dung`} text={`${warnings.map((w) => w.direction).join(', ')}. Mở từng chủ đề để xem và bổ sung.`} />}
          <div className="ik-split rs-split">
            <div data-p2-rows="first-topics">
              <div className="ik-row ik-row-head st-first-row"><span>Dùng</span><span>Chủ đề</span><span>Mục tiêu</span></div>
              {topics.map((t, i) => (
                <div key={t.id || i} className={`ik-row st-first-row${i === at ? ' on' : ''}`} data-orientation={i}>
                  <input type="checkbox" checked={t.selected !== false} disabled={busy} aria-label={`Dùng chủ đề ${t.name}`} onChange={(e) => change(i, { selected: e.target.checked })} data-st-pick={i} />
                  <button type="button" onClick={() => set({ sel: i, edit: false })} aria-pressed={i === at} data-st-first={i}><span className="rs-text rs-name">{t.name || 'Chủ đề mới'}</span><span className="ik-quiet rs-sub">{groupsOf(t, catalog).map((g) => g.label).join(', ') || 'Chưa gắn nhóm kiến thức'}</span></button>
                  <span className="ik-quiet">{objectiveLabel(t.objective) || '–'}</span>
                </div>
              ))}
              <div className="st-acts st-list-acts"><Btn small ghost disabled={busy} onClick={() => append(emptyTopic())} act="first-add">Tự nhập chủ đề</Btn><Btn small ghost disabled={busy || !!issue || !cond.canStart} onClick={one} act="first-one">{act.busy === 'one' ? 'Agent đang đề xuất…' : 'Agent đề xuất thêm 1'}</Btn><Link disabled={busy || !!issue || v.dirty || !cond.canStart} title={v.dirty ? 'Lưu phần đang sửa trước' : undefined} onClick={x.proposeAll} act="first-again">Đề xuất lại cả bộ</Link></div>
              {issue && <p className="ik-quiet" data-p2-blocked={issue.code}>{issue.text}</p>}
            </div>
            {d && (
              <aside className="ik-panel" ref={panel} data-st-panel={at}>
                <div className="rs-panel-top"><span>{d.selected === false ? 'Không dùng' : 'Sẽ dùng sau khi duyệt'}</span></div>
                <h3 className="rs-heading">{d.name || 'Chủ đề mới'}</h3>
                <div className="st-acts"><Btn small ghost disabled={busy} onClick={() => set({ edit: !v.edit })} data-act={`edit-orientation-${at}`}>{v.edit ? 'Xong' : 'Sửa'}</Btn><Btn small ghost disabled={busy || !!issue || !cond.canStart} onClick={() => again(at)} act="first-replace">{act.busy === `replace-${at}` ? 'Agent đang viết lại…' : 'Agent đề xuất lại'}</Btn>{!d.id && !d.goal && !saved.some((s) => s.name === d.name) && <Link disabled={busy} onClick={() => set({ topics: topics.filter((_, j) => j !== at), dirty: true, sel: 0, edit: false })} act="first-drop">Bỏ</Link>}</div>
                {v.edit ? <TopicFields d={d} onChange={(p) => change(at, p)} first /> : <TopicBody d={d} groups={groupsOf(d, catalog)} warnings={warnings.filter((w) => w.direction === d.name)} onGap={(uid) => ctx.go('market-research', 'list', { uid })} />}
              </aside>
            )}
          </div>
        </>
      )}
      {si.draft && si.draft.legacy_run_ref && <p className="ik-quiet">Kết quả khảo sát từ khóa theo cách làm cũ vẫn được lưu để đối chiếu, không dùng cho chiến lược này.</p>}
    </div>
  );
}

// ───────────── Mở rộng chủ đề ─────────────

function Goal({ g, issue }) {
  const [text, setText] = useState('');
  const shown = g.running ? g.goal : text;
  return (
    <section className="ik-part" data-st-goal={g.running ? 'running' : g.proposals ? 'done' : 'idle'}><h3>Đề xuất theo mục tiêu của bạn</h3>
      <div className="st-fields"><label>Bạn muốn phát triển mảng nào? (có thể để trống)<textarea className="p2-textarea" rows={2} value={shown} disabled={g.running} onChange={(e) => setText(e.target.value)} data-st-field="goal-ask" /></label></div>
      <div className="st-acts">{g.running ? <><span>Agent đang tìm chủ đề. Bạn có thể xem phần khác.</span><Link onClick={g.stop} act="goal-stop">Dừng</Link></> : <Btn small ghost disabled={!!issue || !!g.busy} onClick={() => g.start(text)} act="goal-start">Tìm chủ đề theo mục tiêu</Btn>}</div>
      {g.error && <p className="st-warn" role="alert">{g.error}</p>}
      {g.proposals && !g.proposals.length && <p className="ik-quiet">Agent không thấy chủ đề nào đủ căn cứ để thêm.</p>}
      {g.proposals && g.proposals.length > 0 && <ul className="st-changes">{g.proposals.map((p, i) => (
        <li key={i} className="ik-change" data-st-goal-topic={i}><div className="rs-main"><b>{p.name}</b>{p.duplicate_of && <> <Badge tone="warn">Gần giống “{p.duplicate_of.name}”</Badge></>}<TopicBody d={p} /></div>
          <div className="st-goal-acts">{g.handled[i] ? <Badge tone={g.handled[i].startsWith('Đã thêm') ? 'ok' : ''}>{g.handled[i]}</Badge> : <><Btn small disabled={!!g.busy} onClick={() => g.add(i, p)} act={`goal-add-${i}`}>{g.busy === `add-${i}` ? 'Đang thêm…' : 'Thêm'}</Btn><Link onClick={() => g.skip(i)} act={`goal-skip-${i}`}>Bỏ qua</Link></>}</div></li>
      ))}</ul>}
    </section>
  );
}

export function StrategyExpand({ ctx, row, catalog, viewId, x, goal, onStop, onAddManual, backLabel, onBack }) {
  const { act, issue, gate, pa, fresh, out, setOut, chosen, flow, none, propose, add, dismiss } = x;
  const [v, set] = useView(viewId, { sel: null, scroll: 0 });
  const host = useKeepScroll(viewId);
  const d = fresh.find((t) => t.name === v.sel) || fresh[0] || null;
  const known = (pa && pa.already_in_registry) || [];
  return (
    <div className="ik-sheet ik-detail" ref={host} data-st-screen="expand">
      <Back label={backLabel} onClick={onBack} />
      <Head title="Mở rộng chủ đề" testId="strategy-expand" meta={[row.domain, `${row.topics.length} chủ đề đang dùng`]} text="Chỉ thêm chủ đề mới. Chủ đề đã duyệt, từ khóa và bài đã có giữ nguyên."
        actions={gate.allowed && fresh.length > 0 && !flow.running && <><Link disabled={!!act.busy} onClick={dismiss} data-p2-secondary="expand-dismiss">{act.busy === 'dismiss' ? 'Đang bỏ…' : 'Bỏ đề xuất'}</Link><Btn disabled={!!act.busy || !chosen.length} onClick={add} data-p2-primary="expand-add">{act.busy === 'add' ? 'Đang thêm…' : `Thêm ${chosen.length} chủ đề`}</Btn></>} />
      {act.error && <div data-p2-error="expand"><Notice tone="err" testId="expand" title="Chưa thực hiện được" text={act.error} /></div>}
      {act.notice && <div data-p2-note="expand"><Notice tone="ok" testId="expand" title={act.notice} /></div>}
      {!gate.allowed ? <div data-p2-action="expand-locked"><Notice tone="warn" testId="expand-locked" title="Chưa thể mở rộng chủ đề" text={`${gate.missing.join('. ')}.`}><Btn onClick={() => (gate.confirmed ? ctx.go('foundation', 'main', { siteId: row.siteId }) : ctx.go('master-strategy', 'initial', { siteId: row.siteId }))} data-p2-primary="expand-fix">{gate.confirmed ? 'Mở kho từ khóa' : 'Tạo chủ đề đầu tiên'}</Btn></Notice></div>
        : flow.running ? <Running flow={flow} onStop={onStop} />
          : !fresh.length ? (
            <div className="ik-empty" data-p2-action="expand-empty"><b>{flow.failed ? 'Lượt đề xuất trước chưa xong' : none ? 'Agent chưa thấy cần mở rộng' : 'Chưa có đề xuất nào đang chờ'}</b><span>{plainText(flow.failed ? flow.error : none || 'Agent so các nhóm kiến thức, từ khóa, bài đã có và dữ liệu Google của website để tìm mảng còn thiếu.')}</span>
              <div className="st-acts"><Btn disabled={!!issue || !!act.busy} onClick={propose} data-p2-primary="expand-propose">{flow.failed ? 'Chạy lại' : 'Nhờ Agent đề xuất'}</Btn><Link onClick={onAddManual} act="expand-manual">Tự nhập chủ đề</Link></div>{issue && <span data-p2-blocked={issue.code}>{issue.text}</span>}</div>
          ) : (
            <div data-p2-action="expand-ready"><div className="ik-split rs-split">
              <div data-p2-rows="expand"><div className="ik-row ik-row-head st-first-row"><span>Thêm</span><span>{fresh.length} chủ đề Agent đề xuất</span><span>Loại</span></div>
                {fresh.map((t, i) => (
                  <div key={t.name} className={`ik-row st-first-row${t === d ? ' on' : ''}`}><input type="checkbox" checked={!out.includes(t.name)} aria-label={`Thêm chủ đề ${t.name}`} onChange={(e) => setOut(e.target.checked ? out.filter((n) => n !== t.name) : [...out, t.name])} data-p2-act="expand-choose" />
                    <button type="button" onClick={() => set({ sel: t.name })} aria-pressed={t === d} data-p2-expand-pick={i}><span className="rs-text rs-name">{t.name}</span><span className="ik-quiet rs-sub">{groupsOf(t, catalog).map((g) => g.label).join(', ') || 'Chưa gắn nhóm kiến thức'}</span></button>
                    <span className="ik-quiet">{t.focus || '–'}</span></div>
                ))}
                {known.length > 0 && <p className="ik-quiet st-list-acts">Đã có trong chiến lược nên bỏ qua: {known.map((e) => e.name).join(', ')}.</p>}
                <p className="ik-quiet st-list-acts">Sau khi thêm: {row.topics.length} → {row.topics.length + chosen.length} chủ đề đang dùng.</p></div>
              <aside className="ik-panel" data-p2-card="expand-topic"><h3 className="rs-heading">{d.name}</h3><TopicBody d={d} groups={groupsOf(d, catalog)} warnings={((pa && pa.idea_warnings) || []).filter((w) => w.direction === d.name)} onGap={(uid) => ctx.go('market-research', 'list', { uid })} /></aside>
            </div></div>
          )}
      {gate.allowed && !flow.running && <Goal g={goal} issue={issue} />}
    </div>
  );
}
