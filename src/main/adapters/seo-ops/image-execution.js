'use strict';

/**
 * Images made by a Native Agent, one queue for two kinds of pages.
 * - Product: one featured image and one contact sheet of 9 angles. SEO-OPS gives the prompt and the reference
 *   (`image-input`), checks and cuts the sheet and keeps the images (`image-submit`).
 * - Article (`kind: 'article'`): a thumbnail and up to three pictures in its sections. The Agent plans them once, looks
 *   at each finished picture, makes a faulty one again one time, and SEO-OPS puts it into its section. With
 *   `source: 'manual'` only the plan is made here: the Manager makes the pictures elsewhere and hands them in.
 *
 * A job of its own, next to the writing job: an article is finished without its images, and images that cannot be made
 * now (quota, sign-in) pause this job only. One image at a time. Every image is a checkpoint: SEO-OPS holds the ones
 * that are done, an image that was made but not stored yet waits on this machine and is sent again, never made again.
 * Nothing falls back to another provider or to a paid API.
 */

const crypto = require('node:crypto');
const { providerQuotaNotice } = require('../../provider-quota');
const { planPrompt, parsePlan, withRemark, checkPrompt, parseCheck } = require('./article-image-plan');

const KINDS = ['featured', 'sheet'];
const MAX_ITEMS = 100;
/** Every image would meet the same problem: the job waits for the user. */
const WAITS = ['server_busy', 'provider_quota_exhausted', 'auth_required', 'unavailable', 'policy_violation', 'offline'];
const NOTE = {
  featured: '\n\nSquare 1:1 image. Exactly the product described, with every part of it in the frame.',
  sheet: '\n\nThe attached image is the approved featured image of this product. All 9 panels show exactly that product.',
};

/** `manual`: planned, waiting for pictures of the Manager; nothing for the queue to do. */
const open = (i) => i.state !== 'done' && i.state !== 'manual';

function tagged(kind, message) { return Object.assign(new Error(message), { kind }); }

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

class ImageExecution {
  /** @param {{ call: Function, generator: { provider: string, generate: Function, usage: Function }, store?: {load, save}, now?: () => Date }} deps */
  constructor({ call, generator, store = null, now = () => new Date(), runTask = null, busyWaits = [30000, 60000, 120000] }) {
    Object.assign(this, { call, generator, store, now, runTask, busyWaits });
    this.job = null;
    this.abort = null;
  }

  status() {
    if (this.job) return JSON.parse(JSON.stringify(this.job));
    const last = (this.store && this.store.load('last')) || null;
    if (last && last.state === 'running') {
      last.state = 'interrupted'; // the application was closed while it was working
      for (const it of last.items) if (it.state === 'working') Object.assign(it, { state: 'queued', step: null });
    }
    return last;
  }

  usage() { return this.generator.usage(); }

  /**
   * Adds products to the queue and starts it. A job that waits (stopped, no quota) keeps waiting when the writing job
   * adds a product (`start: false`).
   * @param {{ items: { siteId: number, taskId: number, title?: string, existing?: boolean, redo?: string[], description?: string }[], start?: boolean }} req
   *   existing = the Manager wants new images although the product has some; redo = images to make again;
   *   description = the design in the Manager's words, for a product SEO-OPS has no description of (not saved there).
   */
  add({ items, start = true }) {
    const now = this.status();
    const job = now && now.items.some((i) => open(i) || i.state === 'manual') ? now : { id: `ix_${crypto.randomBytes(4).toString('hex')}`, state: 'completed', provider: this.generator.provider, startedAt: null, finishedAt: null, pause: null, stopRequested: false, usage: null, items: [] };
    const wasIdle = job.state === 'completed' || job.state === 'completed_with_errors';
    for (const x of items || []) {
      const old = job.items.find((i) => i.taskId === x.taskId);
      if (old && old.state === 'working') throw tagged('conflict', 'Ảnh của sản phẩm này đang được tạo.');
      const article = x.kind === 'article';
      const redo = article ? (x.redo || []) : KINDS.filter((k) => (x.redo || []).includes(k));
      const next = { taskId: x.taskId, siteId: x.siteId, title: x.title || (old && old.title) || null, existing: x.existing === true || !!(old && old.existing), description: x.description || (old && old.description) || null, redo, state: 'queued', step: null, error: null, images: (old && old.images) || {}, ...(article ? { kind: 'article', source: x.source === 'manual' ? 'manual' : 'antigravity', provider: x.provider || (old && old.provider) || null, dataLanguage: x.dataLanguage || (old && old.dataLanguage) || null, replan: x.replan === true } : {}) };
      // An image the Manager wants again must not be answered with the one kept here.
      for (const k of redo) this.keep(x.taskId, k, null);
      if (old) Object.assign(old, next); else job.items.push(next);
    }
    if (job.items.filter(open).length > MAX_ITEMS) throw tagged('invalid', `Mỗi lượt tối đa ${MAX_ITEMS} trang.`);
    if (!job.items.length) throw tagged('invalid', 'Chọn ít nhất một trang để tạo ảnh.');
    this.job = job;
    if (job.state !== 'running' && (start || wasIdle)) this.go();
    else this.persist();
    return this.status();
  }

