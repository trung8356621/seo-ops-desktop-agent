import React, { useCallback, useEffect, useState } from 'react';
import { Chart } from '../output/Chart';
import { fmt } from '../output/format';
import { summarizeSeoIntelligence, siteBadge, blankEligible, fmtDay, shortNum, queryBadge, siteTotals } from './seo-intelligence.mjs';
import { errText, fmtTime, ageSeconds, siteLabel, monthLabel, num, Bar } from './shared';
import { MasterPlanTab } from './MasterPlanTab';
import { StandalonePlansTab } from './StandalonePlansTab';
import { ScheduleTab } from './ScheduleTab';
import { HistoryTab } from './HistoryTab';

// Kế hoạch tổng quan holds the Owner-wide session and its child plans; Kế hoạch lẻ holds standalone plans only.
const TABS = [
  ['overview', 'Tổng quan'],
  ['master', 'Kế hoạch tổng quan'],
  ['content', 'Kế hoạch lẻ'],
  ['schedule', 'Lịch triển khai'],
  ['history', 'Lịch sử'],
];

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

const POLL_MAX_FAILURES = 8;

/** Owner-wide monthly bars from the backend read model. No sample data: empty and error states instead. */
function MonthlyChart({ rows, metric, failed }) {
  if (failed) return <div className="chart-empty" data-state="error">Không đọc được số liệu theo tháng. Bảng website bên dưới vẫn dùng được.</div>;
  const data = Array.isArray(rows) ? rows : [];
  if (data.length === 0 || data.every((r) => !Number(r[metric] || 0))) {
    return <div className="chart-empty" data-state="empty">Chưa có số liệu theo tháng. Đồng bộ 12 tháng để lấy dữ liệu.</div>;
  }
  const max = Math.max(1, ...data.map((r) => Number(r[metric] || 0)));
  const W = 640; const H = 190; const padL = 46; const top = 10;
  const bw = (W - padL - 6) / data.length;
  const color = metric === 'clicks' ? '#4f6bed' : '#18a999';
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H + 24}`} role="img" aria-label={'Hiệu suất theo tháng: ' + metric}>
        {[0, 0.5, 1].map((t) => {
          const y = H - t * (H - top);
          return <g key={t}><line x1={padL} x2={W - 4} y1={y} y2={y} className="grid" /><text x={padL - 6} y={y + 3} className="axis" textAnchor="end">{shortNum(max * t)}</text></g>;
        })}
        {data.map((r, i) => {
          const v = Number(r[metric] || 0);
          const h = (v / max) * (H - top);
          const x = padL + i * bw + bw * 0.16;
          const [yy, mm] = String(r.month).split('-');
          return (
            <g key={r.month}>
              <rect x={x} y={H - h} width={bw * 0.68} height={Math.max(h, v > 0 ? 1 : 0)} rx="3" fill={color}>
                <title>{`Tháng ${mm}/${yy}: ${fmt(Number(r.clicks || 0))} clicks · ${fmt(Number(r.impressions || 0))} impressions`}</title>
              </rect>
              <text x={x + bw * 0.34} y={H + 15} className="axis" textAnchor="middle">{mm + '/' + String(yy).slice(2)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}


const PHASE_LABEL = {
  none: 'Chưa có kế hoạch tổng quan',
  analyzing: 'Đang phân tích',
  review: 'Chờ Owner duyệt',
  deploying: 'Đang triển khai',
  unknown: 'Chưa đọc được trạng thái',
};

/** Tổng quan: current plan lifecycle and one primary CTA. Capacity comes from one snapshot, never summed twice. */
function LifecycleCard({ life, onGo, onGoPrepare }) {
  if (!life) return null;
  const cap = life.capacity || {};
  const ctaKey = (life.cta && life.cta.key) || 'create';
  return (
    <section className="card stack" data-panel="lifecycle">
      <div className="row between">
        <div>
          <h3>Kế hoạch tháng {monthLabel(cap.month)}</h3>
          <div className="muted small">{life.session ? life.session.title + ' · ' + monthLabel(life.session.period_start) + ' – ' + monthLabel(life.session.period_end) : 'Chưa có phiên đang hoạt động.'}</div>
        </div>
        <span className={'pill ' + (life.phase === 'deploying' ? 'pill-ok' : life.phase === 'none' ? '' : 'pill-partial')} data-field="lifecycle-phase">{PHASE_LABEL[life.phase] || life.phase}</span>
      </div>
      {life.error && <div className="banner danger">{life.error}</div>}
      <div className="pl-facts">
        <div><span className="muted small">Tổng năng lực tháng</span><b>{cap.usage_available === false ? '—' : num(cap.total)}</b></div>
        <div><span className="muted small">Đã giao</span><b>{cap.usage_available === false ? '—' : num(cap.used)}</b></div>
        <div><span className="muted small">Còn khả dụng</span><b>{cap.usage_available === false ? '—' : num(cap.remaining)}</b>{cap.reserved_for_sessions > 0 && <span className="muted small">{cap.reserved_for_sessions} bài dành cho kế hoạch đã duyệt</span>}</div>
        <div><span className="muted small">Nhân sự khả dụng</span><b>{cap.writers ?? '—'}</b></div>
        {life.phase === 'analyzing' && <div><span className="muted small">Tiến độ phân tích</span><b>{life.steps_done}/{life.steps_total} bước</b></div>}
        {(life.phase === 'deploying' || life.phase === 'review') && <div><span className="muted small">Kế hoạch hiện tại</span><b>{life.phase === 'deploying' ? num(life.completed) + '/' + num(life.target) + ' bài' : num(life.target) + ' bài chờ duyệt'}</b></div>}
      </div>
      {life.phase === 'deploying' && <Bar value={life.completed} total={life.target} />}
      {cap.usage_available === false && <div className="banner danger">{cap.usage_error || 'Chưa xác định được năng lực. Không giao bài.'}</div>}
      {life.prepare && life.prepare.ready === false && life.phase === 'none' && (
        <div className="banner warn small" data-state="prepare-required">
          <b>{life.prepare.title || 'Chưa sẵn sàng lập kế hoạch'}</b> · {life.prepare.message}
          {(life.prepare.affected_domains || []).length > 0 && <div>Website cần xử lý: {life.prepare.affected_domains.join(', ')}</div>}
        </div>
      )}
      <div className="row" data-panel="next-action">
        <b>Việc tiếp theo:</b>
        <button className="primary" data-act={'lifecycle-' + ctaKey} onClick={() => (ctaKey === 'prepare' && onGoPrepare ? onGoPrepare(life.cta.step || 'prepare', life.cta.site_id || null) : onGo('master'))}>{(life.cta && life.cta.label) || 'Tạo kế hoạch tổng quan'}</button>
      </div>
    </section>
  );
}


/**
 * Portable Planning UI. Transport is injected. No Node, fs, preload, or Laravel fetch.
 * Database IDs stay internal. Owner picks website, keyword, article, topic, writer, session, plan.
 */
export function PlanningApp({ transport, siteId, monthDefault, provider, providers, setProvider, dataLanguage, onOpenProjects, onGoPrepare }) {
  const [tab, setTab] = useState('overview');
  const [openRef, setOpenRef] = useState(null);
  const [month, setMonth] = useState(monthDefault || new Date().toISOString().slice(0, 7));
  const [boot, setBoot] = useState(null);
  const [overview, setOverview] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('');
  const [settings, setSettings] = useState(null);
  const [notice, setNotice] = useState('');
  const [blankReason, setBlankReason] = useState('');
  const [mappingPreview, setMappingPreview] = useState(null);
  const [mappingChoice, setMappingChoice] = useState({});
  const [gscRun, setGscRun] = useState(null);
  const [gscTechnical, setGscTechnical] = useState('');
  const [chartMetric, setChartMetric] = useState('clicks');
  const [blankSite, setBlankSite] = useState(null);
  const [showGscConfig, setShowGscConfig] = useState(false);
  // Polling health is separate from the backend run: a failed poll never means the job failed.
  const [gscPoll, setGscPoll] = useState({ failures: 0, lastOkAt: null, lastError: '', stopped: false, nonce: 0 });
  const [masterKey, setMasterKey] = useState(0);

  const filter = siteId || null;
  const sites = (boot && boot.sites) || (catalog && catalog.sites) || [];

  const load = useCallback(async () => {
    setError(null);
    try {
      const b = await transport.bootstrap(filter);
      setBoot(b);
      if (b && b.feature && b.feature.enabled === false) return;
      const [ov, st, cat] = await Promise.all([
        transport.overview(filter, month),
        transport.settings(month),
        transport.catalog(month),
      ]);
      setOverview(ov);
      setSettings(st);
      setCatalog(cat);
    } catch (e) {
      setError(errText(e));
    }
  }, [transport, filter, month]);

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

  const configureGsc = async () => {
    if (gscConnection.needs_connect) {
      return run('gsc-open', () => transport.openGscPage(gscConnection.connect_path || '/seo/settings/api'), 'Đã mở trang kết nối Google Search Console trên trình duyệt.');
    }
    setShowGscConfig(true);
    return recheckGsc();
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
    if (gscRun && gscRun.active && !gscPoll.failures) {
      setNotice('Đồng bộ đang chạy trên máy chủ. Đang theo dõi tiến độ hiện tại.');
      return gscRun;
    }
    setBusy(retryFailedOnly ? 'gsc-retry-failed' : 'gsc-sync-all');
    setNotice(retryFailedOnly ? 'Đang tạo lần thử lại phần lỗi…' : 'Đang tạo lần đồng bộ nền…');
    setError(null);
    setGscTechnical('');
    try {
      // Backend returns the run already in progress instead of creating a duplicate.
      const started = retryFailedOnly ? await transport.gscRetryFailed() : await transport.gscSyncAll();
      setGscRun(started);
      setGscPoll((p) => ({ failures: 0, lastOkAt: new Date().toISOString(), lastError: '', stopped: false, nonce: p.nonce + 1 }));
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

  const gscBundle = (overview && overview.gsc) || {};
  const gscSites = gscBundle.all_sites || gscBundle.sites || [];
  const gscConnection = gscBundle.connection || {};
  const activeRun = gscRun || gscBundle.active_run || null;
  const runActive = !!(activeRun && activeRun.active);
  const pollLost = gscPoll.failures > 0;
  // While polling is lost the real backend state is unknown; buttons stay usable because the backend dedups runs.
  const runLocks = runActive && !pollLost;
  const syncLocked = !!(gscConnection.needs_connect || gscConnection.needs_mapping || runLocks);
  const retryAvailable = !!(
    (activeRun && (activeRun.retryable || ['partial', 'error', 'stale'].includes(activeRun.status)))
    || (gscBundle.retry_available === true)
    || (gscBundle.retry_available === undefined && gscSites.some((site) => site.last_sync_status === 'error'))
  );
  const retryDisabled = !!busy || runLocks || !retryAvailable || !!(gscConnection.needs_connect || gscConnection.needs_mapping);

  // Reopen or reload: read the current run from the backend once. Never starts a sync.
  useEffect(() => {
    if (!transport.gscRunStatus) return undefined;
    let cancelled = false;
    transport.gscRunStatus().then((status) => {
      if (!cancelled && status && status.run_ref) setGscRun(status);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [transport]);

  const runRefToWatch = (gscRun && gscRun.run_ref) || (gscBundle.active_run && gscBundle.active_run.run_ref);
  const runActiveToWatch = !!((gscRun && gscRun.active) || (!gscRun && gscBundle.active_run && gscBundle.active_run.active));

  useEffect(() => {
    if (!runRefToWatch || !runActiveToWatch || !transport.gscRunStatus || gscPoll.stopped) return undefined;
    let stopped = false;
    let timer = null;
    let failures = 0;
    const tick = async () => {
      try {
        const status = await transport.gscRunStatus(runRefToWatch);
        if (stopped) return;
        failures = 0;
        setGscRun(status);
        setGscPoll((p) => ({ ...p, failures: 0, lastOkAt: new Date().toISOString(), lastError: '', stopped: false }));
        if (status && status.active) {
          timer = setTimeout(tick, 2000);
          return;
        }
        await load();
        if (status && status.status === 'ok') setNotice('Đồng bộ 12 tháng hoàn thành toàn bộ.');
        else if (status && status.status === 'partial') setNotice('Đồng bộ hoàn thành một phần. Bấm Thử lại phần lỗi để lấy phần còn thiếu.');
        else if (status && status.status === 'stale') setError('Lần đồng bộ bị dừng giữa chừng. Dữ liệu đã lấy vẫn được giữ. Bấm Thử lại phần lỗi.');
        else if (status && status.status === 'error') setError(status.message || 'Đồng bộ thất bại. Dữ liệu đã lấy vẫn được giữ. Bấm Thử lại phần lỗi.');
      } catch (e) {
        if (stopped) return;
        failures += 1;
        const giveUp = failures >= POLL_MAX_FAILURES;
        setGscPoll((p) => ({ ...p, failures, lastError: errText(e), stopped: giveUp }));
        if (!giveUp) timer = setTimeout(tick, Math.min(30000, 2000 * (2 ** Math.min(failures, 4))));
      }
    };
    timer = setTimeout(tick, 500);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [transport, load, runRefToWatch, runActiveToWatch, gscPoll.stopped, gscPoll.nonce]);

  const recheckProgress = async () => {
    setGscPoll((p) => ({ ...p, stopped: false, nonce: p.nonce + 1 }));
    try {
      const status = await transport.gscRunStatus(runRefToWatch || undefined);
      if (status && status.run_ref) setGscRun(status);
      setGscPoll((p) => ({ ...p, failures: 0, lastOkAt: new Date().toISOString(), lastError: '', stopped: false }));
      if (status && !status.active) await load();
    } catch (e) {
      setGscPoll((p) => ({ ...p, failures: p.failures + 1, lastError: errText(e), stopped: true }));
    }
  };

  const runProgress = (activeRun && activeRun.progress) || null;
  const runSites = (runProgress && runProgress.sites) || [];
  const currentRunSite = runProgress && runProgress.current_site_id
    ? runSites.find((row) => Number(row.site_id) === Number(runProgress.current_site_id))
    : (runSites.find((row) => row.status === 'running') || null);
  const heartbeatAge = activeRun ? ageSeconds(activeRun.heartbeat_at) : null;
  const staleAfter = (activeRun && activeRun.stale_after_seconds) || 360;
  const gscWindow = gscBundle.window || {};
  const intel = summarizeSeoIntelligence(gscBundle, (id) => siteLabel(sites, id));
  const rowLimit = intel.rowLimit;
  const syncDetailsOpen = !!(runActive || pollLost || (activeRun && ['error', 'partial', 'stale'].includes(activeRun.status)));

  const runTechnical = [
    activeRun && activeRun.technical_error,
    ...runSites.filter((row) => row.technical_error).map((row) => siteLabel(sites, row.site_id) + ': ' + row.technical_error),
    gscPoll.lastError && ('Theo dõi tiến độ: ' + gscPoll.lastError),
    gscTechnical,
  ].filter(Boolean);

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
      </div>
      {error && <div className="banner danger" data-error="planning">{error}</div>}
      {notice && <div className="banner" data-notice="planning">{notice}</div>}
      {busy && <div className="muted small" data-loading="planning">Đang xử lý…</div>}
      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-tab={k}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && !overview && (
        <div className="card" data-state="loading">Đang tải SEO Intelligence…</div>
      )}

      {tab === 'overview' && overview && (
        <div className="stack si" data-panel="overview">
          <section className="card si-head" data-panel="seo-intelligence">
            <div className="row between">
              <div>
                <div className="row">
                  <h2>SEO Intelligence</h2>
                  <span className={'pill ' + (intel.syncedSites === intel.eligibleSites && intel.eligibleSites > 0 ? 'pill-ok' : 'pill-partial')} data-badge="synced-sites">
                    Đã đồng bộ {intel.syncedSites}/{intel.eligibleSites} website
                  </span>
                  {runActive && <span className="pill" data-badge="sync-running">Đang đồng bộ {runProgress ? (runProgress.months_done || 0) + '/' + (runProgress.months_total || 0) : ''}</span>}
                  {pollLost && <span className="pill pill-partial" data-badge="poll-lost">Mất kết nối theo dõi</span>}
                </div>
                <div className="muted small" data-field="si-scope">
                  Toàn bộ website của Owner · 12 tháng: {fmtDay(gscWindow.start)} – {fmtDay(gscWindow.end)}
                  {' · '}Dữ liệu cập nhật {fmtTime(gscBundle.last_data_update_at)}
                </div>
              </div>
              <div className="row">
                <button disabled={!!busy} data-act="gsc-configure" title={gscConnection.needs_connect ? 'Kết nối Google Search Console' : 'Kiểm tra kết nối, mapping property và website Blank'} onClick={() => configureGsc()}>Cấu hình GSC</button>
                <button className="primary" disabled={!!busy || syncLocked} data-act="gsc-sync-all" title={runLocks ? 'Đồng bộ đang chạy trên máy chủ' : 'Chỉ lấy các tháng còn thiếu'} onClick={() => syncConnectedSites(false)}>Đồng bộ 12 tháng</button>
                <button disabled={retryDisabled} data-act="gsc-retry-failed" title={retryAvailable ? 'Chỉ lấy các tháng còn thiếu hoặc lỗi' : 'Không có phần lỗi hoặc phần thiếu'} onClick={() => syncConnectedSites(true)}>Thử lại phần lỗi</button>
              </div>
            </div>
            {gscConnection.needs_connect && <div className="banner danger">Chưa cấp quyền Google Search Console. Bấm Cấu hình GSC để kết nối.</div>}
            {gscConnection.needs_mapping && <div className="banner danger">Chưa cấu hình đủ property Search Console. Đồng bộ 12 tháng đang khóa.</div>}
            {(busy === 'gsc-recheck' || busy === 'gsc-configure') && <div className="muted small" data-loading="gsc-configure">Đang kiểm tra cấu hình GSC…</div>}
            {mappingPreview && (gscConnection.needs_mapping || showGscConfig) && (
              <div className="stack si-config" data-panel="gsc-mapping">
                <div className="muted small">{mappingPreview.message}</div>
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
                <div className="row">
                  {gscConnection.needs_mapping && <button className="primary" disabled={!!busy || !Object.values(mappingChoice).some(Boolean)} data-act="gsc-mapping-confirm" onClick={() => confirmMappings()}>Xác nhận mapping hàng loạt</button>}
                  <button disabled={!!busy} data-act="gsc-configure-web" onClick={() => configureMapping(gscConnection.configure_path)}>Mở trang cấu hình trên Web</button>
                  {!gscConnection.needs_mapping && <button className="link" onClick={() => setShowGscConfig(false)}>Đóng</button>}
                </div>
              </div>
            )}
          </section>

          <div className="si-kpis" data-panel="kpis">
            <div className="card si-kpi" data-kpi="clicks">
              <div className="muted small">Clicks</div>
              <div className="si-kpi-val">{intel.hasMetrics ? fmt(intel.clicks) : '—'}</div>
              <div className="muted small" data-kpi-source={intel.metricSource}>{intel.metricNote}</div>
            </div>
            <div className="card si-kpi" data-kpi="impressions">
              <div className="muted small">Impressions</div>
              <div className="si-kpi-val">{intel.hasMetrics ? fmt(intel.impressions) : '—'}</div>
              <div className="muted small">{intel.impressionsNote}</div>
            </div>
            <div className="card si-kpi" data-kpi="ready-sites">
              <div className="muted small">Website sẵn sàng</div>
              <div className="si-kpi-val">{intel.readySites}/{intel.eligibleSites}</div>
              <div className="muted small">{intel.blankSites > 0 ? intel.blankSites + ' website Blank không tính' : 'Đủ dữ liệu 12 tháng'}</div>
            </div>
            <div className="card si-kpi" data-kpi="time-coverage">
              <div className="muted small">Độ phủ thời gian</div>
              <div className="si-kpi-val">{intel.coverage == null ? '—' : fmt(intel.coverage, 'percent')}</div>
              <div className="muted small" title="Time coverage: ngày có số liệu cộng ngày đã truy vấn nhưng Google không trả dòng. Không phản ánh độ đầy đủ của keyword hoặc page.">Ngày có số liệu + ngày đã truy vấn không có dòng</div>
              {intel.hasCollection && <div className="muted small" data-field="query-coverage" title="Query coverage: số website đã đọc hết mọi trang Google trả về cho từng ngày trong 12 tháng. Google vẫn ẩn truy vấn ẩn danh.">Query coverage: {intel.paginatedSites}/{intel.eligibleSites} website đã phân trang</div>}
            </div>
          </div>

          {intel.qualityWarning && <div className="banner warn small" data-warning="data-quality">{intel.qualityWarning}</div>}

          <div className="si-charts">
            <div className="card" data-chart="gsc-monthly">
              <div className="row between">
                <h3>Hiệu suất theo tháng{intel.metricSource !== 'website_performance' ? ' · tạm tính từ truy vấn' : ''}</h3>
                <div className="si-toggle" role="group" aria-label="Chỉ số biểu đồ">
                  <button className={chartMetric === 'clicks' ? 'on' : ''} data-act="chart-clicks" onClick={() => setChartMetric('clicks')}>Clicks</button>
                  <button className={chartMetric === 'impressions' ? 'on' : ''} data-act="chart-impressions" onClick={() => setChartMetric('impressions')}>Impressions</button>
                </div>
              </div>
              <MonthlyChart rows={gscBundle.monthly} metric={chartMetric} failed={gscBundle.monthly_error === true} />
              {intel.monthly.length > 0 && !intel.monthlyFailed && <div className="muted small">Toàn cụm. Tháng đầu và tháng cuối chỉ tính các ngày trong khoảng {fmtDay(gscWindow.start)} – {fmtDay(gscWindow.end)}. Di chuột lên cột để xem số liệu.</div>}
            </div>
            <div className="card" data-chart="gsc-sites">
              <h3>Clicks theo website</h3>
              {intel.siteBars.length === 0 || !intel.hasMetrics
                ? <div className="chart-empty" data-state="empty">Chưa có số liệu clicks để so sánh website.</div>
                : <Chart block={{ chart: 'horizontal_bar', unit: 'clicks', series: [{ name: 'Clicks', data: intel.siteBars }] }} />}
            </div>
          </div>

          <div className="card" data-panel="site-performance">
            <h3>Hiệu suất website</h3>
            <div className="table-wrap">
              <table className="dt">
                <thead><tr><th>Website</th><th>Clicks</th><th>Impressions</th><th>Ngày có dữ liệu</th><th>Ngày trống đã truy vấn</th><th>Ngày chưa đồng bộ</th><th>Trạng thái</th></tr></thead>
                <tbody>
                  {intel.rows.map((s) => {
                    const badge = siteBadge(s, runActive && runProgress && Number(runProgress.current_site_id) === Number(s.site_id));
                    return (
                      <React.Fragment key={s.site_id}>
                        <tr>
                          <td>{siteLabel(sites, s.site_id)}</td>
                          <td className="num" title={siteTotals(s).source === 'website_performance' ? 'Website Performance' : 'Tổng dòng truy vấn đã thu thập'}>{siteTotals(s).available ? fmt(siteTotals(s).clicks) : '—'}</td>
                          <td className="num">{siteTotals(s).available ? fmt(siteTotals(s).impressions) : '—'}</td>
                          <td className="num">{s.coverage.present_days == null ? '—' : fmt(s.coverage.present_days)}</td>
                          <td className="num">{s.coverage.synced_empty_days == null ? '—' : fmt(s.coverage.synced_empty_days)}</td>
                          <td className="num">{s.coverage.missing_days == null ? '—' : fmt(s.coverage.missing_days)}</td>
                          <td>
                            <span className={'pill ' + badge.cls} title={s.coverage.status_label || ''}>{badge.label}</span>
                            {queryBadge(s)
                              ? <span className={'pill si-pill-gap ' + queryBadge(s).cls} title={queryBadge(s).title} data-badge="query-coverage">{queryBadge(s).label}</span>
                              : ((s.row_capped_months || []).length > 0 && <span className="pill pill-partial si-pill-gap" title={'Chạm giới hạn ' + fmt(rowLimit) + ' dòng/tháng: ' + s.row_capped_months.join(', ')}>Giới hạn dòng · {s.row_capped_months.length} tháng</span>)}
                            {blankEligible(s) && <button className="link" data-act="gsc-blank-open" onClick={() => { setBlankSite(blankSite === s.site_id ? null : s.site_id); setBlankReason(''); }}>Đánh dấu Blank</button>}
                          </td>
                        </tr>
                        {blankSite === s.site_id && (
                          <tr>
                            <td colSpan={7}>
                              <div className="row">
                                <span className="muted small">Website mới chưa có dữ liệu GSC sẽ không chặn kế hoạch cụm.</span>
                                <input placeholder="Lý do Blank" value={blankReason} onChange={(e) => setBlankReason(e.target.value)} data-field="blank-reason" />
                                <button disabled={!!busy || !blankReason.trim()} onClick={() => run('blank', () => transport.gscBlank(s.site_id, blankReason), 'Đã đánh dấu Blank.').then(() => setBlankSite(null))} data-act="gsc-blank">Xác nhận Blank</button>
                                <button className="link" onClick={() => setBlankSite(null)}>Hủy</button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                  {intel.rows.length === 0 && <tr><td colSpan={7} className="muted">Chưa có website thuộc Owner.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <LifecycleCard life={overview.lifecycle} onGo={(t) => { setOpenRef(null); setTab(t); setMasterKey((k) => k + 1); }} onGoPrepare={onGoPrepare} />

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

          <details className="card si-sync" open={syncDetailsOpen} key={syncDetailsOpen ? 'sync-open' : 'sync-closed'} data-panel="sync-details">
            <summary>Chi tiết đồng bộ · {activeRun ? (activeRun.status_label || activeRun.status) : 'Chưa có lần đồng bộ'}{pollLost ? ' · mất kết nối theo dõi' : ''}</summary>
            <div className="stack si-sync-body">
              {pollLost && (
                <div className="banner danger" data-poll="lost">
                  {gscPoll.stopped
                    ? 'Desktop tạm dừng theo dõi tiến độ sau nhiều lần không đọc được. '
                    : 'Desktop tạm mất kết nối khi đọc tiến độ, đang thử lại tự động. '}
                  Lỗi này chỉ ở phía theo dõi; lần đồng bộ trên máy chủ không bị hủy và dữ liệu đã lấy vẫn được giữ.
                  {' '}<button disabled={!!busy} data-act="gsc-recheck-progress" onClick={() => recheckProgress()}>Kiểm tra lại tiến độ</button>
                </div>
              )}
              {runProgress ? (
                <div className="stack" data-panel="gsc-progress">
                  <div>{activeRun.message || activeRun.status_label}</div>
                  <div className="si-progress"><div style={{ width: Math.max(0, Math.min(100, Math.round(((runProgress.months_done || 0) / Math.max(1, runProgress.months_total || 1)) * 100))) + '%' }} /></div>
                  <div className="muted small">
                    Khoảng {runProgress.months_done || 0}/{runProgress.months_total || 0}
                    {' · '}website thành công {runProgress.success_sites || 0}/{runSites.length}
                    {' · '}lỗi {runProgress.error_sites || 0}
                    {' · '}chờ {runProgress.pending_sites || 0}
                  </div>
                  {runActive && currentRunSite && (
                    <div className="muted small" data-progress="current-site">
                      Đang xử lý: {siteLabel(sites, currentRunSite.site_id)}
                      {runProgress.current_month ? ' · tháng ' + runProgress.current_month : ''}
                      {' · '}{currentRunSite.months_done || 0}/{currentRunSite.months_total || 0} tháng của website này
                    </div>
                  )}
                  <div className="muted small" data-progress="updated">
                    Máy chủ cập nhật lần cuối: {fmtTime(activeRun.heartbeat_at)}
                    {heartbeatAge != null && runActive ? ' (' + Math.round(heartbeatAge / 60) + ' phút trước)' : ''}
                    {' · '}Theo dõi tiến độ: {pollLost ? 'mất kết nối (' + gscPoll.failures + ' lần)' : (runActive ? 'đang theo dõi' : 'không cần theo dõi')}
                    {gscPoll.lastOkAt ? ', đọc lần cuối ' + fmtTime(gscPoll.lastOkAt) : ''}
                  </div>
                  {runActive && !pollLost && heartbeatAge != null && heartbeatAge > 180 && (
                    <div className="banner warn" data-progress="slow">Máy chủ chưa báo tiến độ mới hơn {Math.round(heartbeatAge / 60)} phút. Nếu quá {Math.round(staleAfter / 60)} phút, lần đồng bộ sẽ được đánh dấu dừng giữa chừng và có thể thử lại phần lỗi.</div>
                  )}
                </div>
              ) : <div className="muted small">Chưa có lần đồng bộ nền nào.</div>}
              {runTechnical.length > 0 && (
                <details>
                  <summary>Chi tiết kỹ thuật</summary>
                  {runTechnical.map((line, i) => <div key={i} className="muted small">{line}</div>)}
                </details>
              )}
            </div>
          </details>
        </div>
      )}


      {tab === 'master' && (
        <MasterPlanTab key={masterKey + ':' + (openRef || '')} transport={transport} sites={sites} provider={provider} providers={providers} setProvider={setProvider} dataLanguage={dataLanguage} onOpenProjects={onOpenProjects} onChanged={load} sessionRef={openRef} onOpenSession={(ref) => { setOpenRef(ref || null); setMasterKey((k) => k + 1); }} onGoPrepare={onGoPrepare} />
      )}

      {tab === 'content' && (
        <StandalonePlansTab transport={transport} sites={sites} filter={filter} provider={provider} dataLanguage={dataLanguage} onOpenProjects={onOpenProjects} onGoPrepare={onGoPrepare} />
      )}

      {tab === 'schedule' && <ScheduleTab transport={transport} monthDefault={month} onOpenProjects={onOpenProjects} />}

      {tab === 'history' && <HistoryTab transport={transport} sites={sites} onOpenSession={(ref) => { setOpenRef(ref || null); setTab('master'); setMasterKey((k) => k + 1); }} />}
    </div>
  );
}
