'use strict';
// Product images: their own queue, stop / resume / retry, quota; the runner of the official Antigravity CLI and its gate.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { ImageExecution } = require('../src/main/adapters/seo-ops/image-execution');
const { ContentExecution } = require('../src/main/adapters/seo-ops/content-execution');
const { AgyImageGenerator, HOOK_SOURCE, parseUsage, resetTime } = require('../src/main/acp/agy-image');

const err = (kind, message = kind) => Object.assign(new Error(message), { kind });
const memory = () => { const m = new Map(); return { load: (k) => m.get(k) || null, save: (k, v) => m.set(k, JSON.parse(JSON.stringify(v))) }; };

/** SEO-OPS as far as images go. */
function server({ refuse = () => null } = {}) {
  const have = new Map();
  const calls = [];
  const call = async (_wf, action, _m, d) => {
    calls.push({ action, ...d });
    const h = have.get(d.task_id) || {};
    if (action === 'image-input') {
      if (h[d.kind] && !d.redo) return { done: true, article_id: 1 };
      return { done: false, title: `SP ${d.task_id}`, article_id: 1, prompt: `P-${d.kind}`, reference: d.kind === 'sheet' ? { mime: 'image/jpeg', base64: h.featured } : null };
    }
    const r = refuse(d);
    if (r instanceof Error) throw r;
    if (r) return { images: r };
    have.set(d.task_id, d.kind === 'featured' ? { featured: d.image_base64 } : { ...h, sheet: d.image_base64 });
    return { images: { state: d.kind === 'sheet' ? 'ready' : 'featured_only', count: 10 } };
  };
  return { call, calls, have };
}
function maker(plan = []) {
  let n = 0;
  const g = { provider: 'google-antigravity', made: [], usage: async () => ({ remaining: 80 }) };
  g.generate = async (req) => { const p = plan[n]; n += 1; if (p instanceof Error) throw p; if (typeof p === 'function') return p(req); g.made.push(req); return { base64: `img${n}`, model: 'agy', ms: 5 }; };
  return g;
}

test('featured image first, then the sheet with it as reference; a product that is done costs nothing again', async () => {
  const s = server(); const g = maker();
  const x = new ImageExecution({ call: s.call, generator: g, store: memory() });
  x.add({ items: [{ siteId: 1, taskId: 7 }] }); await x.running;
  assert.equal(x.status().state, 'completed');
  assert.deepEqual(g.made.map((m) => m.reference && m.reference.base64), [null, 'img1']);
  assert.match(g.made[1].prompt, /^P-sheet\n\nThe attached image/);
  assert.equal(x.status().usage.remaining, 80);
  x.add({ items: [{ siteId: 1, taskId: 7 }] }); await x.running;
  assert.equal(g.made.length, 2);
});

test('no quota: the job waits, keeps what is done and goes on from there, also after the application was closed', async () => {
  const s = server(); const g = maker([undefined, err('provider_quota_exhausted', 'hết')]); const store = memory();
  const x = new ImageExecution({ call: s.call, generator: g, store });
  x.add({ items: [{ siteId: 1, taskId: 7 }, { siteId: 1, taskId: 8 }] }); await x.running;
  const p = x.status();
  assert.deepEqual([p.state, p.pause.kind, p.items.map((i) => i.state)], ['paused', 'provider_quota_exhausted', ['queued', 'queued']]);
  x.add({ items: [{ siteId: 1, taskId: 9 }], start: false });
  assert.equal(x.status().state, 'paused', 'the writing job adds a product without starting it');
  const again = new ImageExecution({ call: s.call, generator: g, store });
  again.resume(); await again.running;
  assert.deepEqual([again.status().state, again.status().items.map((i) => i.state)], ['completed', ['done', 'done', 'done']]);
  assert.equal(g.made.length, 6, 'the finished featured image was not made twice');
});

test('stop ends the image at work; an image SEO-OPS did not get is sent again, not made again', async () => {
  const hang = (req) => new Promise((_, no) => { req.signal.addEventListener('abort', () => no(err('cancelled'))); });
  const s = server(); const x = new ImageExecution({ call: s.call, generator: maker([hang]), store: memory() });
  x.add({ items: [{ siteId: 1, taskId: 7 }] });
  await new Promise((r) => setTimeout(r, 10));
  x.stop(); await x.running;
  assert.deepEqual([x.status().state, x.status().items[0].state], ['stopped', 'queued']);

  let down = true; const g = maker();
  const t = server({ refuse: (d) => (down && d.kind === 'featured' ? err('offline', 'mất mạng') : null) });
  const y = new ImageExecution({ call: t.call, generator: g, store: memory() });
  y.add({ items: [{ siteId: 1, taskId: 7 }] }); await y.running;
  assert.equal(y.status().state, 'paused');
  down = false; y.resume(); await y.running;
  assert.equal(y.status().state, 'completed');
  assert.equal(g.made.length, 2);
  const ids = t.calls.filter((c) => c.action === 'image-submit' && c.kind === 'featured').map((c) => c.request_id);
  assert.equal(ids.length, 3, 'one more try, then the job waits');
  assert.equal(new Set(ids).size, 1);
});

