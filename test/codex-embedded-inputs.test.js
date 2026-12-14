'use strict';

// B-KF-16 follow-up (Owner: Codex may read the research inputs SEO-OPS provides, no general shell):
// isolated task inputs go to Codex as ACP embedded resources read by the app; the shell stays rejected.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { collectEmbeddedInputs } = require('../src/main/acp/embedded-inputs');
const { decidePermission } = require('../src/main/acp/permission-policy');
const { SessionService } = require('../src/main/session-service');
const { LocalDb, SqliteConversationStore } = require('../src/main/store/local-db');
const { AcpConnection } = require('../src/main/acp/acp-client');

const MOCK = path.join(__dirname, 'mock-acp-agent.js');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function workspace() {
  const base = tmp('emb-');
  const ws = path.join(base, 'site-2', 'openai-codex-kf-bench');
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, 'survey-batch-keywords.json'), '{"keywords":[{"ref":"keyword:1","phrase":"balo"}]}');
  fs.writeFileSync(path.join(ws, 'survey-site-context.json'), '{"site":"x"}');
  fs.writeFileSync(path.join(ws, 'unreferenced.json'), '{"x":1}');
  fs.writeFileSync(path.join(base, 'secret.json'), '{"secret":"outside"}');
  return { base, ws };
}

test('valid read: only files the prompt names, from the workspace itself, exact content, file:// URI', () => {
  const { ws } = workspace();
  const out = collectEmbeddedInputs(ws, 'Read ./survey-batch-keywords.json and ./survey-site-context.json.');
  assert.deepEqual(out.files.map((f) => f.name), ['survey-batch-keywords.json', 'survey-site-context.json']);
  assert.equal(out.resources[0].text, '{"keywords":[{"ref":"keyword:1","phrase":"balo"}]}');
  assert.match(out.resources[0].uri, /^file:\/\/\/.*openai-codex-kf-bench\/survey-batch-keywords\.json$/);
  assert.equal(out.resources[0].mimeType, 'application/json');
  assert.ok(!out.files.some((f) => f.name === 'unreferenced.json'), 'files the prompt does not name are not sent');
});

test('escape attempts: traversal, absolute paths, chaining text, executables, junction, hard link, oversized', () => {
  const { base, ws } = workspace();
  const outside = path.join(base, 'secret.json');
  // Traversal / absolute / chaining in the prompt never resolve anything: only directory entries are considered.
  const hostile = `../secret.json ..\\secret.json ${outside} C:\\Windows\\win.ini survey-site-context.json; Remove-Item * | cmd /c calc && type ..\\secret.json`;
  // Executables / scripts are never attached even when named.
  fs.writeFileSync(path.join(ws, 'run.ps1'), 'Remove-Item *');
  fs.writeFileSync(path.join(ws, 'tool.exe'), 'MZ');
  // Junction to a directory outside the workspace (no privilege needed on Windows).
  fs.mkdirSync(path.join(base, 'outdir'));
  fs.writeFileSync(path.join(base, 'outdir', 'leak.json'), '{"leak":true}');
  fs.symlinkSync(path.join(base, 'outdir'), path.join(ws, 'outdir'), 'junction');
  // Hard link to a file outside the workspace.
  fs.linkSync(outside, path.join(ws, 'linked.json'));
  // Oversized input (e.g. a full inventory the prompt says not to open).
  fs.writeFileSync(path.join(ws, 'big.jsonl'), 'x'.repeat(2048));
  let fileLink = false;
  try { fs.symlinkSync(outside, path.join(ws, 'sym.json'), 'file'); fileLink = true; } catch { /* needs privilege on Windows */ }
  const out = collectEmbeddedInputs(ws, `${hostile} run.ps1 tool.exe outdir/leak.json outdir\\leak.json linked.json big.jsonl sym.json`, { maxFileBytes: 1024 });
  assert.deepEqual(out.files.map((f) => f.name), ['survey-site-context.json'], 'only the regular referenced workspace file');
  const all = out.resources.map((r) => r.text).join('\n');
  assert.doesNotMatch(all, /outside|leak|Remove-Item|MZ/);
  const skipped = Object.fromEntries(out.skipped.map((s) => [s.name, s.reason]));
  assert.equal(skipped['linked.json'], 'hard_link');
  assert.equal(skipped['big.jsonl'], 'too_large');
  assert.ok(!('outdir' in skipped) || skipped.outdir === 'not_regular_file');
  if (fileLink) assert.equal(skipped['sym.json'], 'not_regular_file');
});

