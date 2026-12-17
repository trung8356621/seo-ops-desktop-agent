'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Industry } = require('../src/main/adapters/seo-ops/industry');
const {
  wrapReadOnlyCall,
  previewGroupDirections,
  loadMarketResearchPair,
} = require('../src/main/adapters/seo-ops/industry-direction-preview');
const { taskPrompt } = require('../src/main/adapters/seo-ops/foundation');
const { parseIndustryResult } = require('../src/main/adapters/seo-ops/industry');
const { WEBSITE_STRATEGY_CRITERIA } = require('../src/shared/website-strategy');

const FIXTURE = path.join(__dirname, 'fixtures', 'industry-direction-live-b2b-bags.json');
const EXP = 'D:/AI-Workspace/seo-ops/prepare-unified-ui-2026-12-16/market-research-ab-test';

function liveContext() {
  return JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
}

function mockDirections(sites) {
  return {
    directions: sites.map((s) => ({
      site_id: s.site_id,
      direction: `${s.domain} mock direction`,
      criteria: WEBSITE_STRATEGY_CRITERIA.map((c, i) => ({
        id: c.id,
        direction: `${s.domain} ${c.id}`,
        weight: i === 0 ? 40 : 15,
      })),
    })),
  };
}

describe('industry direction preview isolation', () => {
  it('rejects production mutation methods and records only GET reads', async () => {
    const calls = [];
    const wrapped = wrapReadOnlyCall(async (workflow, action, method) => {
      calls.push({ workflow, action, method });
      return { ok: true };
    });
    await wrapped('industry', 'direction-context', 'GET', { key: 'bags' });
    await assert.rejects(() => wrapped('industry', 'direction-draft-save', 'POST', {}), /cấm POST/);
    await assert.rejects(() => wrapped('industry', 'direction-confirm', 'POST', {}), /cấm POST/);
    assert.deepEqual(calls.map((c) => `${c.method} ${c.action}`), ['GET direction-context']);
    assert.deepEqual(wrapped.log.map((c) => `${c.method} ${c.action}`), [
      'GET direction-context',
      'POST direction-draft-save',
      'POST direction-confirm',
    ]);
  });

  it('compiles the production prompt, writes local artifacts, and never persists', async () => {
    const ctx = liveContext();
    const calls = [];
    const runCalls = [];
    const industry = new Industry({
      call: async (workflow, action, method, data) => {
        calls.push({ workflow, action, method, data });
        if (action === 'direction-context' && method === 'GET') return ctx;
        throw new Error(`unexpected ${method} ${action}`);
      },
      runTask: async (req) => {
        runCalls.push(req);
        const payload = req.workspaceFiles
          ? JSON.parse(req.workspaceFiles[0].content)
          : JSON.parse(req.prompt.match(/<manager_task[\s\S]*?>\n([\s\S]*?)\n<\/manager_task>/)[1]);
        return { conversationId: 'preview-1', text: `\`\`\`manager-task\n${JSON.stringify(mockDirections(payload.sites))}\n\`\`\`` };
      },
    });
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dir-preview-'));
    const compiledOnly = await industry.previewGroupDirections({
      key: ctx.industry_key,
      outDir,
      branch: 'A',
      executeProvider: false,
    });
    assert.equal(compiledOnly.persist, false);
    assert.equal(compiledOnly.executed_provider, false);
    assert.equal(runCalls.length, 0);
    assert.equal(calls.every((c) => c.method === 'GET'), true);
    assert.equal(fs.existsSync(path.join(compiledOnly.runDir, 'site-01', 'input.json')), true);
    assert.equal(fs.existsSync(path.join(compiledOnly.runDir, 'site-01', 'prompt.md')), true);
    assert.equal(fs.existsSync(path.join(compiledOnly.runDir, 'site-01', 'output.json')), false);
    const input = JSON.parse(fs.readFileSync(path.join(compiledOnly.runDir, 'group', 'input.json'), 'utf8'));
    assert.equal(input.industry.discovery.length, 44);
    assert.equal(input.industry.breakout.length, 40);
    assert.equal(input.skill_nodes.length, 9);
    const prompt = fs.readFileSync(path.join(compiledOnly.runDir, 'group', 'prompt.md'), 'utf8');
    assert.match(prompt, /industry\.group_directions/);
    assert.match(prompt, /core, geo, traffic, engagement, expansion/);

    await assert.rejects(() => industry.previewGroupDirections({
      key: ctx.industry_key, context: ctx, outDir, executeProvider: true, provider: 'mock-acp',
    }), /Owner duyệt/);
    const executed = await industry.previewGroupDirections({
      key: ctx.industry_key,
      context: ctx,
      outDir,
      branch: 'A',
      executeProvider: true,
      ownerApproved: true,
      provider: 'mock-acp',
    });
    assert.equal(executed.executed_provider, true);
    assert.equal(executed.persist, false);
    assert.equal(runCalls.length, 1);
    assert.equal(runCalls[0].kind, 'industry.group_directions.preview');
    assert.ok(runCalls[0].workspaceFiles);
    assert.equal(calls.some((c) => c.action === 'direction-draft-save' || c.action === 'direction-confirm'), false);
    assert.equal(fs.existsSync(path.join(executed.runDir, 'site-05', 'output.json')), true);
    assert.notEqual(executed.runDir, compiledOnly.runDir);
  });

  it('keeps previous run folders and does not write production data when the provider fails', async () => {
    const ctx = liveContext();
    const calls = [];
    const industry = new Industry({
      call: async (workflow, action, method) => {
        calls.push(`${method} ${action}`);
        if (action === 'direction-context') return ctx;
        throw new Error(`unexpected ${method} ${action}`);
      },
      runTask: async () => { throw new Error('provider failed'); },
    });
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dir-preview-fail-'));
    const first = await industry.previewGroupDirections({ key: ctx.industry_key, context: ctx, outDir, executeProvider: false });
    const marker = path.join(first.runDir, 'site-01', 'input.json');
    const before = fs.readFileSync(marker, 'utf8');
    await assert.rejects(() => industry.previewGroupDirections({
      key: ctx.industry_key, context: ctx, outDir, executeProvider: true, ownerApproved: true, provider: 'mock-acp',
    }), /provider failed/);
    assert.equal(fs.readFileSync(marker, 'utf8'), before);
    const runs = fs.readdirSync(outDir).filter((n) => n.startsWith('run-'));
    assert.equal(runs.length, 2);
    assert.equal(calls.every((c) => c.startsWith('GET ') || c === 'GET direction-context'), true);
    assert.equal(calls.includes('POST direction-draft-save'), false);
  });

  it('loads Pilot JSON without rewriting finding IDs', () => {
    const pair = loadMarketResearchPair(
      path.join(EXP, 'inputs/pilot-01/market-research-context.json'),
      path.join(EXP, 'inputs/pilot-02/market-research-context.json'),
    );
    assert.equal(pair.pilot_01.schema, 'seo-ops.market-research-context.v1');
    assert.equal(pair.pilot_02.schema, 'seo-ops.market-research.pilot02.context.v1');
    assert.ok(pair.preserved_finding_ids.includes('O01') || pair.preserved_finding_ids.some((id) => /^O0/.test(id)));
    assert.ok(pair.preserved_finding_ids.includes('D1-CORE-01'));
    assert.equal(pair.pilot_01.step2_guardrails.do_not_use_for.includes('weights'), true);
  });

  it('compile-only preview helper can inject market research without changing criteria ids', async () => {
    const ctx = liveContext();
    const pair = loadMarketResearchPair(
      path.join(EXP, 'inputs/pilot-01/market-research-context.json'),
      path.join(EXP, 'inputs/pilot-02/market-research-context.json'),
    );
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dir-preview-b-'));
    const out = await previewGroupDirections({
      context: ctx,
      taskPrompt,
      parseIndustryResult,
      outDir,
      branch: 'B',
      marketResearch: { pilot_01: pair.pilot_01, pilot_02: pair.pilot_02 },
      executeProvider: false,
    });
    const payload = JSON.parse(fs.readFileSync(path.join(out.runDir, 'group', 'input.json'), 'utf8'));
    assert.equal(payload.market_research.pilot_01.schema, pair.pilot_01.schema);
    assert.equal(payload.criteria_definitions.length, 5);
    assert.deepEqual(payload.criteria_definitions.map((c) => c.id), ['core', 'geo', 'traffic', 'engagement', 'expansion']);
    const prompt = fs.readFileSync(path.join(out.runDir, 'group', 'prompt.md'), 'utf8');
    assert.match(prompt, /do not turn research directions into new criteria/i);
  });
});
