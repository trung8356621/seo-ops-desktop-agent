'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('navigation exposes one Prepare entry and preserves legacy four-step deep links', () => {
  const app = read('src/renderer/App.jsx');
  const navBlock = app.match(/const NAV = \[([\s\S]*?)\n\];/)[1];
  assert.match(navBlock, /\['prepare', 'Prepare'/);
  assert.doesNotMatch(navBlock, /\['industry'|\['website-strategy'|\['master-strategy'|\['foundation'/);
  for (const step of ['industry', 'website-strategy', 'master-strategy', 'foundation']) {
    assert.match(app, new RegExp(`['"]?${step.replace('-', '\\-')}['"]?\\s*:\\s*['"]${step}['"]`));
  }
  assert.match(app, /setPrepareTab\('settings'\)/);
  assert.match(app, /setView\('prepare'\)/);
});

test('Prepare has exactly two main tabs and mounts one workflow detail at a time', () => {
  const view = read('src/renderer/views/PrepareView.jsx');
  const settings = read('src/renderer/views/PrepareSettings.jsx');
  assert.equal((view.match(/data-prepare-tab=/g) || []).length, 2);
  assert.match(view, />Tổng quan</);
  assert.match(view, />Cài đặt</);
  assert.match(view, /tab === 'overview'/);
  assert.match(settings, /activeStep === 'industry'/);
  assert.match(settings, /activeStep === 'website-strategy'/);
  assert.match(settings, /activeStep === 'master-strategy'/);
  assert.match(settings, /activeStep === 'foundation'/);
  assert.doesNotMatch(settings, /<IndustryView[\s\S]*<WebsiteStrategyView[\s\S]*<MasterStrategyView[\s\S]*<FoundationView[^}]*$/);
});

test('Prepare reuses lifecycle and read models without a duplicate state machine', () => {
  const overview = read('src/renderer/views/PrepareOverview.jsx');
  const settings = read('src/renderer/views/PrepareSettings.jsx');
  const lifecycle = require('../src/renderer/lifecycle');
  const unknown = lifecycle.deriveLifecycle(null);
  assert.equal(unknown.access.prepare, true);
  const ready = lifecycle.deriveLifecycle({
    state: 'ready', gate: false, unlocked: true,
    industry_init: { step0_ready: true },
    strategy_init: { state: 'confirmed' },
  });
  assert.equal(ready.access.prepare, true);
  assert.equal(ready.growthReady, true);
  assert.match(overview, /api\.industry\.summary/);
  assert.match(overview, /api\.foundation\.(overview|status|metrics|strategy)/);
  assert.match(settings, /<IndustryView/);
  assert.match(settings, /<WebsiteStrategyView/);
  assert.match(settings, /<MasterStrategyView/);
  assert.match(settings, /<FoundationView/);
  assert.doesNotMatch(`${overview}\n${settings}`, /api\.[\w.]+\.(start|apply|verify|survey|generate)\(/);
});

test('Prepare uses cluster Website Direction contract and never marks a legacy strategy PASS', () => {
  const overview = read('src/renderer/views/PrepareOverview.jsx');
  const settings = read('src/renderer/views/PrepareSettings.jsx');
  const lifecycle = require('../src/renderer/lifecycle');
  const life = lifecycle.deriveLifecycle({
    state: 'ready', unlocked: true,
    industry_init: { step0_ready: true, cluster_direction_ready: false, can_start_strategy: false },
    strategy_init: { state: 'confirmed', cluster_direction_ready: false, can_start_orientations: false, blocked_reason: 'cluster_website_direction_required' },
  });
  assert.equal(life.clusterDirectionReady, false);
  assert.equal(life.canStartStrategy, false);
  assert.equal(life.access['master-strategy'], true, 'legacy strategy stays inspectable without reopening Generate');
  assert.match(overview, /cluster_direction_pending_sites/);
  assert.match(overview, /blocked_reason/);
  assert.match(overview, /step\.legacy[\s\S]*CẦN CẬP NHẬT/);
  assert.match(settings, /cluster\.ready/);
  assert.match(settings, /direction_status/);
  assert.match(settings, /criteria_status/);
  assert.match(settings, /CẦN CẬP NHẬT/);
});
