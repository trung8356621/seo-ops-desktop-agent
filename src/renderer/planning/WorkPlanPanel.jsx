import React, { useCallback, useEffect, useState } from 'react';
import { errText, siteLabel, monthLabel, dayLabel, num } from './shared';
import { cleanText } from './master-dashboard.mjs';

export const DECISION_LABEL = {
  recommended: 'Giữ theo đề xuất, tạm giữ website khác',
  keep_all: 'Giữ cả hai (viết theo góc khác nhau)',
  hold_all: 'Tạm giữ tất cả',
};

export const decisionLabel = (v, sites) => (typeof v === 'string' && v.startsWith('keep_site:'))
  ? 'Website phụ trách: ' + siteLabel(sites, Number(v.slice(10))) + ', tạm giữ website khác'
  : (DECISION_LABEL[v] || v);

const STAFF_REASON = {
  missing_content_manager_role: 'chưa có quyền SEO Content Manager',
  capacity_zero: 'năng lực đặt bằng 0',
  system_user: 'tài khoản hệ thống',
};
export const staffReason = (r) => STAFF_REASON[r]
  || (String(r).startsWith('role:') ? 'vai trò ' + String(r).slice(5) : String(r).startsWith('status:') ? 'trạng thái ' + String(r).slice(7) : String(r));

export const SOURCE_LABEL = {
  evidence: 'Theo bằng chứng (bài đã có, GSC, Keyword Foundation, Master Strategy)',
  agent: 'Agent đánh giá theo Website Direction, Master Strategy, Keyword Foundation và kho bài',
  owner: 'Owner quyết định',
};
/** Name of the source behind an internal reference; the reference itself stays behind "Mã nguồn". */
const BASIS_LABEL = { wd: 'Website Direction', ms: 'Master Strategy', kf: 'Keyword Foundation', mr: 'Market Research', gsc: 'Google Search Console', inv: 'Kho bài' };
export const basisLabel = (ref) => BASIS_LABEL[String(ref || '').split(':')[0]] || 'Căn cứ';
export const REJECT_LABEL = (r) => {
  const s = String(r || '');
  if (s.startsWith('context_not_read')) return 'Agent chưa đọc ngữ cảnh website';
  if (s.startsWith('prepare_incomplete')) return 'Prepare chưa hoàn tất';
  if (s.startsWith('basis_not_from_tool')) return 'căn cứ không lấy từ công cụ Planning Context';
  if (s.startsWith('basis_missing_source')) return 'căn cứ thiếu nguồn ' + s.split(':')[1];
  if (s === 'missing_basis' || s === 'kept_site_without_basis') return 'thiếu căn cứ';
  return s;
};


/**
 * Draft staff plan for one month (backend session-work-plan). Read only except the Owner's exception decisions.
 * Nothing here assigns work: the month assignment is a separate button that follows this draft.
 */
