'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { decidePermission, matchSeoOpsTool } = require('../src/main/acp/permission-policy');
const { filteredEnv } = require('../src/main/runtime/env');
const { agyAcpArgs, resolveAgyBinary } = require('../src/main/runtime/process-manager');
const { ConversationStore, profileIdFor } = require('../src/main/store/conversation-store');
const { syncSkills } = require('../src/main/seoops/skill-sync');
const { SeoOpsMcpClient, normalizeBaseUrl } = require('../src/main/seoops/mcp-client');

const opts = [{ optionId: 'a', kind: 'allow_once' }, { optionId: 'r', kind: 'reject_once' }];

test('permission policy: only exact SEO-OPS read tools pass', () => {
  assert.equal(decidePermission({ toolCall: { title: 'seo-ops/seo.data_read' }, options: opts }, { autoAllowSeoTools: true }).decision, 'allow');
  assert.equal(decidePermission({ toolCall: { title: 'seo.data_read' }, options: opts }, { autoAllowSeoTools: false }).decision, 'ask');
  for (const title of ['run_command', 'read_file C:/x/.env', 'seo.data_reader', 'seo.data_read_all', 'write_file seo.txt', 'article.result_write', 'project.item_skip']) {
    const d = decidePermission({ toolCall: { title }, options: opts }, { autoAllowSeoTools: true });
    assert.equal(d.decision, 'reject', title);
    assert.equal(d.optionId, 'r');
  }
  assert.equal(matchSeoOpsTool({ rawInput: { tool: 'seo.context_prepare' } }), 'seo.context_prepare');
});

test('permission policy: native and agy-qualified SEO-OPS names map to the canonical read tool (B-08/B-11)', () => {
  for (const [title, tool] of [['seo_data_read', 'seo.data_read'], ['mcp_seo-ops_seo_site_list', 'seo.site_list'], ['Calling mcp_seo-ops_seo_context_prepare', 'seo.context_prepare'], ['mcp_seo-ops_connection_ping', 'connection.ping']]) {
    assert.equal(matchSeoOpsTool({ title }), tool, title);
    assert.equal(decidePermission({ toolCall: { title, kind: 'other' }, options: opts }, { autoAllowSeoTools: true }).decision, 'allow', title);
  }
  // Look-alikes from other servers or write tools stay rejected; non-read kinds are rejected whatever the title says.
  for (const toolCall of [{ title: 'mcp_other_seo_data_read' }, { title: 'evil_seo_data_read' }, { title: 'mcp_seo-ops_seo_data_reader' }, { title: 'mcp_seo-ops_article_result_write' },
    { title: 'seo_data_read', kind: 'execute' }, { title: 'mcp_seo-ops_seo_site_list', kind: 'edit' }, { title: 'run_command echo seo_data_read', kind: 'execute' }]) {
    assert.equal(decidePermission({ toolCall, options: opts }, { autoAllowSeoTools: true }).decision, 'reject', JSON.stringify(toolCall));
  }
});

test('mcp server entry asks SEO-OPS for native tool names and keeps site pinning', () => {
  const entry = new SeoOpsMcpClient({ baseUrl: 'https://seo-ops.example', apiKey: 'k' }).mcpServerEntry(5);
  const h = Object.fromEntries(entry.headers.map((x) => [x.name, x.value]));
  assert.equal(h['X-SEO-OPS-Tool-Names'], 'native');
  assert.equal(h['X-Site-Id'], '5');
  assert.equal(entry.name, 'seo-ops');
});

test('env filter removes paid-API and provider credentials', () => {
  const env = filteredEnv({ PATH: '/bin', GEMINI_API_KEY: 'x', openai_api_key: 'y', ANTHROPIC_API_KEY: 'z', GOOGLE_APPLICATION_CREDENTIALS: 'c', USERPROFILE: 'u' });
  assert.deepEqual(Object.keys(env).sort(), ['PATH', 'USERPROFILE']);
});

test('agy args: official acp interface, never skip permissions', () => {
  const args = agyAcpArgs({ sandbox: true, logFile: 'l.log' });
  assert.deepEqual(args, ['acp', '--process-per-session', '--sandbox', '--log-file', 'l.log']);
  assert.ok(!args.join(' ').includes('dangerously'));
  assert.ok(!agyAcpArgs({ sandbox: false }).includes('--sandbox'));
});

