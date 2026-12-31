'use strict';
// Prepare asset model: one definition of "in effect" for the Overview, the module navigation and the module details.
// Fixtures mirror the read-only production probe of 2026-12-20 (six websites of one cluster, no write calls).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = (f) => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'views', 'prepare', f)).href);
const { deriveLifecycle } = require('../src/renderer/lifecycle');

const blockedSi = { state: 'confirmed', confirmed_version: 1, can_start_orientations: false, blocked_reason: 'website_direction_required' };
const STATUS = {
  // maybalotuixachgiare.com: effective v1, draft v2, growth open, 244 applied.
  1: { gate: false, unlocked: true, industry_init: { step0_ready: true }, strategy_init: { ...blockedSi }, strategy: { active_version: 1, draft_version: 2, active_legacy: false, draft_legacy: false, topics_summary: null }, coverage: { inventory_total: 985, evaluated: 985, by_state: { applied: 244, proposed: 4 } }, applied: 244 },
  // congtybalo.com: effective v1 and draft v2 (the audit case), 222 proposed keywords.
  2: { gate: true, unlocked: false, industry_init: { step0_ready: true }, strategy_init: { ...blockedSi }, strategy: { active_version: 1, draft_version: 2, active_legacy: false, draft_legacy: false, topics_summary: null }, coverage: { inventory_total: 1168, evaluated: 1168, by_state: { proposed: 222 } }, applied: 0 },
  // maytuicanvas: no effective strategy, a legacy draft v1.
  3: { gate: true, industry_init: { step0_ready: true }, strategy_init: { state: 'draft', can_start_orientations: false, blocked_reason: 'website_direction_required' }, strategy: { active_version: null, draft_version: 1, draft_legacy: true }, coverage: { inventory_total: 921, evaluated: 921, by_state: { proposed: 200 } } },
  4: { gate: true, industry_init: { step0_ready: true }, strategy_init: { state: 'draft', can_start_orientations: false, blocked_reason: 'website_direction_required' }, strategy: { active_version: null, draft_version: 3, draft_legacy: true }, coverage: { inventory_total: 292, evaluated: 292, by_state: { proposed: 256 } } },
  5: { gate: true, industry_init: { step0_ready: true }, strategy_init: { can_start_orientations: false, blocked_reason: 'website_direction_required' }, strategy: {}, coverage: {} },
  6: { gate: true, industry_init: { step0_ready: true }, strategy_init: { can_start_orientations: false, blocked_reason: 'website_direction_required' }, strategy: {}, coverage: {} },
};
const DOMAINS = { 1: 'maybalotuixachgiare.com', 2: 'congtybalo.com', 3: 'maytuicanvas.com', 4: 'xuongmaytuikhongdet.com', 5: 'mayhopphat.com', 6: 'baloquatang.net' };
const draftDir = (id) => ({ site_id: id, domain: DOMAINS[id], direction: null, direction_draft: `Nháp ${id}`, direction_status: 'draft', criteria_status: 'draft' });

function raw() {
  const ids = [1, 2, 3, 4, 5, 6];
  return {
    industries: [{ key: 'bags', name: 'Balo', site_ids: ids, summary: { available: true, key: 'bags', skill_catalog: { status: 'active' }, cluster_direction: { total: 6, confirmed: 0 }, sites: ids.map(draftDir) } }],
    sites: ids.map((id) => ({ site_id: id, domain: DOMAINS[id], industry_key: 'bags', binding: 'bound', direction: draftDir(id), status: STATUS[id] })),
    research: { gate_mode: 'advisory', clusters: [{ industry_context_key: 'bags', name: 'Balo', sites: ids.map((site_id) => ({ site_id })), open_session: null, current_snapshot: null,
      latest_session: { session_ref: 'mr_test', status: 'rejected', decided_at: '2026-12-19T10:00:00Z', findings: 49 } }] },
  };
}

test('Overview counts use the same effective definition as the module detail (audit: 0/6 vs effective v1)', async () => {
  const { buildWorkspace } = await load('workspaceModel.mjs');
  const { strategyAsset } = await load('assetModel.mjs');
  const ws = buildWorkspace(raw(), deriveLifecycle);
  assert.equal(ws.owner.strategyEffective, 2, 'maybalo and congtybalo have an effective v1');
  assert.equal(ws.owner.strategyPending, 2, 'drafts v2 count; legacy drafts are reference only');
  for (const row of ws.rows) {
    // Detail reads foundation.status(site) and runs the same function: Overview cell == detail summary.
    const detail = strategyAsset(STATUS[row.site_id], { total: 6, confirmed: 0 });
    assert.deepEqual(row.assets['master-strategy'].effective, detail.effective, `site ${row.site_id}`);
    assert.deepEqual(row.assets['master-strategy'].pending, detail.pending, `site ${row.site_id}`);
  }
  const cb = ws.rows.find((r) => r.site_id === 2).assets['master-strategy'];
  assert.equal(cb.effective.version, 1);
  assert.deepEqual(cb.pending.map((p) => p.kind), ['draft']);
  assert.match(cb.pending[0].label, /v2/);
  assert.equal(cb.blocked.action, 'Tạo Master Strategy mới', 'only creating a new strategy is restricted');
  assert.equal(cb.blocked.go, 'website-strategy');
  assert.match(cb.blocked.reason, /0\/6/);
});