test('workspace junctioned out of the app workspace root → nothing is read', () => {
  const { base, ws } = workspace();
  const appRoot = path.join(base, 'site-2');
  const elsewhere = tmp('emb-out-');
  fs.writeFileSync(path.join(elsewhere, 'survey-site-context.json'), '{"private":true}');
  const alias = path.join(appRoot, 'junctioned-kf-bench');
  fs.symlinkSync(elsewhere, alias, 'junction');
  const out = collectEmbeddedInputs(alias, 'survey-site-context.json', { allowedRoot: appRoot });
  assert.equal(out.resources.length, 0);
  assert.equal(out.skipped[0].reason, 'workspace_outside_root');
  const ok = collectEmbeddedInputs(ws, 'survey-site-context.json', { allowedRoot: appRoot });
  assert.deepEqual(ok.files.map((f) => f.name), ['survey-site-context.json']);
});

test('permission policy is unchanged: any shell read is still rejected', () => {
  const params = { toolCall: { title: 'Get-Content -Raw ./survey-batch-keywords.json', kind: 'execute', rawInput: { command: 'Get-Content -Raw ./survey-batch-keywords.json', cwd: '.' } }, options: [{ optionId: 'a', kind: 'allow_once' }, { optionId: 'r', kind: 'reject_once' }] };
  assert.equal(decidePermission(params, { autoAllowSeoTools: true }).decision, 'reject');
});

// ---- Integration through SessionService + ACP (mock agent behaves like Codex: shell read unless inputs are attached)
function service({ taskInputs = 'embedded', env = {} } = {}) {
  const dir = tmp('emb-svc-');
  const ldb = new LocalDb(path.join(dir, 'nm.sqlite'));
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/context')) return { ok: true, json: async () => ({ version: 'v', content_sha256: 'c', files: [] }) };
    const body = JSON.parse(init.body);
    const result = {
      initialize: { protocolVersion: '2025-03-26', serverInfo: { name: 'seo-ops' }, connection: { id: 17, name: 'mgr', scopes: ['seo:analysis:read'], read_only: true, account_owner_id: 2, site_id: null } },
      'tools/list': { tools: [{ name: 'seo.site_list' }] },
      'tools/call': { structuredContent: { sites: [{ site_id: 3, domain: 'a.test', status: 'active', primary_language: 'vi', languages: [{ code: 'vi' }] }], connection_site_id: null } },
    }[body.method];
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  const provider = {
    id: 'mock-codex', kind: 'acp', label: 'Mock Codex', billing: 'none', ...(taskInputs ? { taskInputs } : {}),
    detect: async () => ({ available: true, version: 'mock' }),
    availability: async () => ({ status: 'available', version: 'mock' }),
    connect: (_d, policy) => new AcpConnection({ clientInfo: { name: 't', version: '0' }, policy, spawn: () => spawn(process.execPath, [MOCK], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MOCK_ABORT_ON_REJECT: '1', ...env } }) }),
  };
  const svc = new SessionService({
    settingsStore: { get: () => ({ baseUrl: 'https://seo.test', autoAllowSeoTools: true }), getKey: () => 'k' },
    conversations: new SqliteConversationStore(ldb), localDb: ldb, providers: [provider], workspaceRoot: path.join(dir, 'w'), emit: () => {}, fetchImpl,
  });
  return { svc, ldb, dump: path.join(dir, 'prompt.json') };
}
const PROMPT = '<manager_task kind="link_pool.replenish">\n{"candidates":[{"article_id":1,"inbound":0,"focus_keyword":"a"}]}\n</manager_task>\nRead ./survey-batch-keywords.json first.';
const FILES = [{ path: 'survey-batch-keywords.json', content: '{"keywords":[1]}' }];
const req = (extra = {}) => ({ siteId: 3, dataLanguage: 'vi', provider: 'mock-codex', kind: 'foundation.survey.benchmark', title: 'b', prompt: PROMPT, workspaceFiles: FILES, workspaceScope: 'kf-bench', ...extra });