test('a refused sheet stops only its product; one image can be made again', async () => {
  let bad = true; const g = maker();
  const s = server({ refuse: (d) => (bad && d.kind === 'sheet' && d.task_id === 7 ? { state: 'sheet_rejected', reason: 'lệch lưới' } : null) });
  const x = new ImageExecution({ call: s.call, generator: g, store: memory() });
  x.add({ items: [{ siteId: 1, taskId: 7 }, { siteId: 1, taskId: 8 }] }); await x.running;
  assert.deepEqual(x.status().items.map((i) => i.state), ['failed', 'done']);
  assert.match(x.status().items[0].error.message, /lệch lưới/);
  bad = false;
  x.add({ items: [{ siteId: 1, taskId: 7, redo: ['sheet'] }] }); await x.running;
  assert.equal(x.status().state, 'completed');
  assert.equal(g.made.length, 5);
  x.add({ items: [{ siteId: 1, taskId: 8, redo: ['featured'] }] }); await x.running;
  assert.equal(g.made.length, 7, 'a new featured image also gets a new sheet');
});

test('a product without a description waits for the words of the Manager; they go with every image of it and stay for a retry', async () => {
  const g = maker(); const s = server(); const asked = [];
  const call = async (w, action, m, d) => {
    if (action === 'image-input') { asked.push([d.task_id, d.kind, d.description || null]); if (!d.description) throw err('conflict', 'IMAGE_DESCRIPTION_REQUIRED: Chưa có mô tả thiết kế của sản phẩm.'); }
    return s.call(w, action, m, d);
  };
  const x = new ImageExecution({ call, generator: g, store: memory() });
  x.add({ items: [{ siteId: 1, taskId: 7, existing: true }] }); await x.running;
  assert.deepEqual([x.status().items[0].state, g.made.length], ['failed', 0], 'nothing is made from a guess');
  x.add({ items: [{ siteId: 1, taskId: 7, existing: true, description: 'Balo da nâu' }] }); await x.running;
  assert.deepEqual([x.status().state, g.made.length], ['completed', 2]);
  assert.deepEqual(asked.slice(1).map((a) => a[2]), ['Balo da nâu', 'Balo da nâu']);
  assert.equal(x.status().items[0].description, 'Balo da nâu', 'offered again when one image is made again');
  assert.equal(s.calls.some((c) => c.action === 'image-submit' && 'description' in c), false, 'not stored with the image');
});

test('writing: one design for article and images; only new products are queued, and a full image queue never fails the article', async () => {
  const design = 'Túi tote vải canvas màu be, dáng chữ nhật đứng, hai quai vải cùng màu, đáy may gấp, mặt trước để trống chỗ in logo, lót trơn màu kem.';
  const prompts = []; const queued = []; const saved = [];
  const run = async (item, images) => {
    const call = async (_w, action, _m, d) => {
      if (action === 'item') return { task_id: d.task_id, title: 'Túi tote', eligibility: { state: 'eligible' }, specialized_features: {}, content_type: 'product', ...item };
      if (action === 'step-input') return d.step === 'vocabulary' ? { vocabulary: { ai_step_required: false, final_markdown: 'v' } } : { compiled_prompt: `P-${d.step}` };
      if (action === 'concept-save') { saved.push(d.concept); return { concept: d.concept }; }
      return { status: 'saved', article_id: 9 };
    };
    const c = new ContentExecution({ call, images, runTask: async ({ kind, prompt }) => { prompts.push([kind, prompt]); return { conversationId: 'c', text: kind === 'content.concept' ? design : '# Bài\n\nNội dung' }; } });
    c.start({ siteId: 1, dataLanguage: 'vi', taskIds: [3], provider: 'claude-code', images: true });
    for (let i = 0; i < 100 && c.status().state === 'running'; i++) await new Promise((r) => setTimeout(r, 5));
    return c.status().items[0];
  };
  assert.equal((await run({ needs_concept: true, description: 'Màu: đen hoặc be' }, (i) => queued.push(i))).state, 'ready_for_review');
  assert.deepEqual([saved, queued.map((q) => q.taskId)], [[design], [3]]);
  assert.deepEqual(prompts.map((p) => p[0]), ['content.concept', 'content.outline', 'content.paid_writing']);
  assert.ok(prompts[0][1].includes('Màu: đen hoặc be') && prompts[2][1].includes(design) && !prompts[2][1].includes('Màu: đen hoặc be'));
  await run({ needs_concept: false, concept: design, rewrite_source: { title: 'cũ', url: 'https://a.vn/x', content: 'cũ' } }, (i) => queued.push(i));
  assert.equal(queued.length, 1);
  const full = await run({ needs_concept: false, concept: design }, () => { throw new Error('đầy'); });
  assert.deepEqual([full.state, full.imagesError], ['ready_for_review', 'đầy']);
});

