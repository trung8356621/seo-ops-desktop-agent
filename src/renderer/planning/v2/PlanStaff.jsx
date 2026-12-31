import React, { useCallback, useEffect, useState } from 'react';
import { LoadState } from '../../views/prepare/v2/ui';
import { Back, Head, Notice } from '../../views/prepare/v2/industryUi';
import { errText, monthLabel, num } from '../shared';
import { shiftMonth } from './planModel.mjs';
import { Btn, DataTable, Link, Strip } from './parts';

/** Nhân sự: how much each employee can take in a month. Opens on the month of the plan. Detail: the rules for every plan. */
export function StaffModule({ ctx }) {
  return ctx.nav.screen === 'rules' ? <RulesScreen ctx={ctx} /> : <Main ctx={ctx} />;
}

function Main({ ctx }) {
  const { transport, board, go, onOpenProjects } = ctx;
  const [month, setMonth] = useState(ctx.month || String((board && board.today) || new Date().toISOString()).slice(0, 7));
  const [s, setS] = useState({ status: 'loading' });
  const load = useCallback(() => {
    let on = true;
    setS((x) => ({ ...x, status: 'loading' }));
    transport.schedule(month).then((data) => on && setS({ status: 'ready', data }), (e) => on && setS({ status: 'error', message: errText(e), kind: e && e.kind }));
    return () => { on = false; };
  }, [transport, month]);
  useEffect(load, [load]);
  const d = s.data;
  const free = d && d.remaining != null ? Math.max(0, d.remaining - Number(d.planned || 0)) : null;
  const state = (w) => (w.status === 'excluded' ? 'Không tính' : w.status === 'full' ? 'Đã đủ' : w.planned > 0 && w.remaining === 0 ? 'Kín theo kế hoạch' : 'Còn nhận được');
  return (
    <section className="ik-sheet" data-pn-sheet="staff">
      <Head testId="staff" title={'Nhân sự tháng ' + monthLabel(month)} meta={[d ? num(d.writers_available) + ' nhân viên còn nhận được bài' : null, d && d.is_future ? 'Dự kiến' : null]}
        actions={<><Link act="month-prev" aria-label="Tháng trước" onClick={() => setMonth(shiftMonth(month, -1))}>← {monthLabel(shiftMonth(month, -1))}</Link><Link act="month-next" aria-label="Tháng sau" onClick={() => setMonth(shiftMonth(month, 1))}>{monthLabel(shiftMonth(month, 1))} →</Link><Btn ghost act="open-rules" onClick={() => go('staff', 'rules')}>Quy tắc chung</Btn></>} />
      {!d || s.status === 'error' ? <LoadState state={s} what="năng lực nhân sự" onRetry={load} testId="staff" /> : (
        <>
          {d.usage_available === false && <Notice tone="err" testId="usage" title="Chưa xác định được năng lực đã dùng" text={d.usage_error || 'Chưa giao bài được.'} />}
          {d.unplaced > 0 && <Notice tone="warn" testId="unplaced" title={num(d.unplaced) + ' bài của kế hoạch chưa có người nhận'} text="Vượt năng lực còn trống của tháng này." />}
          <Strip testId="staff" items={[{ id: 'capacity', value: d.capacity, label: 'Nhận tối đa' }, { id: 'assigned', value: d.assigned, label: 'Đã giao' }, { id: 'planned', value: d.planned, label: 'Kế hoạch sẽ giao' }, { id: 'free', value: free, label: 'Còn trống sau kế hoạch' }]} />
          <DataTable testId="staff" rows={d.writers || []} rowKey={(w) => w.id} empty="Chưa có nhân viên." onRow={onOpenProjects ? (w) => w.projects.length && onOpenProjects(w.projects.map((p) => p.id), month) : null}
            columns={[
              { key: 'name', label: 'Nhân viên', render: (w) => <b>{w.name || 'Nhân viên ' + w.id}</b> }, { key: 'capacity', label: 'Nhận tối đa', num: true, render: (w) => num(w.capacity) }, { key: 'assigned', label: 'Đã giao', num: true, render: (w) => num(w.assigned) },
              { key: 'planned', label: 'Sẽ giao', num: true, render: (w) => num(w.planned) }, { key: 'remaining', label: 'Còn trống', num: true, render: (w) => num(w.remaining) },
              { key: 'projects', label: 'Dự án', render: (w) => (w.projects.length ? w.projects.map((p) => p.name).join(', ') : '—') }, { key: 'state', label: 'Trạng thái', render: state },
            ]} />
        </>
      )}
    </section>
  );
}

/** Owner settings shared by every plan. Both values are saved together, so neither changes unseen. */
function RulesScreen({ ctx }) {
  const { transport, act } = ctx;
  const [s, setS] = useState({ status: 'loading' });
  const [d, setD] = useState(null);
  const take = (r) => { const v = r.settings || r; setS({ status: 'ready', data: v }); setD({ projects: v.projects_per_writer_month, percent: v.new_percent }); };
  const load = () => { setS({ status: 'loading' }); transport.settings().then(take, (e) => setS({ status: 'error', message: errText(e), kind: e && e.kind })); };
  useEffect(load, [transport]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = s.data;
  const ok = d && d.percent !== '' && d.percent >= 0 && d.percent <= 100 && d.projects !== '' && d.projects >= 0 && d.projects <= 20;
  const changed = d && v && (Number(d.projects) !== v.projects_per_writer_month || Number(d.percent) !== v.new_percent);
  const save = async () => {
    const r = await act.run('settings', () => transport.saveSettings({ projects_per_writer_month: Number(d.projects), new_percent: Number(d.percent), rewrite_percent: 100 - Number(d.percent), site_weights: v.site_weights }));
    if (r) { take(r); await ctx.reload(); act.setNotice('Đã lưu quy tắc chung.'); }
  };
  return (
    <section className="ik-sheet ik-detail" data-pn-sheet="rules">
      <Back label="Nhân sự" onClick={ctx.back} />
      <Head testId="rules" title="Quy tắc chung" text="Áp dụng cho mọi kế hoạch lập sau khi lưu." />
      {!d ? <LoadState state={s} what="quy tắc chung" onRetry={load} testId="rules" /> : (
        <div className="ik-form">
          <div>
            <label htmlFor="pn-projects">Số dự án mỗi nhân viên mỗi tháng</label>
            <input id="pn-projects" type="number" min="0" max="20" value={d.projects} data-field="projects" onChange={(e) => setD({ ...d, projects: e.target.value })} />
            <p className="ik-quiet">Mỗi dự án {num(v.articles_per_project)} bài, tức {num(Number(d.projects) * v.articles_per_project)} bài một người. Ai có định mức riêng thì giữ số riêng.</p>
          </div>
          <div>
            <label htmlFor="pn-percent">Tỷ lệ viết mới (%)</label>
            <input id="pn-percent" type="number" min="0" max="100" value={d.percent} data-field="new-percent" onChange={(e) => setD({ ...d, percent: e.target.value })} />
            <p className="ik-quiet">Phần còn lại, {num(100 - Number(d.percent))}%, là viết lại bài cũ.</p>
          </div>
          <div className="ik-form-foot"><Btn act="save-settings" disabled={!!act.busy || !ok || !changed} onClick={save}>Lưu</Btn>{!changed && <span className="ik-quiet">Chưa có thay đổi.</span>}</div>
        </div>
      )}
    </section>
  );
}