  /** Goes on with what is not finished; failed images are tried again. */
  resume() {
    const job = this.status();
    if (job && job.state === 'running') return job;
    if (!job || !job.items.some(open)) throw tagged('invalid', 'Không còn ảnh nào để tạo tiếp.');
    for (const it of job.items) if (open(it)) Object.assign(it, { state: 'queued', step: null, error: null });
    this.job = job;
    this.go();
    return this.status();
  }

  stop() {
    if (this.job && this.job.state === 'running') {
      this.job.stopRequested = true;
      if (this.abort) this.abort.abort();
      this.persist();
    }
    return this.status();
  }

  go() {
    Object.assign(this.job, { state: 'running', pause: null, stopRequested: false, startedAt: this.job.startedAt || this.now().toISOString(), finishedAt: null });
    this.persist();
    this.running = this.run().catch(() => {});
  }

  persist() { if (this.store) { try { this.store.save('last', JSON.parse(JSON.stringify(this.job))); } catch { /* best effort */ } } }

  /** An image that was made and is not in SEO-OPS yet. */
  kept(taskId, kind) { try { const v = this.store && this.store.load(`image-${taskId}-${kind}`); return v && v.base64 ? v : null; } catch { return null; } }

  keep(taskId, kind, image) { if (this.store) { try { this.store.save(`image-${taskId}-${kind}`, image || {}); } catch { /* best effort */ } } }

  async run() {
    const job = this.job;
    for (let it; !job.stopRequested && !job.pause && (it = job.items.find((i) => i.state === 'queued'));) {
      it.state = 'working';
      try {
        if (it.kind === 'article') it.state = await this.article(job, it);
        else {
          for (const kind of KINDS) await this.image(job, it, kind);
          it.state = 'done';
        }
      } catch (err) {
        const kind = err.kind || 'error';
        it.error = { kind, step: it.step, message: err.message };
        it.state = kind === 'cancelled' || WAITS.includes(kind) ? 'queued' : 'failed';
        if (WAITS.includes(kind)) job.pause = { kind, message: err.message, resetAt: err.resetAt || null };
        if (kind === 'cancelled') { job.stopRequested = true; it.error = null; }
      }
      it.step = null;
      this.persist();
    }
    job.state = job.pause ? 'paused' : job.stopRequested ? 'stopped' : job.items.some((i) => i.state === 'failed') ? 'completed_with_errors' : 'completed';
    job.finishedAt = this.now().toISOString();
    job.usage = await this.generator.usage().catch(() => null);
    this.persist();
  }

  /** An overloaded image model made nothing: wait a little and ask again before the whole queue pauses. */
  async make(req) {
    for (let n = 0; ; n++) {
      try { return await this.generator.generate(req); } catch (err) {
        if (err.kind !== 'server_busy' || n >= this.busyWaits.length) throw err;
        await new Promise((resolve, reject) => {
          const stop = () => { clearTimeout(t); reject(tagged('cancelled', 'Đã dừng tạo ảnh.')); };
          const t = setTimeout(() => { req.signal.removeEventListener('abort', stop); resolve(); }, this.busyWaits[n]);
          if (req.signal.aborted) stop(); else req.signal.addEventListener('abort', stop, { once: true });
        });
      }
    }
  }