test('gate: only the image tool and the image-generator subagent pass, anything unclear is denied', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'gate.js'), HOOK_SOURCE);
  const ask = (input) => JSON.parse(spawnSync(process.execPath, [path.join(dir, 'gate.js'), 'pre'], { input: typeof input === 'string' ? input : JSON.stringify({ toolCall: input }), encoding: 'utf8' }).stdout).decision;
  assert.equal(ask({ name: 'generate_image', args: {} }), 'allow');
  assert.equal(ask({ name: 'invoke_subagent', args: { TypeName: 'image-generator' } }), 'allow');
  assert.equal(ask({ name: 'invoke_subagent', args: { Subagents: [{ TypeName: 'image-generator' }] } }), 'allow');
  const look = spawnSync(process.execPath, [path.join(dir, 'gate.js'), 'pre', 'none'], { input: JSON.stringify({ toolCall: { name: 'generate_image' } }), encoding: 'utf8' });
  assert.equal(JSON.parse(look.stdout).decision, 'deny', 'a turn that looks at a picture has no tool at all');
  for (const bad of [{ name: 'invoke_subagent', args: { Subagents: [{ TypeName: 'image-generator' }, { TypeName: 'self' }] } }, { name: 'invoke_subagent', args: { TypeName: 'browser' } }, { name: 'run_command' }, { name: 'read_file' }, { name: 'call_mcp_tool' }, 'not json', '{}']) assert.equal(ask(bad), 'deny', JSON.stringify(bad));
});

/** An `agy acp` that behaves as told; writes into the private folder like the real one. */
function runner(t, turn, { version = '1.6.4' } = {}) {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agyimg-')); t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const seen = {};
  const g = new AgyImageGenerator({
    binary: () => 'agy.exe', baseDir, env: { PATH: process.env.PATH, GEMINI_API_KEY: 'secret' },
    exec: async (_b, args) => (args[0] === '--version' ? version : 'Gemini Models\tWeekly Limit Remaining\t81%\t2026-12-30T13:45:59Z'),
    connect: () => {
      const c = new EventEmitter();
      const root = () => { const find = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [path.join(d, e.name), ...find(path.join(d, e.name))] : [])); return path.dirname(find(baseDir).find((d) => path.basename(d) === 'gemini')); };
      Object.assign(c, { start: async () => {}, newSession: async () => ({ sessionId: 's' }), stop: () => { seen.stopped = true; }, peer: { request: async (_m, p) => { seen.prompt = p.prompt; seen.settings = JSON.parse(fs.readFileSync(path.join(root(), 'gemini', 'image-agent', 'settings.json'), 'utf8')); return turn({ c, root: root() }); } } });
      return c;
    },
  });
  return { g, seen, baseDir };
}
const logLine = (root, ...rows) => fs.writeFileSync(path.join(root, 'hook', 'tools.log'), rows.map((r) => JSON.stringify(r)).join('\n'));
const picture = (root, dir) => { const d = path.join(root, 'gemini', 'image-agent', 'brain', 's', dir); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'a.jpg'), dir || 'new'); };