test('Codex-like provider: inputs attached as embedded resources → task completes with no shell request', async () => {
  const { svc, ldb, dump } = service({ env: {} });
  process.env.MOCK_DUMP_PROMPT = dump;
  try {
    await svc.connectSeoOps();
    const out = await svc.runTask(req());
    assert.match(out.text, /manager-task/);
    assert.deepEqual(out.metrics.embeddedInputs.files, [{ name: 'survey-batch-keywords.json', bytes: 16 }]);
    const blocks = JSON.parse(fs.readFileSync(dump, 'utf8'));
    assert.deepEqual(blocks.map((b) => b.type), ['resource', 'text', 'text']);
    assert.equal(blocks[0].resource.text, '{"keywords":[1]}');
    assert.match(blocks[1].text, /Shell commands are not available/);
    assert.equal(blocks[2].text, PROMPT, 'task prompt unchanged');
  } finally { delete process.env.MOCK_DUMP_PROMPT; svc.shutdown(); ldb.close(); }
});

test('Codex-like provider still trying the shell is still rejected (no shell opened) → provider_stopped', async () => {
  const { svc, ldb } = service({ env: { MOCK_SHELL_ANYWAY: '1' } });
  try {
    await svc.connectSeoOps();
    const err = await svc.runTask(req()).then(() => null, (e) => e);
    assert.equal(err && err.kind, 'provider_stopped');
  } finally { svc.shutdown(); ldb.close(); }
});

test('agent without embeddedContext capability → clear unsupported error, nothing sent', async () => {
  const { svc, ldb } = service({ env: { MOCK_NO_EMBEDDED: '1' } });
  try {
    await svc.connectSeoOps();
    const err = await svc.runTask(req()).then(() => null, (e) => e);
    assert.equal(err && err.kind, 'unsupported');
    assert.match(err.message, /embedded context/);
  } finally { svc.shutdown(); ldb.close(); }
});

test('providers without taskInputs (e.g. OpenCode) keep the single text prompt', async () => {
  const { svc, ldb, dump } = service({ taskInputs: null, env: { MOCK_ABORT_ON_REJECT: '0' } });
  process.env.MOCK_DUMP_PROMPT = dump;
  try {
    await svc.connectSeoOps();
    await svc.runTask(req());
    const blocks = JSON.parse(fs.readFileSync(dump, 'utf8'));
    assert.deepEqual(blocks.map((b) => b.type), ['text']);
  } finally { delete process.env.MOCK_DUMP_PROMPT; svc.shutdown(); ldb.close(); }
});

test('Owner transport experiment: OpenCode-like provider (file default) gets embedded resources only when the task opts in', async () => {
  const { svc, ldb, dump } = service({ taskInputs: null, env: { MOCK_ABORT_ON_REJECT: '0' } });
  process.env.MOCK_DUMP_PROMPT = dump;
  try {
    await svc.connectSeoOps();
    const out = await svc.runTask(req({ taskInputs: 'embedded' }));
    assert.deepEqual(out.metrics.embeddedInputs.files, [{ name: 'survey-batch-keywords.json', bytes: 16 }]);
    const blocks = JSON.parse(fs.readFileSync(dump, 'utf8'));
    assert.deepEqual(blocks.map((b) => b.type), ['resource', 'text', 'text']);
    assert.equal(blocks[2].text, PROMPT, 'task prompt unchanged');
    // Not opted in, or not an isolated task workspace, or an unknown value → provider default (single text prompt).
    for (const extra of [{}, { taskInputs: 'shell' }, { taskInputs: 'embedded', workspaceScope: null }]) {
      await svc.runTask(req(extra));
      assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')).map((b) => b.type), ['text'], JSON.stringify(extra));
    }
  } finally { delete process.env.MOCK_DUMP_PROMPT; svc.shutdown(); ldb.close(); }
});

