import React, { useCallback, useEffect, useMemo, useState } from 'react';

const TABS = [
  ['overview', 'Tổng quan'],
  ['master', 'Kế hoạch tổng quan'],
  ['content', 'Kế hoạch nội dung'],
  ['schedule', 'Lịch triển khai'],
  ['history', 'Lịch sử'],
];

function errText(e) {
  return (e && e.message) || 'Lỗi không xác định';
}

function gscFriendlyError(e) {
  const text = errText(e);
  const kind = e && e.kind;
  if (kind === 'timeout' || /timeout/i.test(text)) {
    return 'Desktop hết thời gian chờ phản hồi. Đồng bộ nền vẫn có thể đang chạy trên máy chủ.';
  }
  if (kind === 'offline' || /network error|mất kết nối|offline/i.test(text)) {
    return 'Mất kết nối Desktop tới SEO-OPS. Lần đồng bộ nền không bị hủy vì lỗi này.';
  }
  if (/HTTP \d+|SQLSTATE|Maximum execution|stack trace/i.test(text)) {
    return 'Đồng bộ gặp lỗi kỹ thuật. Mở chi tiết kỹ thuật để xem nguyên nhân.';
  }
  return text;
}

function siteLabel(sites, id) {
  const hit = (sites || []).find((s) => Number(s.id) === Number(id));
  return hit ? hit.domain : ('Website ' + id);
}

/**
 * Portable Planning UI. Transport is injected. No Node, fs, preload, or Laravel fetch.
 * Database IDs stay internal. Owner picks website, keyword, article, topic, writer, session, plan.
 */