test('runner: reference goes in, the new file comes out, the private folder is gone', async (t) => {
  const { g, seen, baseDir } = runner(t, ({ root }) => {
    logLine(root, { phase: 'pre', id: '1', name: 'generate_image', ok: true }, { phase: 'post', id: '1', name: 'generate_image' }, { phase: 'pre', id: '2', name: 'send_message', ok: false });
    picture(root, ''); picture(root, '.user_uploaded'); return { stopReason: 'end_turn' };
  });
  const r = await g.generate({ prompt: 'P', reference: { mime: 'image/png', base64: 'QQ==' } });
  assert.equal(Buffer.from(r.base64, 'base64').toString(), 'new');
  assert.deepEqual(seen.prompt[0], { type: 'image', mimeType: 'image/png', data: 'QQ==' });
  assert.equal(seen.settings.useG1Credits, false, 'no paid credit after the plan');
  assert.equal(seen.stopped, true);
  assert.equal(JSON.stringify(fs.readdirSync(baseDir, { recursive: true })).includes('gate.js'), false);
});

test('runner: a finished picture is looked at without any tool', async (t) => {
  const { g, seen } = runner(t, ({ c, root }) => { seen.hooks = fs.readFileSync(path.join(root, 'gemini', 'config', 'hooks.json'), 'utf8'); c.emit('session-event', 's', { type: 'message.delta', text: '{"ok":true}' }); return {}; });
  assert.equal(await g.inspect({ image: { mime: 'image/png', base64: 'QQ==' }, prompt: 'Look' }), '{"ok":true}');
  assert.deepEqual([seen.prompt[0].data, seen.prompt[1].text], ['QQ==', 'Look']);
  assert.match(seen.hooks, /pre none/);
  await assert.rejects(runner(t, ({ root }) => { logLine(root, { phase: 'post', id: '1', name: 'run_command' }); return {}; }).g.inspect({ image: { mime: 'image/png', base64: 'QQ==' }, prompt: 'L' }), { kind: 'policy_violation' });
});

test('runner: a sign-in shared by the Antigravity applications is recognised by its empty mark; a mark with content is never copied', async (t) => {
  for (const [content, there] of [['', true], ['secret', false], [null, false]]) {
    let found = null;
    const { g, baseDir } = runner(t, ({ root }) => { found = fs.existsSync(path.join(root, 'home', '.gemini', 'mark')); picture(root, ''); logLine(root, { phase: 'pre', id: '1', name: 'generate_image', ok: true }, { phase: 'post', id: '1', name: 'generate_image' }); return {}; });
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'mark-')); t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
    g.sharedSignIn = path.join(outside, 'mark');
    if (content !== null) fs.writeFileSync(g.sharedSignIn, content);
    await g.generate({ prompt: 'P' });
    assert.equal(found, there, `${content}`);
    assert.ok(baseDir);
  }
});

test('runner: unknown version, tool outside the gate, quota, stop and no image are told apart', async (t) => {
  await assert.rejects(runner(t, () => ({}), { version: '1.7.0' }).g.generate({ prompt: 'P' }), (e) => e.kind === 'unavailable' && /1\.7\.0/.test(e.message));
  await assert.rejects(runner(t, ({ root }) => { logLine(root, { phase: 'post', id: '1', name: 'run_command' }); picture(root, ''); return {}; }).g.generate({ prompt: 'P' }), { kind: 'policy_violation' });
  await assert.rejects(runner(t, ({ c, root }) => { c.emit('session-event', 's', { type: 'tool.started', name: 'run_command' }); picture(root, ''); return {}; }).g.generate({ prompt: 'P' }), { kind: 'policy_violation' });
  await assert.rejects(runner(t, ({ c }) => { c.emit('session-event', 's', { type: 'message.delta', text: 'Individual quota reached. Resets in 3h 5m.' }); return {}; }).g.generate({ prompt: 'P' }), (e) => e.kind === 'provider_quota_exhausted' && !!e.resetAt);
  await assert.rejects(runner(t, () => ({})).g.generate({ prompt: 'P' }), { kind: 'no_image' });
  await assert.rejects(runner(t, ({ c }) => { c.emit('session-event', 's', { type: 'message.delta', text: 'transport error (Unavailable, HTTP 503): No capacity available for model gemini-nano-banana-3 on the server' }); return {}; }).g.generate({ prompt: 'P' }), { kind: 'server_busy' });
  const stop = new AbortController();
  const p = runner(t, () => new Promise(() => {})).g.generate({ prompt: 'P', signal: stop.signal });
  setTimeout(() => stop.abort(), 30);
  await assert.rejects(p, { kind: 'cancelled' });
  assert.equal(parseUsage('nothing'), null);
  // The real refusal of 2026-12-25.
  assert.equal(resetTime('You have exhausted your capacity on this model. Your quota will reset after 167h1m14s.', Date.parse('2026-12-25T04:35:00Z')), '2027-01-01T03:36:14.000Z');
});