  /** Both calls may be repeated: reading changes nothing, and the request_id of a stored image returns what is there. */
  ask(...a) { return this.call('generation', ...a).catch((err) => { if (!['timeout', 'offline'].includes(err.kind) || (this.job && this.job.stopRequested)) throw err; return this.call('generation', ...a); }); }

  /** @returns {Promise<string>} the state of the item: done, or manual when the Manager makes the pictures */
  async article(job, it) {
    const ids = { site_id: it.siteId, task_id: it.taskId };
    it.step = 'plan';
    this.persist();
    let r = await this.ask('article-images', 'GET', ids);
    it.title = r.title || it.title;
    it.articleId = r.article_id || null;
    if (!r.editable) throw tagged('conflict', 'Bài đã duyệt hoặc chưa có nội dung nên không đổi ảnh được.');
    const wanted = (x) => x.images.filter((i) => i.state === 'planned' || (i.state === 'placed' && i.comment));
    if (it.replan || !r.images.some((i) => i.state !== 'dropped')) {
      if (!r.max_sections && !r.thumbnail_open) return 'done'; // pictures of people everywhere: nothing to add
      if (!it.provider || !this.runTask) throw tagged('auth_required', 'Chọn provider để Agent lập kế hoạch ảnh.');
      const out = await this.runTask({ siteId: it.siteId, dataLanguage: it.dataLanguage, provider: it.provider, kind: 'content.image_plan', title: `Kế hoạch ảnh · Task ${it.taskId}`, prompt: planPrompt(r), workspaceScope: 'content' });
      if (job.stopRequested) throw tagged('cancelled', 'Đã dừng.');
      if (providerQuotaNotice(out.text)) throw tagged('provider_quota_exhausted', 'Provider lập kế hoạch ảnh đã hết hạn mức.');
      r = { ...r, ...(await this.ask('article-images-plan', 'POST', { ...ids, ...parsePlan(out.text, r) })) };
      it.replan = false;
    }
    this.seen(it, r);
    if (it.source === 'manual') return wanted(r).length ? 'manual' : 'done';
    for (const x of wanted(r)) this.seen(it, await this.picture(job, it, x));
    return 'done';
  }

  /** What the screen shows of the images of an article. */
  seen(it, r) {
    it.images = Object.fromEntries((r.images || []).filter((i) => i.state !== 'dropped').map((i) => [i.slot, { state: i.state === 'placed' ? 'ready' : 'planned', heading: i.heading || null }]));
    this.persist();
  }

  /** Makes, checks and stores one picture. A faulty one is made again once; the second one goes in with its faults named. */
  async picture(job, it, x) {
    it.step = x.slot;
    this.persist();
    const order = withRemark(x.prompt, x.comment);
    const made = crypto.createHash('sha256').update(order).digest('hex');
    let image = this.kept(it.taskId, x.slot);
    if (!image || image.made !== made) image = null;
    let remark = image && image.check && !image.check.ok ? image.check.note : null;
    for (let turn = image ? image.turn : 0; !image || (image.turn === 1 && remark); ) {
      if (job.stopRequested) throw tagged('cancelled', 'Đã dừng.');
      turn += 1;
      this.abort = new AbortController();
      try {
        const prompt = remark ? withRemark(order, remark) : order;
        const g = await this.make({ prompt, signal: this.abort.signal });
        image = { ...g, made, turn, promptSha256: sha256(prompt), check: null };
        this.keep(it.taskId, x.slot, image);
        image.check = await this.look(image, x.prompt, this.abort.signal);
      } finally { this.abort = null; }
      this.keep(it.taskId, x.slot, image);
      remark = image.check && !image.check.ok ? image.check.note || 'ảnh không đúng yêu cầu' : null;
    }
    const res = await this.hand(it, x.slot, image, this.generator.provider);
    this.keep(it.taskId, x.slot, null);
    return res;
  }