export function WorkPlanPanel({ transport, sessionRef, sites, locked, onLoaded, provider = null, refreshKey = 0 }) {
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [choices, setChoices] = useState({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [assessing, setAssessing] = useState(false);
  const [assessment, setAssessment] = useState(null);

  const load = useCallback(async () => {
    if (!transport.sessionWorkPlan) return;
    setLoading(true);
    setError(null);
    try {
      const p = await transport.sessionWorkPlan(sessionRef);
      setPlan(p);
      setChoices({});
      onLoaded && onLoaded(p);
    } catch (e) {
      setError(errText(e));
      onLoaded && onLoaded(null);
    } finally {
      setLoading(false);
    }
  }, [transport, sessionRef, onLoaded]);

  useEffect(() => { load(); }, [load, refreshKey]);

  if (!transport.sessionWorkPlan) return null;
  if (loading && !plan) return <section className="card" data-section="work-plan"><div className="muted">Đang tải bảng phân công nháp…</div></section>;
  if (error) {
    return (
      <section className="card stack" data-section="work-plan" data-state="error">
        <h3>Bảng phân công nháp</h3>
        <div className="banner warn">{error}</div>
        <div><button onClick={load}>Thử lại</button></div>
      </section>
    );
  }
  if (!plan) return null;

  const t = plan.totals || {};
  const review = plan.owner_review || {};
  const decisions = (plan.exceptions || []).filter((e) => e.decision_required);
  const resolved = (plan.exceptions || []).filter((e) => !e.decision_required && e.decidable && e.decision);
  const warnings = (plan.exceptions || []).filter((e) => !e.decision_required && !e.decidable);
  const assessable = (plan.exceptions || []).filter((e) => e.type === 'cross_site_duplicate' && e.basis !== 'evidence' && e.decision_source !== 'owner');
  const pending = Object.keys(choices).filter((k) => choices[k]);
  const byKey = Object.fromEntries((plan.items || []).map((r) => [r.key, r]));
  const itemLabel = (k) => {
    const r = byKey[k];
    return r ? siteLabel(sites, r.site_id) + ' · ' + (r.keyword || r.title) + (r.kind === 'rewrite' ? ' (bài cũ)' : '') : k;
  };

  const clean = (text) => cleanText(text, (id) => { const s = siteLabel(sites, id); return s === 'Website ' + id ? null : s; });
  const exceptionLabel = (key) => clean((((plan.exceptions || []).find((e) => e.key === key)) || {}).message) || 'Một chủ đề trùng';

  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const p = await transport.sessionWorkPlanDecide(sessionRef, plan.month, Object.fromEntries(pending.map((k) => [k, choices[k]])));
      setPlan(p);
      setChoices({});
      onLoaded && onLoaded(p);
      setNotice('Đã lưu ' + pending.length + ' quyết định. Chưa giao việc cho nhân viên.');
    } catch (e) {
      setNotice(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const assess = async () => {
    setAssessing(true);
    setNotice(null);
    try {
      const r = await transport.sessionWorkPlanAssess({ provider, sessionRef, month: plan.month });
      if (r.skipped) {
        setNotice('Không còn chủ đề trùng cần Agent đánh giá.');
      } else {
        setPlan(r.plan);
        setChoices({});
        onLoaded && onLoaded(r.plan);
        setAssessment({ ...(r.assessment || {}), tool_reads: (r.tool_reads || []).length });
        setNotice('Agent đã đọc ' + (r.tool_reads || []).filter((c) => c.ok).length + ' ngữ cảnh website qua Planning Context. Chưa giao việc cho nhân viên.');
      }
    } catch (e) {
      setNotice(errText(e));
    } finally {
      setAssessing(false);
    }
  };

  return (
    <section className="card stack" data-section="work-plan" data-ready={review.ready_to_assign ? '1' : '0'}>
      <div className="row between">
        <h3>Bảng phân công nháp · tháng {monthLabel(plan.month)}</h3>
        <span className="row">
          <span className="pill pill-partial" data-field="draft">Nháp · chưa giao việc</span>
          <span className={'pill ' + (review.ready_to_assign ? 'pill-ok' : 'pill-danger')} data-field="ready">{review.ready_to_assign ? 'Ngoại lệ đã xử lý' : review.blocking_open + ' ngoại lệ cần Owner'}</span>
          <button className="link" disabled={loading} onClick={load}>Làm mới</button>
        </span>
      </div>
      <div className="pl-facts">
        <div><span className="muted small">Mục trong tháng</span><b>{num(t.planned)}</b><span className="muted small">{num(t.new)} viết mới · {num(t.rewrite)} tối ưu</span></div>
        <div><span className="muted small">Ưu tiên P1 / P2 / P3</span><b>{num(t.p1)} / {num(t.p2)} / {num(t.p3)}</b></div>
        <div><span className="muted small">Cụm chủ đề</span><b>{num(t.clusters)}</b><span className="muted small">{num(t.clusters_from_foundation)} theo Topic của Keyword Foundation</span></div>
        <div><span className="muted small">Nhân viên</span><b>{num(t.writers_used)} / {num(t.writers_available)}</b><span className="muted small">có việc / còn năng lực</span></div>
        <div><span className="muted small">Tạm giữ · Vượt năng lực</span><b>{num(t.held)} · {num(t.unplaced)}</b></div>
        <div><span className="muted small">Ngày làm việc</span><b>{dayLabel(plan.workdays && plan.workdays.first)} – {dayLabel(plan.workdays && plan.workdays.last)}</b><span className="muted small">Nhân viên duyệt {plan.workdays && plan.workdays.review_days} ngày làm việc sau khi Agent soạn</span></div>
      </div>
      {plan.capacity && plan.capacity.usage_available === false && <div className="banner warn">{plan.capacity.usage_error || 'Không đọc được năng lực đã dùng.'}</div>}
      {plan.mix && (
        <div className="pl-facts" data-section="mix">
          <div><span className="muted small">Mục tiêu tháng (Settings {plan.mix.settings.new_percent}/{plan.mix.settings.rewrite_percent})</span><b>{num(plan.mix.target.new)} mới · {num(plan.mix.target.rewrite)} tối ưu</b></div>
          <div><span className="muted small">Đã giao + dự kiến</span><b>{num(plan.mix.reach.new)} mới · {num(plan.mix.reach.rewrite)} tối ưu</b>{plan.mix.actual_new_percent != null && <span className="muted small">tỷ lệ thực {plan.mix.actual_new_percent}% mới</span>}</div>
          <div data-field="new-shortage"><span className="muted small">Thiếu bài viết mới</span><b>{num(plan.mix.shortage.new)}</b><span className="muted small">không bù bằng bài tối ưu</span></div>
        </div>
      )}
      {plan.capacity && plan.capacity.staff && plan.capacity.staff.available && (
        <div className={'banner ' + (plan.capacity.staff.shortfall_staff ? 'warn' : 'ok')} data-section="staff">
          Nhân viên đủ điều kiện: <b>{num(plan.capacity.staff.counted_staff)}{plan.capacity.staff.target_staff ? ' / ' + num(plan.capacity.staff.target_staff) : ''}</b> · năng lực {num(plan.capacity.staff.capacity_articles)} bài
          {plan.capacity.staff.shortfall_articles ? ' · thiếu ' + num(plan.capacity.staff.shortfall_articles) + ' bài so với mục tiêu' : ''}
          {(plan.capacity.staff.accounts || []).filter((a) => !a.counted).map((a) => (
            <div key={a.id} className="small" data-field="excluded-staff">{a.name}: {(a.reasons || []).map(staffReason).join(', ') || 'không đủ điều kiện'}</div>
          ))}
        </div>
      )}
      {plan.context && plan.context.consistent === false && <div className="banner warn" data-field="context-mismatch">Kế hoạch con không cùng phiên bản ngữ cảnh với kế hoạch tổng.</div>}

      <div className="stack" data-section="exceptions">
        <h4>Ngoại lệ cần Owner quyết định ({decisions.length})</h4>
        {decisions.length === 0 && <div className="muted small">Không còn chủ đề trùng thiếu căn cứ.</div>}
        {assessable.length > 0 && !locked && transport.sessionWorkPlanAssess && (
          <div className="row" data-section="agent-assess">
            <button data-act="agent-assess" disabled={assessing || !provider} onClick={assess}>{assessing ? 'Agent đang đánh giá…' : 'Agent đánh giá ' + assessable.length + ' chủ đề trùng'}</button>
            <span className="muted small">{provider ? 'Agent đọc Website Direction, Master Strategy, Keyword Foundation và kho bài của từng website qua công cụ Planning Context. Mục thiếu căn cứ vẫn để Owner quyết định.' : 'Chọn Agent Provider trước.'}</span>
          </div>
        )}
        {assessment && (
          <div className="small" data-field="assessment">
            Agent: {assessment.accepted || 0} chủ đề có căn cứ · {assessment.insufficient || 0} thiếu căn cứ · {(assessment.rejected || []).length} kết quả không dùng
            {(assessment.rejected || []).map((r) => <div key={r.key + r.reason} className="muted">{exceptionLabel(r.key)}: {REJECT_LABEL(r.reason)}</div>)}
          </div>
        )}
        {decisions.map((e) => (
          <div key={e.key} className="banner warn stack" data-exception={e.type} data-key={e.key}>
            <b>{e.message}</b>
            <ul className="small">{e.items.map((k) => <li key={k}>{itemLabel(k)}{k === e.recommended_keep ? ' — đề xuất giữ' : ''}</li>)}</ul>
            <span className="small">Đề xuất: {e.recommendation}</span>
            {e.agent_assessment && e.agent_assessment.decision === 'insufficient' && <span className="small" data-field="agent-insufficient">Agent: thiếu căn cứ — {clean(e.agent_assessment.reason)}</span>}
            <div className="row">
              <span className="small">Quyết định: {e.decision ? <b>{decisionLabel(e.decision, sites)}</b> : 'chưa có'}</span>
              {!locked && (
                <select value={choices[e.key] || ''} onChange={(ev) => setChoices({ ...choices, [e.key]: ev.target.value || undefined })} data-field="decision">
                  <option value="">{e.decision ? 'Giữ nguyên' : 'Chọn…'}</option>
                  {(e.options || Object.keys(DECISION_LABEL)).map((v) => <option key={v} value={v}>{decisionLabel(v, sites)}</option>)}
                </select>
              )}
            </div>
          </div>
        ))}
        {decisions.length > 0 && !locked && (
          <div className="row">
            <button className="primary" data-act="save-decisions" disabled={saving || pending.length === 0} onClick={save}>Lưu {pending.length || ''} quyết định</button>
            {decisions.some((e) => !e.decision && e.recommended_keep) && (
              <button data-act="accept-all" disabled={saving} onClick={() => setChoices(Object.fromEntries(decisions.filter((e) => !e.decision && e.recommended_keep).map((e) => [e.key, 'recommended'])))}>Chọn đề xuất cho các mục có bằng chứng</button>
            )}
          </div>
        )}
        {notice && <div className="muted small" data-field="decision-notice">{notice}</div>}
        {resolved.length > 0 && (
          <details data-section="resolved">
            <summary>Chủ đề trùng đã có căn cứ ({resolved.length}) · Owner có thể đổi</summary>
            {resolved.map((e) => (
              <div key={e.key} className="stack small" data-exception={e.type} data-key={e.key} data-source={e.decision_source}>
                <span><b>{e.message}</b> → {decisionLabel(e.decision, sites)} <span className="muted">({SOURCE_LABEL[e.decision_source] || e.decision_source})</span></span>
                <span className="muted">{e.recommendation}</span>
                {e.agent_assessment && Array.isArray(e.agent_assessment.basis) && (
                  <ul data-field="agent-basis">{e.agent_assessment.basis.map((b) => <li key={b.ref}><b>{basisLabel(b.ref)}</b> {clean(b.note)}</li>)}<li><details data-field="basis-refs"><summary>Mã nguồn</summary>{e.agent_assessment.basis.map((b) => <code key={b.ref}>{b.ref} </code>)}</details></li></ul>
                )}
                {!locked && (
                  <select value={choices[e.key] || ''} onChange={(ev) => setChoices({ ...choices, [e.key]: ev.target.value || undefined })} data-field="decision">
                    <option value="">Giữ nguyên</option>
                    {(e.options || []).map((v) => <option key={v} value={v}>{decisionLabel(v, sites)}</option>)}
                  </select>
                )}
              </div>
            ))}
            {!locked && <button data-act="save-overrides" disabled={saving || pending.length === 0} onClick={save}>Lưu {pending.length || ''} thay đổi</button>}
          </details>
        )}
        {warnings.length > 0 && (
          <details data-section="warnings">
            <summary>Cảnh báo ({warnings.length}): chủ đề gần giống giữa website, năng lực</summary>
            <ul className="small">{warnings.map((w) => <li key={w.key} data-exception={w.type}>{w.message} {w.recommendation ? <span className="muted">— {w.recommendation}</span> : null}</li>)}</ul>
          </details>
        )}
      </div>

      <div className="stack" data-section="writers">
        <h4>Khối lượng theo nhân viên · Agent soạn, nhân viên phụ trách duyệt (tối đa theo năng lực tháng)</h4>
        <div className="table-wrap">
          <table className="dt">
            <thead><tr><th>Nhân viên</th><th>Website</th><th className="num">Cụm</th><th className="num">Viết mới</th><th className="num">Tối ưu</th><th className="num">P1</th><th className="num">Giao / còn năng lực</th><th>Hạn duyệt cuối</th></tr></thead>
            <tbody>
              {(plan.writers || []).map((w) => (
                <tr key={w.id}>
                  <td>{w.name}</td>
                  <td className="small">{w.sites.map((s) => siteLabel(sites, s)).join(', ') || '—'}</td>
                  <td className="num">{w.clusters}</td>
                  <td className="num">{w.new}</td>
                  <td className="num">{w.rewrite}</td>
                  <td className="num">{w.p1}</td>
                  <td className="num">{w.assigned} / {w.capacity_remaining}{w.load_percent != null ? ' (' + w.load_percent + '%)' : ''}</td>
                  <td>{dayLabel(w.last_review_due)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="muted small">Bảng này là bản nháp: không tạo Content Project, không giao việc, không đặt chỗ keyword. Ưu tiên theo Keyword Foundation, Master Strategy, GSC (volume nếu có); tối ưu theo SEO Score. Agent soạn nội dung, một nhân viên phụ trách duyệt mỗi mục.</div>
    </section>
  );
}
