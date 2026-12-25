'use strict';
/*
 * Checks and images of one article (Electron UI + main process) against the local fake SEO-OPS server and the Mock ACP
 * agent. Data is SYNTHETIC: it proves the screen and the pipeline, not the text of a model or a picture.
 *
 * Usage: node test/e2e/electron-article-review-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const CTA = '<div class="seo-managed-cta">[seo_ops_cta]Nhắn Zalo[/seo_ops_cta]</div>';

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'article-review-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const row = { task_id: 501, project_id: 40, project: 'Tháng 12', month: '2026-12', type: 'create', content_type: 'article', post_type: 'post', keyword: 'túi canvas in logo', title: 'Túi canvas in logo: chọn vải và cách in', staff: { id: 6, name: 'Nhân viên A' }, topic: 'Túi canvas', tags: [], skill: null, links: 0, state: 'ready_for_review', eligibility: 'generated', review_status: null, article_id: 9501, article_images: { state: 'none', placed: 0, total: 0, open: 0 } };
  const art = { version: 3, score: 70, intro: '<p>Bạn cần biết ba điều.</p>', cloth: `<h2>Chọn vải</h2><p>Có nhiều loại vải, mỗi loại một kiểu.</p>${CTA}`, images: [] };
  const applied = []; const decisions = []; const submits = [];
  const problems = () => [...(/túi canvas in logo/.test(art.intro) ? [] : [{ key: 'keyword_missing_in_intro', points: 3, fix: 'ai', section: 0, message: 'Từ khóa chưa có trong đoạn mở bài.' }]), { key: 'wiki_trust_missing', points: 15, fix: 'human', section: null, message: 'Chưa có nguồn uy tín.' }];
  const audit = () => ({ task_id: 501, article_id: 9501, title: row.title, keyword: row.keyword, meta_description: 'm', document_version: art.version, score: art.score, editable: true, blocked_reason: null, problems: problems(), faq_count: 3, sections: [{ index: 0, id: 'a', kind: 'intro', heading: '', hash: `0-${art.version}`, html: art.intro }, { index: 1, id: 'b', kind: 'body', heading: 'Chọn vải', hash: '1', html: art.cloth }] });
  const pictures = () => ({ task_id: 501, article_id: 9501, title: row.title, keyword: row.keyword, domain: 'site5.test', editable: true, max_sections: 3, thumbnail_open: true, recent_concepts: [], images: art.images, sections: [{ id: 'b', heading: 'Chọn vải', eligible: true, text: 'Canvas và vải bố' }, { id: 'c', heading: 'Cách in', eligible: true, text: 'In lụa' }] });
  const server = await start(0, { log: [] });
  server.workflowFixtures = {
    'planning/bootstrap': () => ({ sites: [{ id: 5, domain: 'site5.test' }], gsc: {} }),
    'generation/queue': (d) => ({ site_id: Number(d.site_id), month: '2026-12', items: Number(d.site_id) === 5 ? [row] : [] }),
    'generation/audit-read': audit,
    'generation/audit-apply': (d) => { applied.push(d); const before = art.score; for (const s of d.sections || []) art[s.index ? 'cloth' : 'intro'] = s.html; art.version += 1; art.score += 3; return { ...audit(), score_before: before, applied: ['x'] }; },
    'generation/article-images': pictures,
    'generation/article-images-plan': (d) => { art.images = d.images.map((i) => ({ ...i, heading: i.section === 'b' ? 'Chọn vải' : i.section ? 'Cách in' : null, state: 'planned' })); return pictures(); },
    'generation/article-image-submit': (d) => { submits.push(d); art.images = art.images.map((i) => (i.slot === d.slot ? { ...i, state: 'placed', media_id: submits.length, check_ok: d.check_ok ?? null } : i)); return pictures(); },
    'generation/article-image-preview': (d) => ({ slot: d.slot, mime: 'image/png', base64: PNG }),
    'generation/article-image-decide': (d) => { decisions.push(`${d.slot}:${d.decision}`); art.images = art.images.map((i) => (i.slot !== d.slot ? i : d.decision === 'drop' ? { ...i, state: 'dropped' } : d.decision === 'accept' ? { ...i, accepted_at: 'x' } : { ...i, comment: d.comment })); return pictures(); },
  };
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-review-'));
  const R = { scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  const errors = [];
  // The second look at a picture must not reach the real Antigravity from a test.
  const noAgy = String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter((d) => !/[\\/]agy[\\/]/i.test(d)).join(path.delimiter);
  let app; let page;
  try {
    app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, Path: undefined, PATH: noAgy, LOCALAPPDATA: path.join(userData, 'no-localappdata'), HOME: path.join(userData, 'no-home'), DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData } });
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize({ width: 1440, height: 1100 }).catch(() => {});
    await page.locator('.settings input').nth(0).waitFor({ timeout: 15000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    await page.locator('[data-nav="agent"]').click();
    await page.locator('[data-scope="provider"]').selectOption('mock-acp');
    await page.locator('[data-nav="content-projects"]').click();
    await page.locator('[data-tab="write"]').click();
    await page.locator('[data-field="write-site"]').selectOption('');
    await page.locator('.wc-tabs button', { hasText: 'Chờ duyệt' }).click();
    await page.locator('[data-act="article-review"]').click();
    const box = page.locator('[data-cp="article-review"]');
    await box.getByText('70/100 điểm').waitFor({ timeout: 15000 });
    await page.screenshot({ path: path.join(outDir, 'review-01-check.png') });

    await page.locator('[data-act="audit-fix"]').click();
    await box.getByText('điểm 70 → 73').waitFor({ timeout: 30000 });
    pass('R1_fix_only_the_named_section', applied.length === 1 && applied[0].mode === 'fix' && applied[0].sections.length === 1 && applied[0].sections[0].index === 0 && /Chưa có nguồn uy tín/.test(await box.innerText()));

    await page.locator('[data-act="audit-suggest"]').click();
    await page.locator('[data-cp="audit-suggestions"] input[type=checkbox]').waitFor({ timeout: 30000 });
    const quiet = applied.length === 1;
    await page.locator('[data-cp="audit-suggestions"] input[type=checkbox]').check();
    await page.screenshot({ path: path.join(outDir, 'review-02-suggest.png'), fullPage: true });
    await page.locator('[data-act="audit-accept"]').click();
    await box.getByText('Đã áp dụng 1 gợi ý').waitFor({ timeout: 15000 });
    pass('R2_suggestions_wait_for_the_manager', quiet && applied.length === 2 && applied[1].mode === 'suggestion' && applied[1].sections[0].html.includes(CTA));

    await page.getByLabel('Tôi tạo trên Gemini web rồi dán vào').check();
    await page.locator('[data-act="pictures-start"]').click();
    await page.locator('[data-slot="s2"]').waitFor({ timeout: 30000 });
    await page.locator('[data-slot="thumbnail"] [data-act="picture-copy"]').click();
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    await page.locator('[data-slot="thumbnail"] input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
    await page.locator('[data-slot="thumbnail"] img').waitFor({ timeout: 60000 });
    await page.screenshot({ path: path.join(outDir, 'review-03-pictures.png'), fullPage: true });
    await page.locator('[data-slot="thumbnail"] [data-act="picture-accept"]').click();
    await page.locator('[data-slot="thumbnail"]').getByText('Đã duyệt').waitFor({ timeout: 15000 });
    await page.locator('[data-slot="s2"] [data-act="picture-drop"]').click();
    await page.locator('[data-slot="s2"]').waitFor({ state: 'detached', timeout: 15000 });
    pass('R3_pictures_by_hand', submits.length === 1 && submits[0].provider === 'manual' && copied.includes('Túi canvas in logo: chọn vải và cách in') && decisions.join() === 'thumbnail:accept,s2:drop', { check: submits[0].check_ok ?? 'chưa kiểm tra' });
    await page.screenshot({ path: path.join(outDir, 'review-04-done.png'), fullPage: true });
    R.rendererErrors = errors.slice(0, 10);
    R.ok = Object.values(R.scenarios).every((s) => s.result === 'PASS') && errors.length === 0;
  } catch (err) {
    R.ok = false;
    R.error = String((err && err.stack) || err).slice(0, 1200);
    R.rendererErrors = errors.slice(0, 5);
    try { await page.screenshot({ path: path.join(outDir, 'review-99-failure.png') }); } catch { /* ignore */ }
  } finally {
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  console.log(JSON.stringify(R, null, 2));
  process.exit(R.ok ? 0 : 1);
})();
