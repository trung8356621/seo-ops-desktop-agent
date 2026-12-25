'use strict';
/*
 * PRODUCTION acceptance of the article checks, on named tasks only, on a throwaway copy of the sealed DEV profile.
 * `read` changes nothing; `fix` = mode 1; `suggest` = mode 2 proposals, none accepted; `plan` = image plan for pictures by hand;
 * `images` = makes the planned pictures with Antigravity (uses its image quota) and places them;
 * `trial` = writes a pending article without saving it.
 * Never approves, accepts a picture, or syncs WordPress.
 *
 * Usage: node test/e2e/electron-article-audit-prod.js <outDir> <read|fix|suggest|plan|trial|images> <siteId:taskId,...>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'provider-auth'];
const PROVIDER = process.env.PW_PROVIDER || 'anthropic-claude-code';

(async () => {
  const [, , out, mode, list] = process.argv;
  const outDir = path.resolve(out); fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-audit-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { mode, provider: PROVIDER, items: {} };
  try {
    const page = await app.firstWindow();
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const call = (fn, arg) => page.evaluate(async ([f, a]) => { const o = f.split('.').reduce((x, k) => x[k], window.agent); return o(a); }, [fn, arg]);
    for (const pair of list.split(',')) {
      const [siteId, taskId] = pair.split(':').map(Number);
      const id = { siteId, taskId };
      const it = { started: Date.now() };
      R.items[taskId] = it;
      if (mode === 'trial') {
        it.start = (await call('content.start', { sites: [{ siteId, dataLanguage: 'vi', taskIds: [taskId] }], provider: PROVIDER, save: false, images: false })).error || 'ok';
        for (;;) { await wait(3000); const j = await call('content.status'); if (!j.ok || !j.data || j.data.state !== 'running') { it.job = j.data || j.error; break; } }
        continue;
      }
      const before = await call('content.audit.read', id);
      it.before = before.ok ? { score: before.data.score, version: before.data.document_version, editable: before.data.editable, blocked: before.data.blocked_reason, problems: before.data.problems.map((p) => `${p.key}:${p.fix}:-${p.points}`) } : before.error;
      if (mode === 'read' || !before.ok) continue;
      if (mode === 'plan' || mode === 'images') {
        it.start = await call('content.images.add', { items: [{ ...id, title: before.data.title, kind: 'article', source: mode === 'images' ? 'antigravity' : 'manual', provider: PROVIDER, dataLanguage: 'vi' }] });
        for (;;) { await wait(3000); const j = await call('content.images.status'); if (!j.ok || !j.data || j.data.state !== 'running') { it.job = j.data || j.error; break; } }
        const p = await call('content.images.article', id);
        it.pictures = p.ok ? p.data : p.error;
      } else {
        it.start = (await call('content.audit.start', { ...id, kind: mode, provider: PROVIDER, dataLanguage: 'vi', note: null })).error || 'ok';
        for (;;) { await wait(3000); const j = await call('content.audit.status', id); if (!j.ok || !j.data || j.data.state !== 'running') { it.job = j.data || j.error; break; } }
      }
      it.seconds = Math.round((Date.now() - it.started) / 1000);
    }
  } catch (err) { R.error = String((err && err.stack) || err).slice(0, 1200); } finally {
    await app.close().catch(() => {});
    // The unsaved text stays in the local database of the profile copy.
    if (mode === 'trial') for (const f of COPY.filter((x) => x.startsWith('native-manager'))) if (fs.existsSync(path.join(userData, f))) fs.copyFileSync(path.join(userData, f), path.join(outDir, f));
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  fs.writeFileSync(path.join(outDir, `${mode}.json`), JSON.stringify(R, null, 2));
  console.log(JSON.stringify(R, null, 1).slice(0, 9000));
})();
