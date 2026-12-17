'use strict';

/**
 * Isolated Website Direction preview. Compiles the same Step 2 prompt as production Generate,
 * optionally calls Native Agent Runtime, and writes artifacts locally. Never persists drafts.
 */
const fs = require('node:fs');
const path = require('node:path');
const { compileGroupDirectionsPayload, prepareGroupDirectionsRuntimePrompt, MAX_PAYLOAD_CHARS } = require('./industry-direction-payload');
const { WEBSITE_STRATEGY_CRITERIA, validateAgentStrategyOutput } = require('../../../shared/website-strategy');

const READ_ACTIONS = new Set(['direction-context', 'summary']);
const MUTATION_ACTIONS = new Set([
  'direction-draft-save', 'direction-confirm', 'persist', 'activate', 'generate',
  'bind-site', 'confirm-site', 'confirm-setup', 'group-proposal-save', 'group-proposal-confirm',
  'skill-catalog-save', 'skill-catalog-activate',
]);

function tagged(kind, message, extra = {}) {
  return Object.assign(new Error(message), { kind, ...extra });
}

function wrapReadOnlyCall(call) {
  const log = [];
  const wrapped = async (workflow, action, method, data) => {
    const verb = String(method || 'GET').toUpperCase();
    log.push({ workflow, action, method: verb });
    if (verb !== 'GET') {
      throw tagged('rejected', `Preview cấm ${verb} ${workflow}/${action} — không ghi production.`);
    }
    if (workflow === 'industry' && MUTATION_ACTIONS.has(action)) {
      throw tagged('rejected', `Preview cấm industry/${action}.`);
    }
    if (workflow === 'industry' && !READ_ACTIONS.has(action) && action !== 'direction-context') {
      // Allow other GET industry reads if a future compiler needs them; still no writes.
    }
    return call(workflow, action, method, data);
  };
  wrapped.log = log;
  return wrapped;
}

function assertNoMutation(callLog) {
  const bad = (callLog || []).filter((c) => String(c.method || '').toUpperCase() !== 'GET' || MUTATION_ACTIONS.has(c.action));
  if (bad.length) {
    throw tagged('rejected', `Preview phát hiện mutation: ${bad.map((c) => `${c.method} ${c.action}`).join(', ')}`);
  }
}

function siteFolder(siteId) {
  return `site-${String(siteId).padStart(2, '0')}`;
}

function allocateRunDir(baseDir) {
  fs.mkdirSync(baseDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let dir = path.join(baseDir, `run-${stamp}`);
  let n = 2;
  while (fs.existsSync(dir)) {
    dir = path.join(baseDir, `run-${stamp}-${n}`);
    n += 1;
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, String(text), 'utf8');
}

function loadJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function validateMarketResearch(raw, label) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw tagged('unsupported', `${label} không phải JSON object.`);
  }
  if (!raw.schema) throw tagged('unsupported', `${label} thiếu schema.`);
  return raw;
}

function loadMarketResearchPair(pilot01Path, pilot02Path) {
  const pilot01 = validateMarketResearch(loadJson(pilot01Path), 'Pilot 01');
  const pilot02 = validateMarketResearch(loadJson(pilot02Path), 'Pilot 02');
  return {
    pilot_01: pilot01,
    pilot_02: pilot02,
    preserved_finding_ids: collectFindingIds(pilot01, pilot02),
  };
}

function collectFindingIds(pilot01, pilot02) {
  const ids = [];
  for (const opp of Array.isArray(pilot01.opportunities) ? pilot01.opportunities : []) {
    if (opp && opp.id) ids.push(String(opp.id));
  }
  for (const dir of Array.isArray(pilot02.directions) ? pilot02.directions : []) {
    for (const finding of Array.isArray(dir.findings) ? dir.findings : []) {
      if (finding && finding.id) ids.push(String(finding.id));
    }
  }
  return ids;
}

function compilePreviewTask({ context, taskPrompt, marketResearch = null }) {
  const compiled = compileGroupDirectionsPayload(context, {
    criteria: WEBSITE_STRATEGY_CRITERIA,
    marketResearch,
  });
  if (compiled.chars > MAX_PAYLOAD_CHARS) {
    throw tagged('unsupported', `Context định hướng nhóm vẫn quá lớn sau khi chuẩn hóa (${compiled.chars} ký tự).`);
  }
  const inlinePrompt = taskPrompt('industry.group_directions', compiled.payload, compiled.rules);
  const runtime = prepareGroupDirectionsRuntimePrompt({
    payload: compiled.payload,
    rules: compiled.rules,
    inlinePrompt,
  });
  return { ...compiled, inlinePrompt, runtime };
}

