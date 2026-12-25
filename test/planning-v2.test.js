'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PlanningV2, parseTaskResult, writesPlan } = require('../src/main/adapters/seo-ops/planning-v2');

test('Planning V2 adapter forwards workflow calls and surfaces backend errors', async () => {
  const calls = [];
  const adapter = {
    workflow: async (workflow, action, method, data) => {
      calls.push({ workflow, action, method, data });
      if (action === 'overview') return { status: 200, body: { month: '2026-12', owner_totals: { capacity: 330 } } };
      return { status: 423, body: { error: { code: 'planning_disabled', message: 'Planning V2 đang tắt.' } } };
    },
  };
  const planning = new PlanningV2({ adapter });
  const overview = await planning.call('overview', 'GET', { month: '2026-12' });
  assert.equal(overview.owner_totals.capacity, 330);
  await assert.rejects(() => planning.call('bootstrap', 'GET', {}), /Planning V2 đang tắt/);
  assert.equal(calls[0].workflow, 'planning');
});

const planningSource = () => {
  const dir = path.join(__dirname, '..', 'src', 'renderer', 'planning');
  return fs.readdirSync(dir).filter((f) => /\.(jsx|mjs)$/.test(f) && f !== 'seo-intelligence.mjs').sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
};

test('Planning UI is portable and Desktop menu is wired', () => {
  const app = planningSource();
  const view = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views', 'PlanningView.jsx'), 'utf8');
  const shell = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'App.jsx'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
  assert.equal(app.includes('window.agent'), false);
  assert.equal(app.includes('require('), false);
  assert.equal(app.includes('fetch('), false);
  assert.match(app, /Tổng quan/);
  assert.match(app, /Kế hoạch tổng quan/);
  assert.match(shell, /\['content-projects', 'Kế hoạch lẻ'/, 'single plans have their own menu');
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'planning', 'PlanningApp.jsx'), 'utf8'), /StandalonePlansTab/, 'and no second screen in Planning');
  assert.equal(app.includes("'Kế hoạch nội dung'"), false);
  assert.match(app, /Lịch triển khai/);
  assert.match(app, /Lịch sử/);
  assert.match(view, /api\.planning/);
  assert.match(shell, /\['planning', 'Planning'/);
  assert.match(shell, /planning\.legacy_nav\.bootstrap_failed/);
  assert.match(shell, /LEGACY_FALLBACK/);
  assert.match(shell, /restore_legacy_nav/);
  assert.match(preload, /planning:/);
  assert.equal(app.includes('placeholder="site_id"'), false);
  assert.equal(app.includes('placeholder="keyword_id"'), false);
  assert.equal(app.includes('session_ref kỳ'), false);
  assert.match(app, /Tạo kế hoạch bằng Agent/);
  assert.match(app, /Tạo Content Ideas/);
  assert.match(view, /sessionAnalyze/);
  assert.match(preload, /agentAnalyze/);
  assert.match(app, /Kết nối Google Search Console/);
  assert.match(app, /Cấu hình GSC/);
  assert.equal(app.includes('data-act="gsc-recheck"'), false);
  assert.equal(app.includes('data-act="gsc-connect"'), false);
  assert.match(app, /configureGsc/);
  assert.match(app, /gscRunStatus/);
  assert.match(app, /Ngày trống đã truy vấn/);
  assert.equal(app.includes('data-act="gsc-sync"'), false);
  assert.match(app, /Đồng bộ 12 tháng/);
  assert.match(app, /Thử lại phần lỗi/);
  assert.match(app, /all_sites/);
  assert.equal(app.includes('accounts.google.com'), false);
  assert.equal(app.includes('oauth2'), false);
  assert.match(view, /openGscPage/);
  assert.match(preload, /openGscPage/);
  assert.match(preload, /gscStatus/);
  assert.match(preload, /gscMappingPreview/);
  assert.match(preload, /gscMappingConfirm/);
  assert.match(view, /gscMappingPreview/);
  assert.match(app, /gscMappingPreview/);
  assert.match(app, /Xác nhận mapping hàng loạt/);
  assert.match(app, /configureMapping/);
  assert.match(app, /recheckGsc/);
  assert.match(app, /Đồng bộ 12 tháng đang khóa/);
  assert.match(app, /Chi tiết kỹ thuật/);
  // GSC sync stabilization: polling loss is not a job failure, UI never locks forever, no bare HTTP code.
  assert.match(app, /data-poll="lost"/);
  assert.match(app, /lần đồng bộ trên máy chủ không bị hủy/);
  assert.match(app, /Kiểm tra lại tiến độ/);
  assert.match(app, /POLL_MAX_FAILURES/);
  assert.match(app, /Máy chủ cập nhật lần cuối/);
  assert.match(app, /retry_available/);
  assert.match(app, /data-progress="current-site"/);
  assert.equal((app.match(/data-act="gsc-sync-all"/g) || []).length, 1);
  assert.equal((app.match(/data-act="gsc-retry-failed"/g) || []).length, 1);
  assert.equal((app.match(/data-act="gsc-configure"/g) || []).length, 1);
  assert.equal(/setError\(gscFriendlyError\(e\)\);\s*setGscTechnical\(errText\(e\)\);\s*timer/.test(app), false);
  assert.equal(/useEffect\(\(\) => \{[^}]*gscSyncAll/.test(app), false);
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.match(main, /planning:openGscPage/);
  assert.match(main, /google-search-console/);
  assert.match(main, /planning:gscMappingPreview/);
  assert.match(main, /gsc-mapping-preview/);
  assert.match(main, /gsc-mapping-confirm/);
  assert.match(main, /gsc-sync-all/);
  assert.match(main, /gsc-run-status/);
  assert.match(preload, /gscSyncAll/);
  assert.match(preload, /gscRunStatus/);
  assert.equal(main.includes('planning:gscOauth'), false);
});