  /** A second look by the Agent. It can fail or be out of quota: the picture then stays unchecked, which SEO-OPS shows. */
  async look(image, prompt, signal = null) {
    if (!this.generator.inspect) return null;
    try { return parseCheck(await this.generator.inspect({ image: { mime: image.mime || 'image/jpeg', base64: image.base64 }, prompt: checkPrompt(prompt), signal })); } catch (err) {
      if (err.kind === 'cancelled') throw err;
      return null;
    }
  }

  hand(it, slot, image, provider) {
    return this.ask('article-image-submit', 'POST', {
      site_id: it.siteId, task_id: it.taskId, slot, request_id: `pic-${it.taskId}-${slot}-${crypto.createHash('sha256').update(image.base64).digest('hex').slice(0, 24)}`,
      image_base64: image.base64, provider, model: image.model || '', ...(image.promptSha256 ? { prompt_sha256: image.promptSha256 } : {}), ...(image.check ? { check_ok: image.check.ok, check: image.check.note || '' } : {}),
    });
  }

  /** A picture the Manager made elsewhere (Gemini web): looked at, stored and placed like the others, never made again. */
  async manual({ siteId, taskId, slot, mime, base64 }) {
    const r = await this.call('generation', 'article-images', 'GET', { site_id: siteId, task_id: taskId });
    const x = r.images.find((i) => i.slot === slot && i.state !== 'dropped');
    if (!x) throw tagged('invalid', 'Ảnh này không có trong kế hoạch.');
    const image = { base64, mime, model: 'gemini-web', check: await this.look({ mime, base64 }, x.prompt) };
    const res = await this.hand({ siteId, taskId }, slot, image, 'manual');
    const it = this.job && this.job.items.find((i) => i.taskId === taskId);
    if (it) {
      this.seen(it, res);
      if (it.state === 'manual' && !res.images.some((i) => i.state === 'planned')) it.state = 'done';
      this.persist();
    }
    return res;
  }

  async image(job, it, kind) {
    if (job.stopRequested) throw tagged('cancelled', 'Đã dừng.');
    it.step = kind;
    this.persist();
    const redo = it.redo.includes(kind);
    const common = { site_id: it.siteId, task_id: it.taskId, kind };
    const input = await this.ask('image-input', 'GET', { ...common, ...(redo ? { redo: 1 } : {}), ...(it.existing ? { for_existing_images: 1 } : {}), ...(it.description ? { description: it.description } : {}) });
    it.title = input.title || it.title;
    it.articleId = input.article_id || null;
    if (input.done) { it.images[kind] = { ...it.images[kind], state: 'ready' }; return; }
    // Kept image: only for the prompt and reference it was made from.
    const made = crypto.createHash('sha256').update(JSON.stringify([input.prompt, input.reference && input.reference.base64])).digest('hex');
    let image = this.kept(it.taskId, kind);
    if (!image || image.made !== made) {
      this.abort = new AbortController();
      try {
        image = { ...(await this.make({ prompt: input.prompt + NOTE[kind], reference: input.reference || null, signal: this.abort.signal })), made, promptSha256: sha256(input.prompt + NOTE[kind]) };
      } finally { this.abort = null; }
      this.keep(it.taskId, kind, image);
    }
    const res = await this.ask('image-submit', 'POST', {
      ...common, request_id: `img-${it.taskId}-${kind}-${crypto.createHash('sha256').update(image.base64).digest('hex').slice(0, 24)}`,
      image_base64: image.base64, provider: this.generator.provider, model: image.model, ...(image.promptSha256 ? { prompt_sha256: image.promptSha256 } : {}), ...(it.existing ? { for_existing_images: true } : {}),
    });
    this.keep(it.taskId, kind, null);
    const seen = res.images || {};
    it.redo = it.redo.filter((k) => k !== kind);
    it.images[kind] = { state: kind === 'sheet' && seen.state !== 'ready' ? 'rejected' : 'ready', ms: image.ms || null, count: seen.count || null };
    this.persist();
    if (it.images[kind].state === 'rejected') throw tagged('sheet_rejected', `Ảnh 9 góc chưa cắt được: ${seen.reason || 'bố cục không đúng'}. Bấm Thử lại để tạo ảnh khác.`);
  }
}

module.exports = { ImageExecution, KINDS };