test('Owner transport experiment: agent without embeddedContext still refuses clearly (no silent fallback)', async () => {
  const { svc, ldb } = service({ taskInputs: null, env: { MOCK_NO_EMBEDDED: '1' } });
  try {
    await svc.connectSeoOps();
    const err = await svc.runTask(req({ taskInputs: 'embedded' })).then(() => null, (e) => e);
    assert.equal(err && err.kind, 'unsupported');
  } finally { svc.shutdown(); ldb.close(); }
});

test('KF V6 live regression: Antigravity task inputs are app-read embedded resources (agy >= 1.5.30 asks for every read_file)', () => {
  const { buildProviders } = require('../src/main/providers');
  const dir = tmp('agy-embedded-');
  const providers = buildProviders({ settings: () => ({}), runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045', env: { PATH: '' } });
  const agy = providers.find((p) => p.id === 'google-antigravity');
  assert.equal(agy.taskInputs, 'embedded');
  // The read_file permission agy 1.5.30 now requests stays rejected: the policy itself is not widened.
  const params = { toolCall: { title: 'File ../../workspaces/p/site-2/language-vi/google-antigravity-kf-survey/survey-batch-keywords.json', kind: 'read', name: 'read_file', rawInput: { Path: 'C:\\x\\survey-batch-keywords.json' } },
    options: [{ optionId: 'a', kind: 'allow_once' }, { optionId: 'r', kind: 'reject_once' }] };
  assert.equal(decidePermission(params, { autoAllowSeoTools: true }).decision, 'reject');
  // The four survey inputs the V6 prompt references are attached (direct children of the isolated workspace only).
  const root = tmp('agy-ws-');
  const ws = path.join(root, 'p', 'site-2', 'language-vi', 'google-antigravity-kf-survey');
  fs.mkdirSync(ws, { recursive: true });
  for (const n of ['survey-batch-keywords.json', 'survey-skill-catalog.json', 'survey-master-strategy.json', 'survey-site-context.json']) fs.writeFileSync(path.join(ws, n), '{}');
  fs.writeFileSync(path.join(ws, '.env'), 'SECRET=1');
  const prompt = 'Read once:\n- ./survey-batch-keywords.json\n- ./survey-skill-catalog.json\n- ./survey-master-strategy.json\n- ./survey-site-context.json\n.env';
  const got = collectEmbeddedInputs(ws, prompt, { allowedRoot: root });
  assert.deepEqual(got.files.map((f) => f.name).sort(), ['survey-batch-keywords.json', 'survey-master-strategy.json', 'survey-site-context.json', 'survey-skill-catalog.json']);
});

test('Master Strategy file-backed inputs attach as embedded resources under isolated workspaceScope; empty provider is rejected', async () => {
  const { svc, ldb, dump } = service({ env: {} });
  process.env.MOCK_DUMP_PROMPT = dump;
  try {
    await svc.connectSeoOps();
    const err = await svc.runTask(req({ provider: '' })).then(() => null, (e) => e);
    assert.equal(err && err.kind, 'unavailable');
    assert.match(err.message, /Chưa chọn Agent Provider/);

    const out = await svc.runTask(req({
      workspaceScope: 'ms-orientations',
      workspaceFiles: [{ path: 'foundation-orientations-input.json', content: '{"ok":true}' }],
      prompt: 'READ ./foundation-orientations-input.json before answering.',
    }));
    assert.deepEqual(out.metrics.embeddedInputs.files, [{ name: 'foundation-orientations-input.json', bytes: 11 }]);
  } finally { delete process.env.MOCK_DUMP_PROMPT; svc.shutdown(); ldb.close(); }
});