test('Planning Agent orchestration validates mock provider output and never auto-approves', async () => {
  const calls = [];
  const adapter = {
    workflow: async (workflow, action, method, data) => {
      calls.push({ workflow, action, method, data });
      if (action === 'agent-context') return { status: 200, body: { prompt: 'p', gsc: { sites: [] } } };
      if (action === 'agent-validate') return { status: 200, body: { ok: true, auto_approved: false } };
      if (action === 'agent-manual') return { status: 200, body: { sites: [{ site_id: 1, weight: 100 }], source: 'manual' } };
      return { status: 404, body: { error: { message: 'no' } } };
    },
  };
  const planning = new PlanningV2({
    adapter,
    runTask: async () => ({ text: '```manager-task\n{"sites":[{"site_id":1,"weight":100,"clicks":"unknown","impressions":"unknown","facts":{},"judgement":"ok"}]}\n```', conversationId: 'c1' }),
  });
  const manual = await planning.analyzeOverview({ provider: '' });
  assert.equal(manual.provider_called, false);
  const analyzed = await planning.analyzeOverview({ provider: 'mock', siteId: 1, dataLanguage: 'vi' });
  assert.equal(analyzed.provider_called, true);
  assert.equal(analyzed.auto_approved, false);
  assert.equal(analyzed.validation.ok, true);
  assert.equal(parseTaskResult('```manager-task\n{"sites":[]}\n```').sites.length, 0);
  planning.activeCancel = () => {};
  assert.equal(planning.cancel().cancelled, true);
});