test('legacy drafts are pending reference material, never an effective strategy', async () => {
  const { strategyAsset } = await load('assetModel.mjs');
  const a = strategyAsset(STATUS[3]);
  assert.equal(a.effective, null);
  assert.equal(a.pending[0].kind, 'legacy_draft');
  assert.match(a.pending[0].label, /Bản nháp cũ v1/);
  assert.equal(strategyAsset(STATUS[5]).effective, null);
  assert.equal(strategyAsset(STATUS[5]).pending, null);
});

test('a strategy draft without a business change is not something to review', async () => {
  const { strategyAsset } = await load('assetModel.mjs');
  const { compactStatus } = require('../src/shared/prepare-sources');
  const pending = (over) => strategyAsset(compactStatus({ strategy: { active_version: 1, draft_version: 2, ...over }, strategy_init: { state: 'confirmed', confirmed_version: 1 } })).pending;
  assert.equal(pending({ draft_has_changes: false }), null);
  assert.equal(pending({ draft_has_changes: true })[0].kind, 'draft');
  assert.equal(pending({})[0].kind, 'draft', 'an older server does not say: keep showing it');
});

test('missing Website Direction never hides or deactivates the effective strategy or applied keywords', async () => {
  const { buildWorkspace } = await load('workspaceModel.mjs');
  const ws = buildWorkspace(raw(), deriveLifecycle);
  assert.equal(ws.owner.directionEffective, 0);
  assert.equal(ws.owner.directionPending, 6);
  assert.equal(ws.owner.keywordEffective, 1, 'maybalo keeps 244 applied keywords');
  const kw = ws.rows.find((r) => r.site_id === 1).assets.foundation;
  assert.equal(kw.effective.applied, 244);
  assert.equal(kw.blocked, null);
  const cb = ws.rows.find((r) => r.site_id === 2).assets.foundation;
  assert.equal(cb.effective, null);
  assert.equal(cb.inventory.proposed, 222);
});

test('a closed research session stays readable and is not an approved snapshot', async () => {
  const { buildWorkspace } = await load('workspaceModel.mjs');
  const { researchAsset, assetLines } = await load('assetModel.mjs');
  const ws = buildWorkspace(raw(), deriveLifecycle);
  assert.equal(ws.owner.researchApproved, 0);
  assert.equal(ws.owner.researchLatestClosed, 1);
  const a = researchAsset(raw().research.clusters[0]);
  assert.equal(a.effective, null);
  assert.match(a.latest.label, /bị từ chối 2026-12-19 · 49 phát hiện vẫn xem được/);
  assert.equal(a.next, 'Xem phát hiện');
  assert.equal(assetLines(a).tone, 'none');
  assert.match(assetLines(a).sub, /49 phát hiện/);
});

test('loading and failed reads are not business states', async () => {
  const { assetLines, keywordAsset } = await load('assetModel.mjs');
  const { buildWorkspace } = await load('workspaceModel.mjs');
  assert.equal(assetLines(null).tone, 'loading');
  assert.equal(assetLines({ load: 'failed', loadError: 'timeout' }).tone, 'error');
  const r = raw();
  r.sites[1] = { ...r.sites[1], status: null, error: { message: 'upstream timeout' } };
  const ws = buildWorkspace(r, deriveLifecycle);
  const row = ws.rows.find((x) => x.site_id === 2);
  assert.equal(row.assets['master-strategy'].load, 'failed');
  assert.equal(row.assets.foundation.load, 'failed');
  assert.equal(ws.owner.strategyEffective, 1, 'an unreadable website is not counted either way');
  assert.equal(keywordAsset(STATUS[2], deriveLifecycle(STATUS[2])).blocked, null, 'confirmed strategy unlocks keyword review');
});

test('direction review suggestion is advisory and keeps the confirmed version effective', async () => {
  const { directionAsset } = await load('assetModel.mjs');
  const a = directionAsset({ site_id: 1, direction: 'Xưởng', direction_confirmed_at: '2026-12-01T00:00:00Z', criteria_status: 'confirmed', direction_lifecycle: { version: 2, review: 'review_suggested' } });
  assert.equal(a.effective.version, 2);
  assert.equal(a.pending, null);
  assert.match(a.review.label, /không bắt buộc/);
  assert.equal(a.next, 'Xem định hướng');
});

test('new weights alone are a proposal of the direction; equal ones are not', async () => {
  const { directionAsset } = await load('assetModel.mjs');
  const { compactSummary } = require('../src/shared/prepare-sources.js');
  const criteria = (core, geo) => [['core', core], ['geo', geo], ['traffic', 20], ['engagement', 20], ['expansion', 10]].map(([id, weight]) => ({ id, direction: `Nội dung ${id}`, weight }));
  const site = (draft) => compactSummary({ available: true, sites: [{ site_id: 1, direction: 'Xưởng', direction_draft: 'Xưởng', direction_confirmed_at: '2026-12-23T00:00:00Z', direction_status: 'confirmed', criteria_status: 'confirmed', criteria: criteria(30, 20), criteria_draft: draft }] }).sites[0];
  assert.equal(directionAsset(site(criteria(30, 20))).pending, null);
  assert.equal(directionAsset(site(null)).pending, null);
  const a = directionAsset(site(criteria(20, 30)));
  assert.match(a.pending[0].label, /tỷ trọng/);
  assert.equal(a.next, 'Xem đề xuất thay đổi');
  assert.ok(a.effective, 'the confirmed direction stays in effect');
});
