'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PlanningV2, parseTaskResult } = require('../src/main/adapters/seo-ops/planning-v2');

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

test('Planning UI is portable and Desktop menu is wired', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'planning', 'PlanningApp.jsx'), 'utf8');
  const view = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views', 'PlanningView.jsx'), 'utf8');
  const shell = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'App.jsx'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
  assert.equal(app.includes('window.agent'), false);
  assert.equal(app.includes('require('), false);
  assert.equal(app.includes('fetch('), false);
  assert.match(app, /Tổng quan/);
  assert.match(app, /Kế hoạch tổng quan/);
  assert.match(app, /Kế hoạch nội dung/);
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
  assert.match(app, /Agent phân tích/);
  assert.match(app, /Generate Ideas/);
  assert.match(view, /agentAnalyze/);
  assert.match(preload, /agentAnalyze/);
  assert.match(app, /Kết nối Google Search Console/);
  assert.match(app, /Cấu hình GSC/);
  assert.match(app, /Kiểm tra kết nối/);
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