test('Session Agent step: provider required, joins a run in flight, posts result, never approves', async () => {
  const calls = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const adapter = {
    workflow: async (workflow, action, method, data) => {
      calls.push({ action, method, data });
      if (action === 'session-agent-context') return { status: 200, body: { output_template: { sites: [] }, sites: [{ site_id: 1 }] } };
      if (action === 'session-agent-result') return { status: 200, body: { phase: 'review', received: data.proposal } };
      return { status: 404, body: { error: { message: 'no' } } };
    },
  };
  let runs = 0;
  const planning = new PlanningV2({
    adapter,
    runTask: async (task) => { runs += 1; assert.equal(task.kind, 'planning.session'); await gate; return { text: '```manager-task\n{"summary":"ok","sites":[{"site_id":1,"weight":100}]}\n```', conversationId: 'c1' }; },
  });
  await assert.rejects(() => planning.analyzeSession({ provider: '', sessionRef: 'ps_1' }), /Chọn Agent Provider/);
  assert.equal(calls.length, 0, 'no provider → no backend call, no paid fallback');
  const first = planning.analyzeSession({ provider: 'mock', sessionRef: 'ps_1' });
  const again = planning.analyzeSession({ provider: 'mock', sessionRef: 'ps_1' });
  assert.equal(first, again, 'reopening the tab joins the same run');
  release();
  const out = await first;
  assert.equal(runs, 1);
  assert.equal(out.auto_approved, false);
  assert.equal(out.board.phase, 'review');
  const posted = calls.find((c) => c.action === 'session-agent-result');
  assert.equal(posted.method, 'POST');
  assert.equal(posted.data.session_ref, 'ps_1');
  assert.equal(calls.some((c) => /approve|deploy|execution/.test(c.action)), false);
  assert.equal(planning.sessionRun, null);
});