function writeBranchArtifacts({ runDir, context, compiled, branch, extraMeta = {} }) {
  const allowed = new Set((compiled.payload.sites || []).map((s) => Number(s.site_id)));
  const sites = (Array.isArray(context.sites) ? context.sites : []).filter((s) => allowed.has(Number(s.site_id)));
  writeJson(path.join(runDir, 'group', 'input.json'), compiled.payload);
  writeText(path.join(runDir, 'group', 'prompt.md'), compiled.runtime.fileBacked
    ? `${compiled.runtime.prompt}\n\n<!-- payload file: ${compiled.runtime.workspaceFiles[0].path} -->\n`
    : compiled.inlinePrompt);
  if (compiled.runtime.fileBacked) {
    writeText(path.join(runDir, 'group', compiled.runtime.workspaceFiles[0].path), compiled.runtime.workspaceFiles[0].content);
  }
  writeJson(path.join(runDir, 'group', 'metadata.json'), {
    branch,
    persist: false,
    production_write: false,
    file_backed: compiled.runtime.fileBacked,
    payload_chars: compiled.chars,
    site_ids: sites.map((s) => s.site_id),
    ...extraMeta,
  });
  for (const site of sites) {
    const dir = path.join(runDir, siteFolder(site.site_id));
    const sitePayload = (compiled.payload.sites || []).find((s) => Number(s.site_id) === Number(site.site_id)) || null;
    writeJson(path.join(dir, 'input.json'), {
      branch,
      focus_site_id: site.site_id,
      domain: site.domain,
      group_payload: compiled.payload,
      site_profile: sitePayload,
    });
    writeText(path.join(dir, 'prompt.md'), compiled.runtime.fileBacked ? compiled.runtime.prompt : compiled.inlinePrompt);
    writeJson(path.join(dir, 'metadata.json'), {
      branch,
      site_id: site.site_id,
      domain: site.domain,
      persist: false,
      production_write: false,
      independent_from_other_branches: true,
      note: 'Step 2 remains a group task: this folder stores the shared group prompt plus the site slice.',
      ...extraMeta,
    });
  }
}

function writeBranchOutputs({ runDir, items, rawText, conversationId }) {
  writeJson(path.join(runDir, 'group', 'output.json'), { directions: items, conversationId: conversationId || null });
  writeText(path.join(runDir, 'group', 'output.raw.txt'), rawText || '');
  for (const item of items) {
    writeJson(path.join(runDir, siteFolder(item.site_id), 'output.json'), item);
  }
}

async function previewGroupDirections({
  context,
  taskPrompt,
  parseIndustryResult,
  runTask = null,
  outDir,
  branch = 'A',
  marketResearch = null,
  executeProvider = false,
  provider = null,
  dataLanguage = 'all',
  model = null,
  callLog = [],
}) {
  if (!context || !Array.isArray(context.sites) || !context.sites.length) {
    throw tagged('unsupported', 'Preview thiếu direction-context.');
  }
  if (!outDir) throw tagged('unsupported', 'Preview thiếu thư mục local.');
  const compiled = compilePreviewTask({ context, taskPrompt, marketResearch });
  const runDir = allocateRunDir(outDir);
  const startedAt = new Date().toISOString();
  writeBranchArtifacts({
    runDir,
    context,
    compiled,
    branch,
    extraMeta: {
      started_at: startedAt,
      execute_provider: executeProvider === true,
      provider: provider || null,
      model: model || null,
      market_research: !!marketResearch,
    },
  });

  if (!executeProvider) {
    return {
      ok: true,
      preview: true,
      persist: false,
      executed_provider: false,
      runDir,
      payload: compiled.payload,
      prompt: compiled.runtime.prompt,
      inlinePrompt: compiled.inlinePrompt,
      fileBacked: compiled.runtime.fileBacked,
      callLog,
    };
  }

  if (typeof runTask !== 'function') throw tagged('unavailable', 'Preview execute cần Native Agent Runtime.');
  if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');

  let out;
  try {
    out = await runTask({
      siteId: null,
      dataLanguage: dataLanguage || 'all',
      provider,
      kind: 'industry.group_directions.preview',
      title: `Website Strategy preview · ${branch}`,
      prompt: compiled.runtime.prompt,
      workspaceFiles: compiled.runtime.workspaceFiles,
    });
  } catch (err) {
    writeJson(path.join(runDir, 'group', 'error.json'), {
      at: new Date().toISOString(),
      message: err && err.message ? err.message : String(err),
      persist: false,
    });
    throw err;
  }

  const parsed = parseIndustryResult(out.text);
  const checked = validateAgentStrategyOutput(parsed, compiled.payload.sites || context.sites);
  if (!checked.ok) {
    writeJson(path.join(runDir, 'group', 'error.json'), { at: new Date().toISOString(), message: checked.error, persist: false });
    throw tagged('unsupported', checked.error);
  }
  writeBranchOutputs({ runDir, items: checked.items, rawText: out.text, conversationId: out.conversationId });
  return {
    ok: true,
    preview: true,
    persist: false,
    executed_provider: true,
    runDir,
    items: checked.items,
    conversationId: out.conversationId || null,
    callLog,
  };
}

module.exports = {
  wrapReadOnlyCall,
  assertNoMutation,
  previewGroupDirections,
  compilePreviewTask,
  loadMarketResearchPair,
  allocateRunDir,
  siteFolder,
  READ_ACTIONS,
  MUTATION_ACTIONS,
};
