import React from 'react';
import { num, siteLabel } from './shared';

const STATUS = { candidates: 'Chưa có Idea', ideas: 'Đang duyệt Ideas', publishing: 'Đang chuyển' };

/** Kế hoạch lẻ beside the overview plan: own list, never in its totals; only compared for duplicates and staff capacity. */
export function StandaloneCompare({ data, sites }) {
  if (!data) return null;
  if (data.available === false) {
    return <section className="card" data-panel="standalone-compare" data-state="unavailable"><div className="banner warn">Chưa đối chiếu được với Kế hoạch lẻ. Kế hoạch tổng quan không bị ảnh hưởng.</div></section>;
  }
  if (!data.total) return null;
  const { free, over } = data.capacity || {};
  const names = (ids) => (ids || []).map((id) => siteLabel(sites, id)).join(', ');
  return (
    <section className="card stack" data-panel="standalone-compare">
      <div className="row between">
        <h3>Kế hoạch lẻ đang chạy ({num(data.total)})</h3>
        <span className="muted small">Không tính vào mục tiêu và tiến độ của kế hoạch tổng quan.</span>
      </div>
      <div className={over > 0 ? 'banner warn' : 'muted small'} data-field="standalone-capacity">
        {free == null ? num(data.waiting) + ' bài lẻ chờ giao. Chưa xác định được năng lực nhân sự còn trống.'
          : num(data.waiting) + ' bài lẻ chờ giao, năng lực tháng này còn trống ' + num(free) + ' bài' + (over > 0 ? ': vượt ' + num(over) + ' bài.' : '.')}
      </div>
      {data.duplicate_count > 0 ? (
        <details data-field="standalone-duplicates" open>
          <summary className="banner warn">{num(data.duplicate_count)} bài lẻ trùng nội dung với kế hoạch tổng quan</summary>
          <ul className="small">{data.duplicates.map((d, i) => <li key={i}>{siteLabel(sites, d.site_id)}: “{d.standalone}” ({d.plan_title || 'Kế hoạch lẻ'}) trùng với “{d.overview}”</li>)}</ul>
          {data.duplicate_count > data.duplicates.length && <div className="muted small">Đang hiện {data.duplicates.length} bài đầu.</div>}
        </details>
      ) : <div className="muted small" data-field="standalone-duplicates">Không có bài lẻ nào trùng nội dung với kế hoạch tổng quan.</div>}
      <div className="table-wrap">
        <table className="dt">
          <thead><tr><th>Kế hoạch lẻ</th><th>Website</th><th>Số bài</th><th>Đã giao</th><th>Chờ giao</th><th>Trạng thái</th></tr></thead>
          <tbody>
            {data.plans.map((p) => (
              <tr key={p.plan_ref}>
                <td>{p.title || 'Kế hoạch chưa đặt tên'}</td>
                <td className="small">{names(p.site_ids)}</td>
                <td className="num">{num(p.items)}</td>
                <td className="num">{num(p.handed_over)}</td>
                <td className="num">{num(p.waiting)}</td>
                <td>{STATUS[p.status] || p.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.total > data.plans.length && <div className="muted small">Đang hiện {data.plans.length} kế hoạch mới nhất.</div>}
    </section>
  );
}
