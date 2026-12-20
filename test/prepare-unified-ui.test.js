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
  // Redesign V2 (2026-12-21): PrepareView renders the V2 shell; Tổng quan + one module at a time.
  const view = read('src/renderer/views/PrepareView.jsx');
  assert.match(view, /<PrepareShell \{\.\.\.props\} \/>/);
  const shell = read('src/renderer/views/prepare/v2/PrepareShell.jsx');
  assert.equal((shell.match(/data-prepare-tab=/g) || []).length, 2);
  assert.match(shell, />Tổng quan</);
  assert.match(shell, />Phân hệ</);
  assert.match(shell, /tab === 'overview'/);
  for (const id of ['industry', 'market-research', 'website-strategy', 'master-strategy', 'foundation', 'sites']) {
    assert.match(shell, new RegExp(`module === '${id}' && <`), id);
  }
  // The older full screens stay reachable, lazily, inside their module ("Công cụ đầy đủ").
  assert.match(read('src/renderer/views/prepare/v2/Strategy.jsx'), /<MasterStrategyView /);
  assert.match(read('src/renderer/views/prepare/v2/Keywords.jsx'), /<FoundationView /);
  assert.match(read('src/renderer/views/prepare/v2/Direction.jsx'), /<WebsiteStrategyView /);
  assert.match(read('src/renderer/views/prepare/v2/Industry.jsx'), /<IndustryView /);
});

test('Prepare reuses lifecycle and read models without a duplicate state machine', () => {
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'src/renderer/views/PrepareOverview.jsx')), 'the numbered-step overview is replaced by the asset model');
  const overview = read('src/renderer/views/prepare/OwnerWorkspace.jsx');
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
  // Overview and module details share one asset definition (assetModel.mjs) over the same reads.
  assert.match(read('src/renderer/views/prepare/workspaceModel.mjs'), /from '\.\/assetModel\.mjs'/);
  assert.match(settings, /from '\.\/prepare\/assetModel\.mjs'/);
  assert.match(settings, /api\.industry\.summary/);
  assert.match(settings, /api\.foundation\.status\(siteId\)/);
  assert.match(settings, /<IndustryView/);
  assert.match(settings, /<WebsiteStrategyView/);
  assert.match(settings, /<MasterStrategyView/);
  assert.match(settings, /<FoundationView/);
  assert.doesNotMatch(`${overview}\n${settings}`, /api\.[\w.]+\.(start|apply|verify|survey|generate|approve|reject|reopen)\(/);
});

test('Prepare shows three asset groups without numbered steps or PASS/BLOCKED badges', () => {
  const overview = read('src/renderer/views/prepare/OwnerWorkspace.jsx');
  const settings = read('src/renderer/views/PrepareSettings.jsx');
  const model = read('src/renderer/views/prepare/assetModel.mjs');
  assert.match(model, /id: 'foundation', label: 'Nền tảng'[\s\S]*modules: \['industry'\]/);
  assert.match(model, /id: 'recurring'[\s\S]*modules: \['market-research', 'website-strategy'\]/);
  assert.match(model, /id: 'assets'[\s\S]*modules: \['master-strategy', 'foundation'\]/);
  assert.match(settings, /ASSET_GROUPS\.map/);
  assert.match(overview, /ASSET_GROUPS/);
  for (const src of [overview, settings]) {
    assert.doesNotMatch(src, />\s*(PASS|PENDING|BLOCKED)\s*</);
    assert.doesNotMatch(src, /Bước \d|Step \d/);
  }
  // Restrictions sit next to the action, with the existing asset still shown.
  assert.match(settings, /export function Restricted/);
  assert.match(settings, /data-prepare-asset=\{module\}/);
  assert.match(model, /action: 'Tạo Master Strategy mới'/);
  assert.match(model, /cluster_direction_pending_sites/);
  assert.match(model, /blocked_reason/);
});

test('Prepare uses cluster Website Direction contract and never marks a legacy strategy effective', () => {
  const lifecycle = require('../src/renderer/lifecycle');
  const life = lifecycle.deriveLifecycle({
    state: 'ready', unlocked: true,
    industry_init: { step0_ready: true, cluster_direction_ready: false, can_start_strategy: false },
    strategy_init: { state: 'confirmed', cluster_direction_ready: false, can_start_orientations: false, blocked_reason: 'cluster_website_direction_required' },
  });
  assert.equal(life.clusterDirectionReady, false);
  assert.equal(life.canStartStrategy, false);
  assert.equal(life.access['master-strategy'], true, 'legacy strategy stays inspectable without reopening Generate');
  const settings = read('src/renderer/views/PrepareSettings.jsx');
  assert.match(settings, /cluster_direction/);
  assert.match(settings, /direction_status/);
  assert.match(settings, /criteria_status/);
  const model = read('src/renderer/views/prepare/assetModel.mjs');
  assert.match(model, /s\.draft_legacy \? \{ kind: 'legacy_draft'/);
});