test('Planning automation UI contract', () => {
  const dir = path.join(__dirname, '..', 'src', 'renderer', 'planning');
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const shell = read('PlanningApp.jsx');
  const master = read('MasterPlanTab.jsx');
  const standalone = read('StandalonePlansTab.jsx');
  const schedule = read('ScheduleTab.jsx');
  const history = read('HistoryTab.jsx');
  const shared = read('shared.jsx');
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
  const view = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views', 'PlanningView.jsx'), 'utf8');
  // Shell is split; no repeated session selector and no manual Agent/NEW/REWRITE flow left.
  assert.ok(shell.split('\n').length < 700, 'PlanningApp shell stays small');
  for (const gone of ['Đề xuất thủ công', 'Tạo kế hoạch NEW', 'Tạo kế hoạch REWRITE', 'Chọn phiên', 'selectedSession', 'agentManual(', 'Lưu proposal vào phiên']) {
    assert.equal([shell, master, standalone, schedule, history].some((s) => s.includes(gone)), false, gone);
  }
  // State A: today, no date input, durations, one slider, one CTA, provider required.
  assert.equal(/type="month"|type="date"/.test(master), false);
  assert.match(master, /data-field="start-date"/);
  assert.match(master, /\[1, 3, 6, 12\]/);
  assert.equal((master.match(/type="range"/g) || []).length, 1);
  assert.equal((master.match(/Tạo kế hoạch bằng Agent<\/button>/g) || []).length, 1);
  assert.match(master, /data-state="no-provider"/);
  assert.match(master, /không tự chuyển sang provider trả phí/);
  // State B: real stepper statuses, Desktop requirement, resume from failed step.
  for (const s of ['Chờ xử lý', 'Đang thực hiện', 'Hoàn thành', 'Cần xử lý', 'Thất bại']) assert.ok(shared.includes(s), s);
  assert.match(master, /sessionAdvance/);
  assert.match(master, /agent_requirement/);
  assert.match(master, /Thử lại từ bước lỗi/);
  assert.match(master, /agentTried/);
  // State C: sections, allocation columns, approve and confirmed reanalysis.
  const dash = read('MasterDashboard.jsx');
  for (const col of ['Tỷ trọng', 'Tổng bài', 'Viết mới', 'Viết lại', 'Bài viết', 'Sản phẩm']) assert.ok(dash.includes('<th className="num">' + col + '</th>'), col);
  for (const sec of ['summary', 'assessment', 'insights', 'strategy', 'allocation', 'child-plans']) assert.match(dash, new RegExp('data-section="' + sec + '"'));
  assert.match(master, /<PlanDashboard/);
  assert.match(master, /data-section="approve"/);
  assert.match(master, /Duyệt kế hoạch tổng thể \(chưa giao việc\)/);
  assert.match(master, /data-act="reanalyze-confirm"/);
  assert.match(master, /cần đúng 100%/);
  // State D: production, publishing, SEO effect kept apart.
  for (const sec of ['by-plan', 'projects', 'by-site']) assert.match(master, new RegExp('data-section="' + sec + '"'));
  assert.match(master, /Xuất bản:/);
  assert.match(master, /Hiệu quả SEO:/);
  // Kế hoạch lẻ: standalone scope only.
  assert.match(standalone, /plansScoped\('standalone'/);
  assert.match(standalone, /standaloneDeploy/);
  assert.match(standalone, /Kho Idea/);
  // Schedule: no writer checkboxes, month navigation, backend-decided table.
  assert.equal(/selectedWriters|executionPreview|executionConfirm/.test(schedule), false);
  for (const col of ['Nhân sự', 'Hạn mức', 'Đã giao', 'Dự kiến giao', 'Còn lại', 'Content Projects', 'Trạng thái']) assert.ok(schedule.includes('<th>' + col + '</th>'), col);
  assert.match(schedule, /data-act="month-prev"/);
  assert.match(schedule, /chỉ là lịch dự kiến/);
  // History: analysis window vs execution period, no causal claim, no invented numbers.
  assert.match(history, /Cửa sổ dữ liệu phân tích GSC/);
  assert.match(history, /Thời gian thực hiện/);
  assert.match(history, /không chứng minh quan hệ nhân quả/);
  assert.match(history, /Không hiển thị số liệu thay thế/);
  for (const col of ['Clicks', 'Impressions', 'CTR', 'Vị trí trung bình']) assert.ok(history.includes('<td>' + col + '</td>'), col);
  // Overview: one lifecycle CTA, no auto-sync on open.
  assert.match(shell, /<LifecycleCard/);
  assert.equal(/useEffect\(\(\) => \{[^}]*sessionStart|useEffect\(\(\) => \{[^}]*gscSyncAll/.test(shell + master), false);
  // Transport wiring.
  for (const ch of ['sessionStart', 'sessionBoard', 'sessionAdvance', 'sessionRetry', 'sessionAnalyze', 'sessionAdjust', 'sessionReanalyze', 'sessionDeploy', 'scheduleDeploy', 'standaloneDeploy', 'historySessions', 'plansScoped']) {
    assert.match(main, new RegExp('planning:' + ch));
    assert.match(preload, new RegExp(ch + ':'));
    assert.match(view, new RegExp(ch + ':'));
  }
  assert.match(preload, /executionCancel: \(projectId\) => call\('planning:execCancel'/);
});

test('Session Agent result carries the real prompt, context and raw response for Owner review', async () => {
  const calls = [];
  const adapter = {
    workflow: async (workflow, action, method, data) => {
      calls.push({ action, method, data });
      if (action === 'session-agent-context') return { status: 200, body: { output_template: { sites: [] }, sites: [{ site_id: 1 }] } };
      if (action === 'session-agent-result') return { status: 200, body: { phase: 'review' } };
      return { status: 404, body: { error: { message: 'no' } } };
    },
  };
  const raw = '```manager-task\n{"summary":"ok","sites":[{"site_id":1,"weight":100}]}\n```';
  const planning = new PlanningV2({ adapter, runTask: async () => ({ text: raw, conversationId: 'c9', model: 'm-9' }) });
  await planning.analyzeSession({ provider: 'mock', sessionRef: 'ps_2' });
  const run = calls.find((c) => c.action === 'session-agent-result').data.agent_run;
  assert.equal(run.raw_response, raw);
  assert.match(run.prompt, /planning\.session/);
  assert.deepEqual(run.context.sites, [{ site_id: 1 }]);
  assert.equal(run.model, 'm-9');
  assert.equal(run.conversation_id, 'c9');
  assert.ok(run.started_at && run.finished_at);
});

test('Session export: Prepare gate refusal surfaces as foundation_required; export is a GET and zips every file', async () => {
  const calls = [];
  const files = ['00-overview.md', 'manifest.json'].map((name) => ({ name, content: name.endsWith('.md') ? '# Báo cáo phiên\n' : '{"ok":true}' }));
  const adapter = {
    workflow: async (workflow, action, method, data) => {
      calls.push({ action, method, data });
      if (action === 'session-start') return { status: 423, body: { error: { code: 'planning_prepare_required', message: 'Chưa sẵn sàng lập kế hoạch' }, prepare: { ready: false } } };
      if (action === 'session-export') return { status: 200, body: { filename: 'planning-session-ps_3.zip', files, manifest: { missing: [{ section: 'prompt' }] } } };
      return { status: 404, body: {} };
    },
  };
  const planning = new PlanningV2({ adapter });
  await assert.rejects(() => planning.call('session-start', 'POST', {}), (e) => e.kind === 'foundation_required' && e.code === 'planning_prepare_required' && e.body.prepare.ready === false);
  const out = await planning.exportSession('ps_3');
  assert.equal(calls.find((c) => c.action === 'session-export').method, 'GET', 'export never writes');
  assert.equal(out.files.length, 2);
  const { zip } = require('../src/main/core/backup');
  const buf = zip(out.files.map((f) => ({ name: f.name, data: Buffer.from(f.content, 'utf8') })));
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  assert.ok(buf.includes(Buffer.from('00-overview.md')) && buf.includes(Buffer.from('manifest.json')));
});

test('Planning Prepare gate UI: backend readiness only, no session/Agent while blocked, export everywhere', () => {
  const dir = path.join(__dirname, '..', 'src', 'renderer', 'planning');
  const master = fs.readFileSync(path.join(dir, 'MasterPlanTab.jsx'), 'utf8');
  const history = fs.readFileSync(path.join(dir, 'HistoryTab.jsx'), 'utf8');
  const shared = fs.readFileSync(path.join(dir, 'shared.jsx'), 'utf8');
  const app = fs.readFileSync(path.join(dir, 'PlanningApp.jsx'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
  assert.match(master, /Chưa sẵn sàng lập kế hoạch/);
  assert.match(master, /phase === 'none' && !prepareBlocked && <CreateCard/, 'no create card while Prepare is blocked');
  assert.match(master, /if \(!locked && wf\.needs_agent/, 'Agent never auto-starts while blocked');
  assert.match(master, /locked \|\| wf\.needs_agent/, 'no advance polling while blocked');
  assert.match(master, /Hoàn tất Prepare/);
  assert.match(master, /affected_domains/);
  assert.match(master, /ready_site_count/);
  assert.match(master, /Chưa đủ điều kiện triển khai/);
  assert.match(master, /approve-locked/);
  assert.equal((master.match(/<ExportButton/g) || []).length >= 4, true, 'review, analyzing, deploying and trial list');
  assert.match(history, /<ExportButton/);
  assert.match(shared, /export function ExportButton/);
  assert.match(app, /onGoPrepare/);
  assert.equal(/step0_ready|website_direction_confirmed|unlocked_at/.test(master + app), false, 'no Prepare business rule duplicated in the renderer');
  assert.match(main, /planning:sessionExport/);
  assert.match(preload, /sessionExport:/);
});

test('Draft staff plan: approval never assigns staff; month assignment waits for exceptions and a confirm step', () => {
  const dir = path.join(__dirname, '..', 'src', 'renderer', 'planning');
  const master = fs.readFileSync(path.join(dir, 'MasterPlanTab.jsx'), 'utf8');
  const panel = fs.readFileSync(path.join(dir, 'WorkPlanPanel.jsx'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
  const view = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views', 'PlanningView.jsx'), 'utf8');
  // Review: the only approve button approves the plan without assignment.
  const review = master.slice(master.indexOf('function ReviewView'), master.indexOf('function DeployingView'));
  assert.match(review, /transport\.sessionApprovePlan\(ref\)/);
  assert.doesNotMatch(review, /sessionDeploy/, 'approval must not deploy');
  assert.match(review, /Duyệt kế hoạch tổng thể \(chưa giao việc\)/);
  assert.match(review, /<WorkPlanPanel/);
  // Deploying: assignment disabled until the draft is ready, then a second explicit confirm.
  const deploying = master.slice(master.indexOf('function DeployingView'));
  assert.match(deploying, /disabled=\{!!busy \|\| !ready \|\| planned === 0\}/);
  assert.match(deploying, /data-act="deploy-month-confirm"/);
  assert.match(deploying, /tạo Content Project thật/);
  // Panel: read only except decisions; Agent prepares, ONE employee reviews (no staff reviewer split); draft label.
  assert.match(panel, /Nháp · chưa giao việc/);
  assert.match(panel, /sessionWorkPlanDecide/);
  const flow = fs.readFileSync(path.join(dir, 'PlanFlow.jsx'), 'utf8');
  for (const col of ['Nhân viên duyệt', 'Agent soạn xong', 'Hạn duyệt', 'Ưu tiên']) assert.ok(flow.includes('<th>' + col + '</th>'), col);
  assert.doesNotMatch(panel, /data-section="(clusters|items)"/, 'no flat list of every website');
  assert.match(deploying, /undecidedInMonth\(workPlan, detail\.plans\)/, 'only approved Ideas are handed over');
  for (const gone of ['Người viết', 'Kiểm duyệt', 'reviewer_id', 'write_due']) assert.ok(!panel.includes(gone), gone);
  // Duplicates: Agent assessment through the Planning Context tool; resolved ones show their source and stay overridable.
  assert.ok(panel.includes('data-act="agent-assess"') && panel.includes('sessionWorkPlanAssess'));
  assert.ok(panel.includes('data-section="resolved"') && panel.includes('data-field="agent-basis"'));
  assert.doesNotMatch(panel, /sessionDeploy|scheduleDeploy|executionConfirm/);
  // IPC: decisions validated in main (only dup keys and known values).
  for (const ch of ['sessionApprovePlan', 'sessionWorkPlan', 'sessionWorkPlanDecide']) {
    assert.match(main, new RegExp("'planning:" + ch + "'"));
    assert.match(preload, new RegExp(ch + ':'));
    assert.match(view, new RegExp(ch + ':'));
  }
  assert.match(main, /\^dup:\[a-f0-9\]\{12\}\$/);
  // Owner rules: evidence-free duplicates offer keep_site, mix and staff shortfall are visible, never filled.
  assert.match(main, /keep_site:\[1-9\]/);
  assert.match(panel, /e\.options \|\|/);
  assert.match(panel, /data-section="mix"/);
  assert.match(panel, /không bù bằng bài tối ưu/);
  assert.match(panel, /data-section="staff"/);
  assert.match(panel, /e\.recommended_keep\)\.map/, 'bulk accept only where evidence recommends a website');
  const adapter = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'adapters', 'seo-ops', 'planning-v2.js'), 'utf8');
  const sessionRun = adapter.slice(adapter.indexOf('async runSessionAgent'), adapter.indexOf('async exportSession'));
  assert.doesNotMatch(sessionRun, /context_ref: \(context && context\.context_ref\)/, 'Desktop never fills in the context version for the Agent');
  assert.match(sessionRun, /const proposal = parseTaskResult\(out\.text\);/);
  assert.match(sessionRun, /run_id: toolRun \? toolRun\.run_id : null/, 'the run id ties the result to the recorded tool reads');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'planning', 'MasterPlanTab.jsx'), 'utf8'), /sessionDeploy\(ref, \(workPlan && workPlan\.approval && workPlan\.approval\.hash\)/, 'deploy names the Work Plan version the Owner reviewed');
  const overview = adapter.slice(adapter.indexOf('async analyzeOverview'), adapter.indexOf('async runSessionAgent'));
  assert.doesNotMatch(overview, /context_ref/, 'the legacy overview validation is unchanged');
  assert.match(main, /'session-work-plan', 'GET'/);
});

test('Prepare gate for content plans: every plan write is refused before it is sent, reads are not', async () => {
  const { writesPlan: w } = { writesPlan };
  for (const a of ['plan-create', 'plan-add-items', 'plan-approve-item', 'plan-approve-bulk', 'plan-save-proposal', 'execution-preview', 'execution-confirm', 'standalone-deploy']) assert.equal(w(a, {}), true, a);
  assert.equal(w('ideas-generate', { plan_ref: 'p' }), true, 'write defaults to true');
  assert.equal(w('ideas-generate', { plan_ref: 'p', write: false }), false);
  assert.equal(w('ideas-propose', { plan_ref: 'p' }), true);
  assert.equal(w('ideas-propose', {}), false);
  assert.equal(w('ideas-add', {}), false);
  assert.equal(w('plan-remove-item', { plan_ref: 'p' }), false);

  const sent = [];
  let ready = { status: 200, body: { ready: false, message: 'Prepare của cụm chưa hoàn tất.', steps: [] } };
  const adapter = { workflow: async (_w, action, method) => { sent.push(`${method} ${action}`); return action === 'prepare-readiness' ? ready : { status: 200, body: { plan_ref: 'p1' } }; } };
  let agentRuns = 0;
  const planning = new PlanningV2({ adapter, runTask: async () => { agentRuns += 1; return {}; } });
  await assert.rejects(() => planning.call('plan-create', 'POST', { standalone: true, plan_group: 'new' }), (e) => e.kind === 'foundation_required' && e.status === 423);
  await assert.rejects(() => planning.call('plan-create', 'POST', { standalone: true, plan_group: 'rewrite' }), { kind: 'foundation_required' });
  await assert.rejects(() => planning.call('ideas-generate', 'POST', { plan_ref: 'p1', idea_refs: ['i'] }), { kind: 'foundation_required' });
  await assert.rejects(() => planning.generateIdeas({ provider: 'mock', siteId: 1, planRef: 'p1', ideas: [] }), { kind: 'foundation_required' });
  assert.equal(agentRuns, 0, 'no paid Agent run for a result that could not be saved');
  assert.ok(sent.every((x) => x === 'GET prepare-readiness'), sent.join());
  // Readiness that cannot be read blocks as well.
  ready = { status: 500, body: { error: { message: 'down' } } };
  await assert.rejects(() => planning.call('plan-create', 'POST', {}), { kind: 'unavailable', code: 'planning_prepare_unknown' });
  // History stays readable.
  sent.length = 0;
  await planning.call('plans', 'GET', {});
  await planning.call('plan', 'GET', { plan_ref: 'p1' });
  assert.deepEqual(sent, ['GET plans', 'GET plan']);
  // Ready: one check, then the write.
  ready = { status: 200, body: { ready: true } };
  sent.length = 0;
  await planning.call('plan-create', 'POST', { standalone: true });
  assert.deepEqual(sent, ['GET prepare-readiness', 'POST plan-create']);
});

test('Standalone plans screen: plan actions are locked by the gate, lists and details are not', () => {
  const tab = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'planning', 'StandalonePlansTab.jsx'), 'utf8');
  for (const act of ['new-plan', 'standalone-create', 'standalone-deploy', 'resume-publish']) {
    const i = tab.indexOf(`data-act="${act}"`);
    assert.ok(i > 0, act);
    const tag = tab.slice(tab.lastIndexOf('<button', i), i + 400);
    assert.match(tag, /gate\.locked/, act);
  }
  assert.match(tab, /const why = gate\.why \|\| ready\.why/, 'hand-over waits for the gate and for every Idea');
  assert.match(tab, /locked=\{gate\.why\}/, 'Ideas and approvals follow the gate');
  assert.doesNotMatch(tab, /planCandidates|addItems/, 'no manual candidate picking');
  const flow = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'planning', 'PlanFlow.jsx'), 'utf8');
  for (const act of ['ideas-approve', 'ideas-exclude', 'ideas-include', 'ideas-regen', 'create-ideas']) {
    const i = flow.indexOf(`data-act="${act}"`);
    assert.match(flow.slice(i, i + 200), /disabled=\{(off|!!act\.busy \|\| !!why)/, act);
  }
  assert.match(tab, /const locked = state\.status !== 'ready'/, 'loading and unreadable are locked');
  assert.doesNotMatch(tab, /setInterval/);
});

test('Plan detail model: every count and target follows the website of the item', async () => {
  const m = await import('../src/renderer/planning/plan-flow.mjs');
  const it = (site_id, id, state, extra = {}) => ({ site_id, ref: 'keyword:' + id, kind: 'new', object_type: 'keyword', state, original: { phrase: 'k' + id }, proposal: { title: 'sẵn' }, cluster: 'Balo', ...extra });
  const plans = [
    { plan_ref: 'n', items: [it(1, 1, 'candidate'), it(2, 2, 'idea'), it(1, 3, 'idea', { approved_at: 'x' }), it(1, 4, 'excluded')] },
    { plan_ref: 'r', items: [it(1, 5, 'candidate', { ref: 'article:5', kind: 'rewrite', cluster: 'balo' }), it(3, 6, 'transferred')] },
  ];
  const work = { items: [{ site_id: 1, ref: 'keyword:1', priority: 'P1', status: 'planned' }, { site_id: 1, ref: 'keyword:3', priority: 'P2', status: 'planned' }, { site_id: 2, ref: 'keyword:2', priority: 'P1', status: 'held' }] };
  const rows = m.websiteRows(plans, [{ id: 1, domain: 'a' }, { id: 2, domain: 'b' }, { id: 9, domain: 'trống' }], work);
  assert.deepEqual(rows.map((r) => [r.siteId, r.new, r.rewrite, r.clusters, r.p1]), [[1, 2, 1, 1, 1], [2, 1, 0, 1, 1], [9, 0, 0, 0, 0]]);
  assert.equal(rows[0].stages.missing, 2, 'a prefilled candidate is not an Idea');
  const mixed = [{ plan_ref: 'n', items: [it(1, 1, 'candidate', { cluster: 'vai oxford', cluster_source: 'phrase_head' }), it(1, 2, 'candidate', { cluster: 'Vải Oxford', cluster_source: 'keyword_foundation_topic' })] }];
  assert.deepEqual(m.clusterRows(m.itemsOf(mixed, 1)).map((r) => [r.label, r.total]), [['Vải Oxford', 2]], 'one topic with or without marks');
  assert.deepEqual(m.missingTargets(m.itemsOf(plans, 1)), [{ planRef: 'n', refs: ['keyword:1'] }, { planRef: 'r', refs: ['article:5'] }]);
  assert.deepEqual(m.undecidedInMonth(work, plans).map((r) => r.ref), ['keyword:1'], 'held articles do not block the month');
  assert.equal(m.handoffGate(m.itemsOf(plans, 1)).ok, false);
  assert.match(m.handoffGate(m.itemsOf(plans, 2)).why, /1 Idea chờ duyệt/);
  assert.equal(m.handoffGate(m.itemsOf([{ plan_ref: 'x', items: [it(1, 3, 'idea', { approved_at: 'x' }), it(1, 4, 'excluded')] }])).ok, true);
  assert.deepEqual(m.chunkByPlan(Array.from({ length: 105 }, (_, i) => ({ planRef: 'n', ref: 'k' + i }))).map((x) => x.refs.length), [100, 5]);
});

test('Content mix and internal links of a plan: work type and content type are counted apart, links per target page', async () => {
  const m = await import('../src/renderer/planning/plan-flow.mjs');
  const it = (id, kind, type, links = [], state = 'idea') => ({ site_id: 1, ref: 'k:' + id, kind, state, stage: state, content_type: type, original: {}, embed_links: links });
  const link = (id) => ({ target_article_id: id, target_title: 'T' + id, target_url: '/' + id });
  const items = [it(1, 'new', 'article', [link(7), link(8)]), it(2, 'new', 'product', [link(7)]), it(3, 'rewrite', 'product'), it(4, 'rewrite', 'article'), it(5, 'new', 'article', [link(7)], 'excluded')];
  assert.deepEqual(m.contentMix(items).map((r) => [r.type, r.new, r.rewrite, r.total]), [['article', 1, 1, 2], ['product', 1, 1, 2]]);
  assert.equal(m.mixText(m.contentMix(items)), '2 bài viết · 2 sản phẩm');
  assert.equal(m.contentMix([{ kind: 'new', state: 'idea' }]), null, 'an older server gives no guess');
  const res = m.linkResult(items);
  assert.deepEqual([res.links, res.articles, res.targets.size], [3, 2, 2], 'an excluded article does not count');
  const rows = m.linkRows({ targets: [{ article_id: 9, title: 'N', inbound_sources: 0 }, { article_id: 7, title: 'S', inbound_sources: 1 }] }, res);
  assert.deepEqual(rows.map((r) => [r.key, r.inbound, r.assigned]), [[7, 1, 2], [8, null, 1], [9, 0, 0]]);
});