export function PlanningApp({ transport, siteId, monthDefault, provider, providers, dataLanguage, onOpenProjects }) {
  const [tab, setTab] = useState('overview');
  const [month, setMonth] = useState(monthDefault || new Date().toISOString().slice(0, 7));
  const [boot, setBoot] = useState(null);
  const [overview, setOverview] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('');
  const [sessions, setSessions] = useState([]);
  const [plans, setPlans] = useState([]);
  const [ideas, setIdeas] = useState(null);
  const [settings, setSettings] = useState(null);
  const [preview, setPreview] = useState(null);
  const [history, setHistory] = useState(null);
  const [notice, setNotice] = useState('');
  const [blankReason, setBlankReason] = useState('');
  const [selectedWriters, setSelectedWriters] = useState([]);
  const [selectedPlan, setSelectedPlan] = useState('');
  const [selectedSession, setSelectedSession] = useState('');
  const [compareLeft, setCompareLeft] = useState('');
  const [compareRight, setCompareRight] = useState('');
  const [compareResult, setCompareResult] = useState(null);
  const [pickSite, setPickSite] = useState('');
  const [keywordQuery, setKeywordQuery] = useState('');
  const [articleQuery, setArticleQuery] = useState('');
  const [keywordHits, setKeywordHits] = useState([]);
  const [articleHits, setArticleHits] = useState([]);
  const [candidates, setCandidates] = useState(null);
  const [selectedItems, setSelectedItems] = useState([]);
  const [selectedIdeas, setSelectedIdeas] = useState([]);
  const [ideaText, setIdeaText] = useState('');
  const [proposalPreview, setProposalPreview] = useState(null);
  const [editWeights, setEditWeights] = useState({});
  const [linkUrl, setLinkUrl] = useState('');
  const [linkReason, setLinkReason] = useState('');
  const [periodStart, setPeriodStart] = useState(monthDefault || new Date().toISOString().slice(0, 7));
  const [periodEnd, setPeriodEnd] = useState(monthDefault || new Date().toISOString().slice(0, 7));
  const [lastProjects, setLastProjects] = useState([]);
  const [gscProgress, setGscProgress] = useState({});
  const [mappingPreview, setMappingPreview] = useState(null);
  const [mappingChoice, setMappingChoice] = useState({});
  const [gscRun, setGscRun] = useState(null);
  const [gscTechnical, setGscTechnical] = useState('');

  const filter = siteId || null;
  const sites = (boot && boot.sites) || (catalog && catalog.sites) || [];
  const writers = (catalog && catalog.writers) || (overview && overview.capacity && overview.capacity.writers) || [];

  const load = useCallback(async () => {
    setError(null);
    try {
      const b = await transport.bootstrap(filter);
      setBoot(b);
      if (b && b.feature && b.feature.enabled === false) return;
      const [ov, ss, pl, st, id, hi, cat] = await Promise.all([
        transport.overview(filter, month),
        transport.sessions(filter),
        transport.plans(filter),
        transport.settings(month),
        transport.ideas(filter),
        transport.history(filter),
        transport.catalog(month),
      ]);
      setOverview(ov);
      setSessions(ss.sessions || []);
      setPlans(pl.plans || []);
      setSettings(st);
      setIdeas(id);
      setHistory(hi);
      setCatalog(cat);
      if (!pickSite && b.sites && b.sites[0]) setPickSite(String(filter || b.sites[0].id));
    } catch (e) {
      setError(errText(e));
    }
  }, [transport, filter, month, pickSite]);

  useEffect(() => { load(); }, [load]);

  const applyMappingPreview = (preview) => {
    setMappingPreview(preview);
    const next = {};
    ((preview && preview.sites) || []).forEach((row) => {
      if (row.status === 'suggested' && row.suggested_property) next[row.site_id] = row.suggested_property;
      if (row.status === 'mapped' && row.current_property) next[row.site_id] = row.current_property;
    });
    setMappingChoice(next);
  };

  const recheckGsc = async () => {
    setBusy('gsc-recheck');
    setNotice('Đang kiểm tra lại kết nối và danh sách property…');
    setError(null);
    try {
      const preview = await transport.gscMappingPreview();
      applyMappingPreview(preview);
      await load();
      if (!preview || preview.ok === false) {
        setError((preview && preview.message) || 'Không kiểm tra lại được kết nối Google Search Console.');
        setNotice('');
        return preview;
      }
      const gsc = preview.gsc || {};
      const connection = gsc.connection || {};
      setNotice((preview.message || 'Đã kiểm tra lại kết nối.') + ' Sẵn sàng đồng bộ: ' + (connection.ready_to_sync || 0) + '/' + (connection.site_count || 0) + '.');
      return preview;
    } catch (e) {
      setError(errText(e));
      setNotice('');
      return null;
    } finally {
      setBusy('');
    }
  };

  const configureMapping = async (pathName) => {
    setBusy('gsc-configure');
    setNotice('Đang mở trang cấu hình mapping và đọc property…');
    setError(null);
    try {
      const preview = await transport.gscMappingPreview();
      applyMappingPreview(preview);
      const target = (preview && preview.configure_path) || pathName || '/seo/settings/api';
      if (!preview || !preview.configure_path || preview.configure_path === '/seo/settings/api') {
        throw new Error((preview && preview.message) || 'Chưa có trang cấu hình mapping. Cần kết nối Google Search Console trước.');
      }
      await transport.openGscPage(target);
      await load();
      if (preview.ok === false) {
        setError(preview.message || 'Không đọc được danh sách property.');
        setNotice('Đã mở trang cấu hình mapping.');
        return preview;
      }
      setNotice('Đã mở trang cấu hình mapping. ' + (preview.message || ''));
      return preview;
    } catch (e) {
      setError(errText(e));
      setNotice('');
      return null;
    } finally {
      setBusy('');
    }
  };

  const confirmMappings = async () => {
    const mappings = Object.entries(mappingChoice)
      .filter(([, property]) => property)
      .map(([siteId, property]) => ({ site_id: Number(siteId), property_url: property }));
    setBusy('gsc-mapping-confirm');
    setNotice('Đang lưu mapping…');
    setError(null);
    try {
      const result = await transport.gscMappingConfirm(mappings);
      const preview = await transport.gscMappingPreview();
      applyMappingPreview(preview);
      await load();
      const ready = result && result.gsc && result.gsc.connection ? result.gsc.connection.ready_to_sync : 0;
      setNotice((result && result.message) || ('Đã lưu mapping. Sẵn sàng đồng bộ: ' + ready + ' website.'));
      return result;
    } catch (e) {
      setError(errText(e));
      setNotice('');
      return null;
    } finally {
      setBusy('');
    }
  };

  const syncConnectedSites = async (retryFailedOnly) => {
    if (gscConnection.needs_connect) {
      setError('Chưa kết nối Google Search Console.');
      setNotice('');
      return null;
    }
    if (gscConnection.needs_mapping) {
      setError('Chưa cấu hình đủ property Search Console. Đồng bộ 12 tháng đang khóa.');
      setNotice('');
      return null;
    }
    if (gscRun && gscRun.active) {
      setNotice('Đồng bộ đang chạy trên máy chủ. Đang theo dõi tiến độ hiện tại.');
      return gscRun;
    }
    setBusy(retryFailedOnly ? 'gsc-retry-failed' : 'gsc-sync-all');
    setNotice(retryFailedOnly ? 'Đang tạo lần thử lại phần lỗi…' : 'Đang tạo lần đồng bộ nền…');
    setError(null);
    setGscTechnical('');
    try {
      const started = retryFailedOnly ? await transport.gscRetryFailed() : await transport.gscSyncAll();
      setGscRun(started);
      setNotice((started && started.message) || 'Đã tạo lần đồng bộ nền.');
      return started;
    } catch (e) {
      const friendly = gscFriendlyError(e);
      setError(friendly);
      setGscTechnical(errText(e));
      setNotice('');
      try {
        const current = await transport.gscRunStatus();
        if (current && current.run_ref) setGscRun(current);
      } catch (pollError) {
        setGscTechnical(errText(pollError));
      }
      return null;
    } finally {
      setBusy('');
    }
  };

  const run = async (key, fn, ok) => {
    setBusy(key);
    setNotice('');
    setError(null);
    try {
      const result = await fn();
      if (ok) setNotice(typeof ok === 'function' ? ok(result) : ok);
      await load();
      return result;
    } catch (e) {
      setError(errText(e));
      return null;
    } finally {
      setBusy('');
    }
  };

  const ownerTotals = overview && overview.owner_totals;
  const gscBundle = (overview && overview.gsc) || {};
  const gscSites = gscBundle.all_sites || gscBundle.sites || [];
  const gscConnection = gscBundle.connection || {};
  const activeRun = gscRun || gscBundle.active_run || null;
  const syncLocked = !!(gscConnection.needs_connect || gscConnection.needs_mapping || (activeRun && activeRun.active));
  const retryVisible = !!(
    (activeRun && ['partial', 'error', 'stale'].includes(activeRun.status))
    || gscSites.some((site) => site.last_sync_status === 'error' || ((site.coverage && site.coverage.missing_days > 0) && site.daily && site.daily.present_days > 0))
  );

  useEffect(() => {
    const runRef = (gscRun && gscRun.run_ref) || (gscBundle.active_run && gscBundle.active_run.run_ref);
    const active = (gscRun && gscRun.active) || (gscBundle.active_run && gscBundle.active_run.active);
    if (!runRef || !active || !transport.gscRunStatus) return undefined;
    let stopped = false;
    let timer = null;
    const tick = async () => {
      try {
        const status = await transport.gscRunStatus(runRef);
        if (stopped) return;
        setGscRun(status);
        if (status && status.active) {
          timer = setTimeout(tick, 2000);
          return;
        }
        await load();
        if (status && status.status === 'ok') setNotice('Đồng bộ 12 tháng hoàn thành toàn bộ.');
        else if (status && status.status === 'partial') setNotice('Đồng bộ hoàn thành một phần. Có thể thử lại phần lỗi.');
        else if (status && status.status === 'stale') setError('Lần đồng bộ bị dừng giữa chừng. Dữ liệu đã lấy vẫn được giữ. Bấm Thử lại phần lỗi.');
        else if (status && status.status === 'error') setError(status.message || 'Đồng bộ thất bại. Có thể thử lại phần lỗi.');
      } catch (e) {
        if (stopped) return;
        setError(gscFriendlyError(e));
        setGscTechnical(errText(e));
        timer = setTimeout(tick, 4000);
      }
    };
    timer = setTimeout(tick, 500);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [transport, load, gscRun && gscRun.run_ref, gscRun && gscRun.active, gscBundle.active_run && gscBundle.active_run.run_ref, gscBundle.active_run && gscBundle.active_run.active]);
  const countedWriters = writers.filter((w) => w.counted);
  const currentPlan = plans.find((p) => p.plan_ref === selectedPlan) || null;
  const currentSession = sessions.find((s) => s.session_ref === selectedSession) || null;
  const weightSum = useMemo(() => Object.values(editWeights).reduce((a, b) => a + Number(b || 0), 0), [editWeights]);

  useEffect(() => {
    if (!currentSession) return;
    const next = {};
    (currentSession.allocations || []).forEach((row) => { next[row.site_id] = row.weight; });
    setEditWeights(next);
  }, [selectedSession]);

  if (error && !boot) {
    return <div className="card stack" data-planning="error"><h3>Planning</h3><div className="banner danger">{error}</div><button onClick={load}>Thử lại</button></div>;
  }
  if (!boot) return <div className="card" data-planning="loading">Đang tải Planning từ backend…</div>;
  if (boot.feature && boot.feature.enabled === false) {
    return (
      <div className="card stack" data-planning="disabled">
        <h3>Planning V2 đang tắt</h3>
        <p>Backend production chưa bật Planning V2.</p>
      </div>
    );
  }

  return (
    <div className="stack" data-planning="app">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2>Planning</h2>
          <div className="muted small">Theo Owner. Website đang chọn chỉ lọc hiển thị. Số tổng Owner không đổi khi lọc.</div>
        </div>
        <label>Tháng
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} data-field="month" />
        </label>
      </div>
      {error && <div className="banner danger" data-error="planning">{error}</div>}
      {notice && <div className="banner" data-notice="planning">{notice}</div>}
      {busy && <div className="muted small" data-loading="planning">Đang xử lý…</div>}
      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-tab={k}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && overview && (
        <div className="stack" data-panel="overview">
          <div className="card stack">
            <h3>Việc tiếp theo</h3>
            <div>{overview.next_action}</div>
          </div>
          <div className="card stack">
            <h3>Tổng Owner tháng {overview.month}</h3>
            {overview.capacity && overview.capacity.usage_available === false ? (
              <div className="banner danger">{overview.capacity.usage_error || 'Chưa xác định được capacity. Không giao bài.'}</div>
            ) : (
              <div>Capacity {ownerTotals.capacity} · đã dùng {ownerTotals.used} · còn {ownerTotals.remaining}</div>
            )}
            <div>NEW {ownerTotals.new_percent}% · REWRITE {ownerTotals.rewrite_percent}% · GSC sẵn sàng {ownerTotals.gsc_ready} · hoàn thành {ownerTotals.completion_rate == null ? '—' : ownerTotals.completion_rate + '%'}</div>
            <div className="muted small">Phiên {ownerTotals.sessions} · kế hoạch {ownerTotals.plans}. Lọc website: {overview.filtered.sessions} phiên / {overview.filtered.plans} kế hoạch.</div>
          </div>
          <div className="card stack">
            <h3>Phân bổ website</h3>
            {(overview.allocations || []).length === 0 && <div className="muted">Chưa có phiên đã duyệt.</div>}
            <table className="table">
              <thead><tr><th>Website</th><th>Tháng</th><th>Tỷ trọng</th><th>Target</th><th>NEW</th><th>REWRITE</th></tr></thead>
              <tbody>{(overview.allocations || []).map((a, i) => <tr key={i}><td>{siteLabel(sites, a.site_id)}</td><td>{a.month}</td><td>{a.weight}</td><td>{a.target}</td><td>{a.new}</td><td>{a.rewrite}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="card stack">
            <h3>GSC theo website</h3>
            <div className="muted small">Kết nối Google dùng trang Web. Đồng bộ 12 tháng chạy nền trên máy chủ. Không tự đồng bộ khi mở trang.</div>
            <div className="row">
              {gscConnection.needs_connect && (
                <button className="primary" disabled={!!busy} data-act="gsc-connect" onClick={() => run('gsc-open', () => transport.openGscPage(gscConnection.connect_path || '/seo/settings/api'), 'Đã mở trang kết nối Google Search Console trên trình duyệt.')}>Kết nối Google Search Console</button>
              )}
              <button disabled={!!busy} data-act="gsc-configure" onClick={() => configureMapping(gscConnection.configure_path)}>Cấu hình GSC</button>
              <button disabled={!!busy} data-act="gsc-recheck" onClick={() => recheckGsc()}>Kiểm tra kết nối</button>
              <button className="primary" disabled={!!busy || syncLocked} data-act="gsc-sync-all" onClick={() => syncConnectedSites(false)}>Đồng bộ 12 tháng</button>
              {retryVisible && <button disabled={!!busy || !!(activeRun && activeRun.active)} data-act="gsc-retry-failed" onClick={() => syncConnectedSites(true)}>Thử lại phần lỗi</button>}
            </div>
            {gscConnection.needs_mapping && <div className="banner danger">Chưa cấu hình đủ property Search Console. Đồng bộ 12 tháng đang khóa.</div>}
            {gscConnection.needs_connect && <div className="banner danger">Chưa cấp quyền Google Search Console. Cần kết nối trước khi đồng bộ.</div>}
            {busy === 'gsc-recheck' && <div className="muted small" data-loading="gsc-recheck">Đang kiểm tra lại kết nối…</div>}
            {busy === 'gsc-configure' && <div className="muted small" data-loading="gsc-configure">Đang mở cấu hình GSC…</div>}
            {gscConnection.needs_mapping && mappingPreview && (
              <div className="stack" data-panel="gsc-mapping">
                <div>{mappingPreview.message}</div>
                {(mappingPreview.sites || []).map((row) => (
                  <div key={row.site_id} className="row">
                    <span>{row.domain || siteLabel(sites, row.site_id)}</span>
                    <span className="muted small">{row.status_label}</span>
                    {row.status !== 'mapped' && (row.candidates || []).length > 0 && (
                      <select value={mappingChoice[row.site_id] || ''} onChange={(e) => setMappingChoice({ ...mappingChoice, [row.site_id]: e.target.value })}>
                        <option value="">Chọn property</option>
                        {row.candidates.map((property) => <option key={property} value={property}>{property}</option>)}
                      </select>
                    )}
                  </div>
                ))}
                <button className="primary" disabled={!!busy || !Object.values(mappingChoice).some(Boolean)} data-act="gsc-mapping-confirm" onClick={() => confirmMappings()}>Xác nhận mapping hàng loạt</button>
              </div>
            )}
            {activeRun && activeRun.progress && (
              <div className="stack" data-panel="gsc-progress">
                <div>{activeRun.status_label || activeRun.message}</div>
                <div className="muted small">
                  Website {activeRun.progress.success_sites || 0}/{(activeRun.progress.sites || []).length}
                  {' · '}khoảng {activeRun.progress.months_done || 0}/{activeRun.progress.months_total || 0}
                  {' · '}thành công {activeRun.progress.success_sites || 0}
                  {' · '}lỗi {activeRun.progress.error_sites || 0}
                  {' · '}chờ {activeRun.progress.pending_sites || 0}
                </div>
                <div style={{ height: 8, background: '#e5e7eb' }}>
                  <div style={{ height: 8, width: Math.max(0, Math.min(100, Math.round(((activeRun.progress.months_done || 0) / Math.max(1, activeRun.progress.months_total || 1)) * 100))) + '%', background: '#2563eb' }} />
                </div>
                <div className="muted small">
                  Đang xử lý: {activeRun.progress.current_site_id ? siteLabel(sites, activeRun.progress.current_site_id) : '—'}
                  {activeRun.progress.current_month ? ' · ' + activeRun.progress.current_month : ''}
                  {' · '}cập nhật {activeRun.heartbeat_at || '—'}
                </div>
              </div>
            )}
            {gscTechnical && (
              <details>
                <summary>Chi tiết kỹ thuật</summary>
                <div className="muted small">{gscTechnical}</div>
              </details>
            )}
            <table className="table">
              <thead><tr><th>Website</th><th>Dữ liệu</th><th>Clicks</th><th>Impr.</th><th>Ngày đã có số liệu</th><th>Ngày trống đã truy vấn</th><th>Ngày chưa đồng bộ</th></tr></thead>
              <tbody>
                {gscSites.map((s) => (
                  <tr key={s.site_id}>
                    <td>{siteLabel(sites, s.site_id)}</td>
                    <td>{s.blank ? 'Blank' : (s.coverage.status_label || s.coverage.status)}</td>
                    <td>{s.metrics.available ? s.metrics.clicks : (s.coverage.status === 'unsynced' ? 'chưa đồng bộ' : '—')}</td>
                    <td>{s.metrics.available ? s.metrics.impressions : '—'}</td>
                    <td>{s.coverage.present_days == null ? '—' : s.coverage.present_days}</td>
                    <td>{s.coverage.synced_empty_days == null ? '—' : s.coverage.synced_empty_days}</td>
                    <td>{s.coverage.missing_days == null ? '—' : s.coverage.missing_days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="chart" data-chart="gsc">
              {(overview.chart || []).map((row) => (
                <div key={row.site_id} className="row">
                  <span>{siteLabel(sites, row.site_id)}</span>
                  <span style={{ display: 'inline-block', height: 8, width: Math.max(4, Number(row.clicks || 0)), background: '#3b82f6' }} />
                  <span className="muted small">{row.clicks == null ? 'chưa có daily' : row.clicks + ' clicks'}</span>
                </div>
              ))}
            </div>
            {filter && (
              <div className="row">
                <input placeholder="Lý do Blank (site mới chưa dữ liệu)" value={blankReason} onChange={(e) => setBlankReason(e.target.value)} />
                <button disabled={!!busy || !blankReason.trim()} onClick={() => run('blank', () => transport.gscBlank(filter, blankReason), 'Đã đánh dấu Blank.')} data-act="gsc-blank">Đánh dấu Blank</button>
              </div>
            )}
          </div>
          <div className="card stack">
            <h3>Công suất Writer</h3>
            <ul>{writers.map((w) => <li key={w.id}>{w.name || ('Writer ' + w.id)} · capacity {w.capacity} · dùng {w.used == null ? 'không xác định' : w.used} · còn {w.remaining == null ? 'không xác định' : w.remaining}{w.counted ? '' : ' · không tính'}</li>)}</ul>
          </div>
          {settings && (
            <div className="card stack">
              <h3>Cài đặt NEW/REWRITE và công suất</h3>
              <div className="row">
                <label>NEW %<input type="number" value={settings.new_percent} onChange={(e) => setSettings({ ...settings, new_percent: Number(e.target.value), rewrite_percent: 100 - Number(e.target.value) })} /></label>
                <label>REWRITE %<input type="number" value={settings.rewrite_percent} onChange={(e) => setSettings({ ...settings, rewrite_percent: Number(e.target.value), new_percent: 100 - Number(e.target.value) })} /></label>
                <label>Project/người/tháng<input type="number" value={settings.projects_per_writer_month} onChange={(e) => setSettings({ ...settings, projects_per_writer_month: Number(e.target.value) })} /></label>
                <button className="primary" disabled={!!busy} onClick={() => run('settings', () => transport.saveSettings(settings), 'Đã lưu cài đặt.')} data-act="save-settings">Lưu</button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'master' && (
        <div className="stack" data-panel="master">
          <div className="card stack">
            <h3>Tạo phiên</h3>
            <div className="row">
              <label>Từ<input type="month" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} /></label>
              <label>Đến<input type="month" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} /></label>
              <button className="primary" disabled={!!busy} onClick={() => run('session', () => transport.createSession({ title: 'Kế hoạch ' + periodStart, period_start: periodStart, period_end: periodEnd }), 'Đã tạo phiên nháp.')} data-act="session-create">Tạo phiên</button>
            </div>
            <div className="row">
              <label>Phiên
                <select value={selectedSession} onChange={(e) => setSelectedSession(e.target.value)}>
                  <option value="">Chọn phiên</option>
                  {sessions.map((s) => <option key={s.session_ref} value={s.session_ref}>{s.title} · {s.status}</option>)}
                </select>
              </label>
              <button disabled={!!busy} onClick={() => run('analyze', async () => {
                const result = await transport.agentAnalyze({ provider: provider || '', siteId: filter, dataLanguage, sessionRef: selectedSession || null });
                setProposalPreview(result.proposal || result);
                return result;
              }, 'Đã có preview Agent. Chưa duyệt.')} data-act="agent-analyze">Agent phân tích</button>
              <button disabled={!!busy} onClick={() => transport.agentCancel()}>Hủy Agent</button>
              <button disabled={!!busy} onClick={() => run('manual', async () => { const p = await transport.agentManual(); setProposalPreview(p); return p; }, 'Đã tạo đề xuất thủ công.')} data-act="agent-manual">Đề xuất thủ công</button>
            </div>
            <div className="muted small">Provider hiện tại: {provider || 'chưa chọn — dùng đề xuất thủ công'}. {(providers || []).length ? '' : ''}</div>
          </div>
          {proposalPreview && (
            <div className="card stack" data-preview="agent">
              <h3>Preview proposal</h3>
              {(proposalPreview.sites || []).map((row) => (
                <div key={row.site_id} className="stack">
                  <b>{siteLabel(sites, row.site_id)}</b> · tỷ trọng {row.weight}
                  <div>Dữ kiện: {JSON.stringify(row.facts || { clicks: row.clicks, impressions: row.impressions })}</div>
                  <label>Nhận xét<textarea value={row.judgement || ''} onChange={(e) => setProposalPreview({ ...proposalPreview, sites: proposalPreview.sites.map((s) => s.site_id === row.site_id ? { ...s, judgement: e.target.value } : s) })} /></label>
                </div>
              ))}
              <button disabled={!selectedSession || !!busy} onClick={() => run('persist', () => transport.agentPersist(selectedSession, proposalPreview), 'Đã lưu proposal. Chưa duyệt.')}>Lưu proposal vào phiên</button>
            </div>
          )}
          {currentSession && (
            <div className="card stack">
              <h3>{currentSession.title} · {currentSession.status} · rev {currentSession.current_revision}</h3>
              <div>Hiện trạng GSC snapshot: {((currentSession.gsc_snapshot && currentSession.gsc_snapshot.sites) || []).length} website</div>
              {(currentSession.allocations || []).map((a) => (
                <label key={a.site_id + a.month}>{siteLabel(sites, a.site_id)} {a.month}
                  <input type="number" value={editWeights[a.site_id] ?? a.weight} onChange={(e) => setEditWeights({ ...editWeights, [a.site_id]: Number(e.target.value) })} />
                </label>
              ))}
              <div>Tổng tỷ trọng đang sửa: {weightSum}%</div>
              <button disabled={!!busy || Math.abs(weightSum - 100) > 0.05} onClick={() => run('revise', () => {
                const allocations = (currentSession.allocations || []).map((a) => {
                  const weight = Number(editWeights[a.site_id] ?? a.weight);
                  return { ...a, weight };
                });
                return transport.sessionRevise({ session_ref: currentSession.session_ref, allocations, reason: 'Owner chỉnh tỷ trọng' });
              }, 'Đã tạo revision.')}>Lưu revision</button>
              {currentSession.status !== 'approved' && <button className="primary" disabled={!!busy} onClick={() => run('approve', () => transport.approveSession(currentSession.session_ref, 'Owner duyệt'), 'Đã duyệt phiên.')} data-act="session-approve">Duyệt phiên</button>}
            </div>
          )}
          {sessions.map((s) => (
            <button key={s.session_ref} onClick={() => setSelectedSession(s.session_ref)}>{s.title} · {s.status}</button>
          ))}
        </div>
      )}

      {tab === 'content' && (
        <div className="stack" data-panel="content">
          <div className="row">
            <label>Phiên đã duyệt
              <select value={selectedSession} onChange={(e) => setSelectedSession(e.target.value)}>
                <option value="">Chọn phiên</option>
                {sessions.filter((s) => s.status === 'approved').map((s) => <option key={s.session_ref} value={s.session_ref}>{s.title}</option>)}
              </select>
            </label>
            <button disabled={!!busy || !selectedSession} onClick={() => run('plan-new', () => transport.createPlan({ session_ref: selectedSession, plan_group: 'new', title: 'NEW ' + month, site_ids: sites.map((s) => s.id) }), 'Đã tạo kế hoạch NEW.')} data-act="plan-new">Tạo kế hoạch NEW</button>
            <button disabled={!!busy || !selectedSession} onClick={() => run('plan-rw', () => transport.createPlan({ session_ref: selectedSession, plan_group: 'rewrite', title: 'REWRITE ' + month, site_ids: sites.map((s) => s.id) }), 'Đã tạo kế hoạch REWRITE.')} data-act="plan-rewrite">Tạo kế hoạch REWRITE</button>
          </div>
          <label>Kế hoạch
            <select value={selectedPlan} onChange={(e) => { setSelectedPlan(e.target.value); setCandidates(null); }}>
              <option value="">Chọn kế hoạch</option>
              {plans.map((p) => <option key={p.plan_ref} value={p.plan_ref}>{p.title || p.plan_ref} · {p.plan_group || 'legacy'}</option>)}
            </select>
          </label>
          {currentPlan && (
            <div className="card stack">
              <b>{currentPlan.title}</b> · NEW {currentPlan.groups.new.length} · REWRITE {currentPlan.groups.rewrite.length}
              <button disabled={!!busy} onClick={() => run('cand', async () => { const c = await transport.planCandidates(currentPlan.plan_ref, keywordQuery); setCandidates(c); return c; }, 'Đã tải candidate.')}>Tải candidate</button>
              {candidates && candidates.quota && (candidates.quota.short || []).length > 0 && (
                <div className="banner danger">Thiếu quota: {(candidates.quota.short || []).map((r) => siteLabel(sites, r.site_id) + ' ' + r.kind + ' thiếu ' + r.shortage).join('; ')}</div>
              )}
              {(candidates && candidates.items || []).map((c) => (
                <label key={(c.object_type || '') + c.object_id + c.site_id}>
                  <input type="checkbox" checked={selectedItems.includes((c.object_type || 'keyword') + ':' + c.object_id + ':' + c.site_id)} onChange={(e) => {
                    const key = (c.object_type || 'keyword') + ':' + c.object_id + ':' + c.site_id;
                    setSelectedItems(e.target.checked ? selectedItems.concat([key]) : selectedItems.filter((x) => x !== key));
                  }} />
                  {siteLabel(sites, c.site_id)} · {c.phrase || c.title}
                </label>
              ))}
              <button disabled={!!busy || !candidates} onClick={() => run('add-cand', () => {
                const items = (candidates.items || []).filter((c) => selectedItems.includes((c.object_type || 'keyword') + ':' + c.object_id + ':' + c.site_id)).map((c) => ({
                  site_id: c.site_id,
                  kind: currentPlan.plan_group || 'new',
                  object_type: c.object_type,
                  object_id: c.object_id,
                  proposal: { title: c.title || c.phrase, primary_keyword: c.phrase || c.focus_keyword || c.title },
                }));
                return transport.addItems(currentPlan.plan_ref, items);
              }, 'Đã thêm candidate đã chọn.')}>Thêm candidate đã chọn</button>
              <ul>{currentPlan.items.map((it) => (
                <li key={it.ref}>
                  {siteLabel(sites, it.site_id)} · {it.kind} · {(it.proposal && it.proposal.title) || it.ref} · {it.state}
                  {!it.approved_at && it.state !== 'transferred' && <button disabled={!!busy} onClick={() => run('approve-item', () => transport.approveItem(currentPlan.plan_ref, it.ref), 'Đã duyệt item.')}>Duyệt</button>}
                  {!it.task_id && <button disabled={!!busy} onClick={() => run('rm', () => transport.removeItem(currentPlan.plan_ref, it.ref), 'Đã gỡ item.')}>Gỡ</button>}
                  <button disabled={!!busy} onClick={() => run('edit', () => transport.saveProposal(currentPlan.plan_ref, it.ref, { ...(it.proposal || {}), title: ((it.proposal && it.proposal.title) || '') + '' }), 'Đã lưu proposal.')}>Sửa proposal</button>
                </li>
              ))}</ul>
              <button disabled={!!busy} onClick={() => run('bulk', () => transport.approveBulk(currentPlan.plan_ref, currentPlan.items.filter((it) => !it.approved_at).map((it) => it.ref)), 'Đã duyệt hàng loạt.')}>Duyệt hàng loạt</button>
              <div className="row">
                <input placeholder="URL liên kết bắt buộc" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
                <input placeholder="Lý do" value={linkReason} onChange={(e) => setLinkReason(e.target.value)} />
                <button disabled={!currentPlan.items[0] || !linkReason} onClick={() => run('link', () => transport.linkAttach({ plan_ref: currentPlan.plan_ref, item_ref: currentPlan.items[0].ref, target_url: linkUrl, reason: linkReason }), 'Đã gắn liên kết bắt buộc.')}>Gắn link item đầu</button>
              </div>
            </div>
          )}
          <div className="card stack">
            <h3>Kho Idea</h3>
            <label>Website
              <select value={pickSite} onChange={(e) => setPickSite(e.target.value)}>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.domain}</option>)}
              </select>
            </label>
            <div className="row">
              <input placeholder="Tìm keyword" value={keywordQuery} onChange={(e) => setKeywordQuery(e.target.value)} />
              <button disabled={!pickSite} onClick={() => run('kw', async () => { const r = await transport.keywordSearch(Number(pickSite), keywordQuery); setKeywordHits(r.items || []); return r; })}>Tìm keyword</button>
            </div>
            {keywordHits.map((k) => (
              <button key={k.object_id} disabled={!pickSite} onClick={() => run('intake', () => transport.ideasIntake(Number(pickSite), [{ keyword_id: k.object_id, phrase: k.phrase }]), 'Đã đưa keyword vào kho Idea.')}>{k.phrase}</button>
            ))}
            <div className="row">
              <input placeholder="Idea thủ công, mỗi dòng một ý" value={ideaText} onChange={(e) => setIdeaText(e.target.value)} />
              <button disabled={!pickSite || !ideaText.trim()} onClick={() => run('idea-add', () => transport.addIdeas(Number(pickSite), ideaText.split('\n').map((line) => ({ seed_text: line.trim() })).filter((x) => x.seed_text)), 'Đã thêm Idea.')}>Thêm Idea</button>
            </div>
            {!ideas || ideas.available === false ? <div className="muted">Kho Idea chưa sẵn sàng.</div> : (ideas.items || []).map((idea, idx) => (
              <label key={idx}>
                <input type="checkbox" checked={selectedIdeas.includes(idx)} onChange={(e) => setSelectedIdeas(e.target.checked ? selectedIdeas.concat([idx]) : selectedIdeas.filter((x) => x !== idx))} />
                {siteLabel(sites, idea.site_id)} · {idea.seed_text} · DNA {(idea.dna || []).join(', ')}
              </label>
            ))}
            <button disabled={!!busy || !selectedPlan || selectedIdeas.length === 0} onClick={() => run('gen', () => transport.ideasGenerate({ plan_ref: selectedPlan, target_site_id: Number(pickSite), site_id: Number(pickSite), ideas: selectedIdeas.map((i) => ideas.items[i]), write: true }), 'Đã Generate Ideas vào Plan Item, không tạo Draft.')}>Generate Ideas vào kế hoạch</button>
            <button disabled={!!busy || !provider} onClick={() => run('agent-ideas', () => transport.agentIdeas({ provider, siteId: Number(pickSite), dataLanguage, planRef: selectedPlan, ideas: selectedIdeas.map((i) => ideas.items[i]) }), 'Agent đã trả Ideas. Owner xem rồi lưu.')}>Agent Generate Ideas</button>
          </div>
          <div className="card stack">
            <h3>Tìm bài REWRITE</h3>
            <div className="row">
              <input value={articleQuery} onChange={(e) => setArticleQuery(e.target.value)} placeholder="Tìm bài" />
              <button disabled={!pickSite} onClick={() => run('art', async () => { const r = await transport.articleSearch(Number(pickSite), articleQuery); setArticleHits(r.items || []); return r; })}>Tìm bài</button>
            </div>
            {articleHits.map((a) => <div key={a.object_id}>{a.title}</div>)}
            {(catalog && catalog.topics || []).map((t) => <div key={t.id}>{siteLabel(sites, t.site_id)} · {t.name}</div>)}
          </div>
        </div>
      )}

      {tab === 'schedule' && (
        <div className="stack" data-panel="schedule">
          <div className="card stack">
            <h3>Giao trực tiếp vào Content Project</h3>
            <label>Tháng<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
            <label>Kế hoạch
              <select value={selectedPlan} onChange={(e) => setSelectedPlan(e.target.value)}>
                <option value="">Chọn kế hoạch</option>
                {plans.map((p) => <option key={p.plan_ref} value={p.plan_ref}>{p.title || p.plan_ref}</option>)}
              </select>
            </label>
            <div>Writer khả dụng</div>
            {countedWriters.map((w) => (
              <label key={w.id}>
                <input type="checkbox" checked={selectedWriters.includes(w.id)} onChange={(e) => setSelectedWriters(e.target.checked ? selectedWriters.concat([w.id]) : selectedWriters.filter((id) => id !== w.id))} />
                {w.name || ('Writer ' + w.id)} · còn {w.remaining}
              </label>
            ))}
            {overview && overview.capacity && overview.capacity.confirm_blocked && <div className="banner danger">Capacity chưa xác định. Không xác nhận giao bài.</div>}
            <div className="row">
              <button disabled={!!busy || !selectedPlan || selectedWriters.length === 0} onClick={() => run('preview', async () => { const p = await transport.executionPreview(selectedPlan, month, selectedWriters); setPreview(p); return p; }, 'Đã tạo preview.')} data-act="exec-preview">Xem trước</button>
              <button className="primary" disabled={!!busy || !preview || (overview && overview.capacity && overview.capacity.confirm_blocked)} onClick={() => run('confirm', async () => { const r = await transport.executionConfirm(selectedPlan, month, selectedWriters, preview.preview_hash); setLastProjects(r.project_ids || []); return r; }, (r) => 'Đã giao ' + ((r.created && r.created.length) || 0) + ' bài.')} data-act="exec-confirm">Xác nhận giao bài</button>
            </div>
            {preview && (
              <div>
                <div>Giao được {preview.assigned.length} · loại {preview.rejected.length}</div>
                <ul>{preview.assigned.map((a) => <li key={a.item_id}>{a.title} → {siteLabel(sites, a.site_id)} · writer {a.writer_id} · {a.kind}</li>)}</ul>
                <ul>{preview.rejected.map((a) => <li key={a.item_id}>loại {a.ref}: {a.reason}</li>)}</ul>
                {preview.rejected.some((r) => r.reason === 'capacity_exhausted') && <div className="banner danger">Thiếu capacity Writer.</div>}
              </div>
            )}
            {lastProjects.length > 0 && (
              <button onClick={() => onOpenProjects && onOpenProjects(lastProjects)}>Mở Content Project kết quả</button>
            )}
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="stack" data-panel="history">
          <div className="card stack">
            <h3>Tiến độ sản xuất</h3>
            <div>{history && history.progress ? ('Hoàn thành ' + history.progress.completed + ' / ' + history.progress.assigned_or_done + ' · ' + history.progress.completion_rate + '%') : 'Chưa có số liệu archive.'}</div>
          </div>
          <div className="card stack">
            <h3>Phiên cũ</h3>
            {sessions.map((s) => <div key={s.session_ref}>{s.title} · {s.period_start} → {s.period_end} · {s.status}</div>)}
            <label>Kỳ trước
              <select value={compareLeft} onChange={(e) => setCompareLeft(e.target.value)}>
                <option value="">Chọn phiên</option>
                {sessions.map((s) => <option key={s.session_ref} value={s.session_ref}>{s.title}</option>)}
              </select>
            </label>
            <label>Kỳ này
              <select value={compareRight} onChange={(e) => setCompareRight(e.target.value)}>
                <option value="">Chọn phiên</option>
                {sessions.map((s) => <option key={'r' + s.session_ref} value={s.session_ref}>{s.title}</option>)}
              </select>
            </label>
            <button disabled={!compareLeft || !compareRight} onClick={() => run('compare', async () => { const r = await transport.compare(compareLeft, compareRight); setCompareResult(r); return r; }, 'Đã so sánh snapshot.')}>So sánh</button>
            {compareResult && (
              <div>
                <div>KPI clicks {compareResult.kpi && compareResult.kpi.left_clicks} → {compareResult.kpi && compareResult.kpi.right_clicks}</div>
                <div>Tiến độ trái {compareResult.production && compareResult.production.left && compareResult.production.left.completion_rate}% · phải {compareResult.production && compareResult.production.right && compareResult.production.right.completion_rate}%</div>
                {(compareResult.weight_delta || []).map((row, i) => <div key={i}>{siteLabel(sites, row.site_id)} tỷ trọng {row.left_weight} → {row.right_weight}</div>)}
                {(compareResult.site_metrics || []).map((row) => <div key={row.site_id}>{siteLabel(sites, row.site_id)}: {row.note}</div>)}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
