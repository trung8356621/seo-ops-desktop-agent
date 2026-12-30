'use strict';

/**
 * Writes the articles of one planning month without Electron: the same services, prompts and final submit as
 * "Viết bài" in Native Manager. Nothing is approved, no image is made and nothing goes to WordPress.
 *
 *   SEO_OPS_AGENT_KEY=<Desktop Manager key> node scripts/write-articles-headless.js --month 2027-01 --sites 1,2,3 [--limit 1] [--last 1119,1120] [--dry-run]
 *
 * SEO-OPS is the queue: an article that is already written is skipped before any prompt is sent, so this can be stopped
 * and started again anywhere. Run it in one place at a time. The key is read from the environment, kept in memory and
 * never written or printed. In a Claude cloud environment the key is a network secret instead: pass --key-from-proxy
 * and the proxy puts it on the requests to SEO-OPS; this process never sees it. Finished steps and the last job stay in --state (default ~/.seo-ops-headless).
 */
const os = require('node:os');
const path = require('node:path');
const { ManagerService } = require('../src/main/manager-service');
const { SessionService } = require('../src/main/session-service');
const { createSeoOpsAdapter } = require('../src/main/adapters/seo-ops');
const { buildProviders } = require('../src/main/providers');
const { SettingsStore } = require('../src/main/store/settings-store');
const { ConversationStore } = require('../src/main/store/conversation-store');

const PROVIDER = 'anthropic-claude-code';
const ids = (v) => String(v || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);

function options(argv) {
  const get = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : null; };
  return { month: get('month'), sites: ids(get('sites')), limit: Number(get('limit')) || 0, last: ids(get('last')), state: get('state') || path.join(os.homedir(), '.seo-ops-headless'), dryRun: argv.includes('--dry-run'), proxyKey: argv.includes('--key-from-proxy') };
}

/** One article per website in turn, so a stop leaves every website with some; `last` ids go to the end. */
function inTurn(bySite, last = []) {
  const lists = bySite.map((l) => l.filter((t) => !last.includes(t.taskId)));
  const out = [];
  for (let n = 0; lists.some((l) => n < l.length); n += 1) for (const l of lists) if (l[n]) out.push(l[n]);
  return [...out, ...bySite.flat().filter((t) => last.includes(t.taskId))];
}

async function main() {
  const o = options(process.argv.slice(2));
  const key = String(process.env.SEO_OPS_AGENT_KEY || '').trim() || (o.proxyKey ? 'set-by-proxy' : '');
  delete process.env.SEO_OPS_AGENT_KEY; // no child process inherits it
  if (!key) throw new Error('SEO_OPS_AGENT_KEY is not set.');
  if (!/^\d{4}-\d{2}$/.test(o.month || '') || !o.sites.length) throw new Error('--month YYYY-MM and --sites are required.');
  const settings = new SettingsStore(o.state, null);
  settings.getKey = () => key;
  settings.update({ baseUrl: process.env.SEO_OPS_URL || 'https://seo-ops.duckdns.org' });
  const adapter = createSeoOpsAdapter();
  let service = null;
  const manager = new ManagerService({ adapter, rootDir: path.join(o.state, 'manager'), profileId: () => (service && service.seo ? service.seo.profileId : null) });
  service = new SessionService({
    adapter, manager, settingsStore: settings, conversations: new ConversationStore(path.join(o.state, 'history')),
    providers: buildProviders({ settings: () => settings.get(), runtimeDir: path.join(o.state, 'runtime') }), workspaceRoot: path.join(o.state, 'workspaces'), emit: () => {},
  });
  await service.connectSeoOps();
  const bySite = [];
  for (const siteId of o.sites) {
    const q = await manager.contentQueue({ siteId, month: o.month });
    bySite.push((q.items || []).filter((i) => i.eligibility === 'eligible').map((i) => ({ siteId, taskId: Number(i.task_id) })));
  }
  let tasks = inTurn(bySite, o.last);
  const waiting = tasks.length;
  if (o.limit) tasks = tasks.slice(0, o.limit);
  console.log(JSON.stringify({ at: new Date().toISOString(), waiting, writing: tasks.length, first: tasks.slice(0, 5) }));
  if (o.dryRun || !tasks.length) return 0;
  // One entry per article keeps the order: the service writes them in the order given.
  manager.contentStart({ sites: tasks.map((t) => ({ siteId: t.siteId, dataLanguage: 'vi', taskIds: [t.taskId] })), provider: PROVIDER });
  const told = new Set();
  for (;;) {
    const s = manager.contentStatus();
    for (const it of s.items) {
      if (told.has(it.taskId) || ['queued', 'writing'].includes(it.state)) continue;
      told.add(it.taskId);
      console.log(JSON.stringify({ at: new Date().toISOString(), n: told.size, task: it.taskId, site: it.siteId, state: it.state, article: it.result && it.result.articleId, seconds: Math.round(it.metrics.totalMs / 1000), ...(it.error ? { error: it.error.kind, message: it.error.message } : {}) }));
    }
    if (s.state !== 'running') {
      console.log(JSON.stringify({ at: new Date().toISOString(), job: s.state, pause: s.pause, saved: s.items.filter((i) => i.state === 'ready_for_review').length }));
      return s.state === 'completed' ? 0 : 3;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

module.exports = { inTurn, options, main };

if (require.main === module) main().then((code) => process.exit(code), (err) => { console.error(JSON.stringify({ error: err.kind || 'error', message: err.message })); process.exit(1); });