test('dedicated agy environment: own gemini dir + restrictive settings, never the personal folder (B-18)', () => {
  const { prepareAgyEnvironment, SETTINGS, APP_DATA_DIR } = require('../src/main/runtime/agy-environment');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-env-'));
  const home = path.join(tmp, 'home');
  const env = prepareAgyEnvironment(path.join(tmp, 'runtime'), { home });
  assert.ok(path.isAbsolute(env.geminiDir));
  assert.equal(env.appDataDir, APP_DATA_DIR);
  const written = JSON.parse(fs.readFileSync(env.settingsFile, 'utf8'));
  assert.deepEqual(written, JSON.parse(JSON.stringify(SETTINGS)));
  assert.equal(written.allowNonWorkspaceAccess, false);
  assert.equal(written.toolPermission, 'request-review');
  assert.notEqual(written.agentMode, 'auto');
  for (const rule of ['command(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)']) assert.ok(written.permissions.deny.includes(rule), rule);
  assert.equal(written.permissions.allow.length, 0);
  assert.deepEqual(written.permissions.ask, ['read_file(*)']);
  // Tampering is undone on the next spawn.
  fs.writeFileSync(env.settingsFile, '{"toolPermission":"always-proceed"}');
  prepareAgyEnvironment(path.join(tmp, 'runtime'), { home });
  assert.equal(JSON.parse(fs.readFileSync(env.settingsFile, 'utf8')).toolPermission, 'request-review');
  // The personal ~/.gemini (or anything inside it) is refused.
  assert.throws(() => prepareAgyEnvironment(path.join(home, '.gemini', 'x'), { home }), /personal/);
  const args = agyAcpArgs({ sandbox: true, logFile: 'l.log', environment: env });
  assert.deepEqual(args.slice(0, 3), ['acp', '--process-per-session', '--sandbox']);
  assert.equal(args[args.indexOf('--gemini-dir') + 1], env.geminiDir);
  assert.equal(args[args.indexOf('--app-data-dir') + 1], APP_DATA_DIR);
  assert.ok(args.includes('--include-default-customizations=false') && args.includes('--disable-telemetry'));
  assert.ok(!args.join(' ').includes('dangerously'));
  assert.throws(() => agyAcpArgs({ environment: { geminiDir: 'relative', appDataDir: 'x' } }), /absolute/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('agy binary resolution prefers configured path, then PATH, then installer default', () => {
  const exists = (p) => p === path.join('/opt/bin', 'agy');
  assert.equal(resolveAgyBinary('', { env: { PATH: '/opt/bin' }, platform: 'linux', exists }), path.join('/opt/bin', 'agy'));
  assert.equal(resolveAgyBinary('/custom/agy', { env: { PATH: '' }, platform: 'linux', exists: (p) => p === '/custom/agy' }), '/custom/agy');
  assert.equal(resolveAgyBinary('', { env: { PATH: '' }, platform: 'linux', exists: () => false }), null);
});

test('conversation store isolates profile / site / provider and rejects traversal', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-'));
  const store = new ConversationStore(root);
  const a = store.create('p1', 5, 'google-antigravity');
  store.create('p1', 6, 'google-antigravity');
  store.create('p2', 5, 'google-antigravity');
  store.create('p1', 5, 'mock-acp');
  assert.equal(store.list('p1', 5, 'google-antigravity').length, 1);
  assert.equal(store.get('p1', 6, 'google-antigravity', a.id), null);
  assert.equal(store.get('p2', 5, 'google-antigravity', a.id), null);
  assert.throws(() => store.get('p1', 5, 'google-antigravity', '../x'));
  assert.throws(() => store.list('../p', 5, 'x'));
  assert.notEqual(profileIdFor('https://a', { id: 1, account_owner_id: 2 }), profileIdFor('https://a', { id: 1, account_owner_id: 3 }));
  fs.rmSync(root, { recursive: true, force: true });
});

test('skill sync writes AGENTS.md + seo-analysis only, verifies sha256, refuses foreign urls', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const body = { 'AGENTS.md': '# A', 'seo-analysis/SKILL.md': '# S', 'content-project/SKILL.md': '# C' };
  const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const manifest = {
    version: 'v1', content_sha256: 'c1',
    files: Object.keys(body).map((p) => ({ path: p, url: `https://seo.test/api/v1/external-agent/context/files/${p}`, sha256: sha(body[p]) })),
  };
  const fetchImpl = async (url) => {
    if (url.endsWith('/context')) return { ok: true, json: async () => manifest };
    const p = url.split('/files/')[1];
    return { ok: true, arrayBuffer: async () => Buffer.from(body[p]) };
  };
  const r = await syncSkills({ discoveryUrl: 'https://seo.test/api/v1/external-agent/context', workspaceDir: dir, fetchImpl });
  assert.deepEqual(r.files.sort(), ['AGENTS.md', 'seo-analysis/SKILL.md']);
  assert.ok(!fs.existsSync(path.join(dir, 'content-project')));
  assert.equal((await syncSkills({ discoveryUrl: 'https://seo.test/api/v1/external-agent/context', workspaceDir: dir, fetchImpl })).cached, true);
  manifest.content_sha256 = 'c2';
  manifest.files[0].sha256 = 'bad';
  await assert.rejects(syncSkills({ discoveryUrl: 'https://seo.test/api/v1/external-agent/context', workspaceDir: dir, fetchImpl }), /sha256/);
  manifest.files[0] = { path: 'AGENTS.md', url: 'https://evil.test/AGENTS.md', sha256: sha('# A') };
  await assert.rejects(syncSkills({ discoveryUrl: 'https://seo.test/api/v1/external-agent/context', workspaceDir: dir, fetchImpl }), /foreign/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('SEO-OPS MCP client: https only, site-pinned ACP entry, 401 mapping', async () => {
  assert.throws(() => normalizeBaseUrl('http://seo.example.com'));
  assert.equal(normalizeBaseUrl('https://seo.example.com/x/'), 'https://seo.example.com');
  const client = new SeoOpsMcpClient({ baseUrl: 'https://seo.example.com', apiKey: 'k', fetchImpl: async () => ({ status: 401, json: async () => ({}) }) });
  const entry = client.mcpServerEntry(5);
  assert.equal(entry.type, 'http');
  assert.deepEqual(entry.headers.find((h) => h.name === 'X-Site-Id'), { name: 'X-Site-Id', value: '5' });
  await assert.rejects(client.connect(), (e) => e.kind === 'auth_required');
});

test('B-43: redirected %APPDATA% resolves to the physical package folder; plain paths stay unchanged', () => {
  const { resolvePhysicalDir } = require('../src/main/runtime/redirected-path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b43-'));
  const env = { APPDATA: path.join(root, 'Roaming'), LOCALAPPDATA: path.join(root, 'Local') };
  const logical = path.join(env.APPDATA, 'seo-ops-desktop-agent');
  const physical = path.join(env.LOCALAPPDATA, 'Packages', 'Some.App_abc', 'LocalCache', 'Roaming', 'seo-ops-desktop-agent');
  fs.mkdirSync(path.join(env.LOCALAPPDATA, 'Packages', 'Other.App_x', 'LocalCache', 'Roaming', 'seo-ops-desktop-agent'), { recursive: true });
  // A filesystem that redirects every write under APPDATA to the package LocalCache (what MSIX does).
  const redirect = (p) => (p.toLowerCase().startsWith(env.APPDATA.toLowerCase()) ? path.join(physical, path.relative(logical, p)) : p);
  const redirecting = {
    mkdirSync: (p, o) => fs.mkdirSync(redirect(p), o), writeFileSync: (p, d, e) => fs.writeFileSync(redirect(p), d, e),
    unlinkSync: (p) => fs.unlinkSync(redirect(p)), readdirSync: (p) => fs.readdirSync(p), existsSync: (p) => fs.existsSync(p),
  };
  const hit = resolvePhysicalDir(logical, { platform: 'win32', env, fsImpl: redirecting });
  assert.equal(hit.redirected, true);
  assert.equal(hit.physical, physical);
  assert.deepEqual(fs.readdirSync(physical), [], 'probe marker removed');
  // Not redirected (normal launch): the logical folder is returned.
  const plain = resolvePhysicalDir(logical, { platform: 'win32', env, fsImpl: fs });
  assert.equal(plain.redirected, false);
  assert.equal(plain.physical, logical);
  // Outside %APPDATA% or not Windows: untouched, nothing written.
  assert.equal(resolvePhysicalDir(path.join(root, 'elsewhere'), { platform: 'win32', env }).physical, path.join(root, 'elsewhere'));
  assert.equal(fs.existsSync(path.join(root, 'elsewhere')), false);
  assert.equal(resolvePhysicalDir(logical, { platform: 'linux', env }).redirected, false);
  fs.rmSync(root, { recursive: true, force: true });
});
