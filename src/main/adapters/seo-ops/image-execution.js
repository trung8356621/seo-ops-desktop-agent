'use strict';

/**
 * Product images made by a Native Agent: one featured image and one contact sheet of 9 angles per product. SEO-OPS
 * gives the prompt and the reference (`image-input`), checks and cuts the sheet and keeps the images (`image-submit`).
 *
 * A job of its own, next to the writing job: an article is finished without its images, and images that cannot be made
 * now (quota, sign-in) pause this job only. One image at a time. Every image is a checkpoint: SEO-OPS holds the ones
 * that are done, an image that was made but not stored yet waits on this machine and is sent again, never made again.
 * Nothing falls back to another provider or to a paid API.
 */

const crypto = require('node:crypto');

const KINDS = ['featured', 'sheet'];
const MAX_ITEMS = 100;
/** Every image would meet the same problem: the job waits for the user. */
const WAITS = ['provider_quota_exhausted', 'auth_required', 'unavailable', 'policy_violation', 'offline'];
const NOTE = {
  featured: '\n\nSquare 1:1 image. Exactly the product described, with every part of it in the frame.',
  sheet: '\n\nThe attached image is the approved featured image of this product. All 9 panels show exactly that product.',
};

function tagged(kind, message) { return Object.assign(new Error(message), { kind }); }

class ImageExecution {
  /** @param {{ call: Function, generator: { provider: string, generate: Function, usage: Function }, store?: {load, save}, now?: () => Date }} deps */
  constructor({ call, generator, store = null, now = () => new Date() }) {
    Object.assign(this, { call, generator, store, now });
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
   * @param {{ items: { siteId: number, taskId: number, title?: string, existing?: boolean, redo?: string[] }[], start?: boolean }} req
   *   existing = the Manager wants new images although the product has some; redo = images to make again.
   */
  add({ items, start = true }) {
    const now = this.status();
    const job = now && now.items.some((i) => i.state !== 'done') ? now : { id: `ix_${crypto.randomBytes(4).toString('hex')}`, state: 'completed', provider: this.generator.provider, startedAt: null, finishedAt: null, pause: null, stopRequested: false, usage: null, items: [] };
    const wasIdle = job.state === 'completed' || job.state === 'completed_with_errors';
    for (const x of items || []) {
      const old = job.items.find((i) => i.taskId === x.taskId);
      if (old && old.state === 'working') throw tagged('conflict', 'Ảnh của sản phẩm này đang được tạo.');
      const redo = KINDS.filter((k) => (x.redo || []).includes(k));
      const next = { taskId: x.taskId, siteId: x.siteId, title: x.title || (old && old.title) || null, existing: x.existing === true || !!(old && old.existing), redo, state: 'queued', step: null, error: null, images: (old && old.images) || {} };
      // An image the Manager wants again must not be answered with the one kept here.
      for (const k of redo) this.keep(x.taskId, k, null);
      if (old) Object.assign(old, next); else job.items.push(next);
    }
    if (job.items.filter((i) => i.state !== 'done').length > MAX_ITEMS) throw tagged('invalid', `Mỗi lượt tối đa ${MAX_ITEMS} sản phẩm.`);
    if (!job.items.length) throw tagged('invalid', 'Chọn ít nhất một sản phẩm.');
    this.job = job;
    if (job.state !== 'running' && (start || wasIdle)) this.go();
    else this.persist();
    return this.status();
  }

  /** Goes on with what is not finished; failed images are tried again. */
  resume() {
    const job = this.status();
    if (job && job.state === 'running') return job;
    if (!job || !job.items.some((i) => i.state !== 'done')) throw tagged('invalid', 'Không còn ảnh nào để tạo tiếp.');
    for (const it of job.items) if (it.state !== 'done') Object.assign(it, { state: 'queued', step: null, error: null });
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
        for (const kind of KINDS) await this.image(job, it, kind);
        it.state = 'done';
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

  /** Both calls may be repeated: reading changes nothing, and the request_id of a stored image returns what is there. */
  ask(...a) { return this.call('generation', ...a).catch((err) => { if (!['timeout', 'offline'].includes(err.kind) || this.job.stopRequested) throw err; return this.call('generation', ...a); }); }

  async image(job, it, kind) {
    if (job.stopRequested) throw tagged('cancelled', 'Đã dừng.');
    it.step = kind;
    this.persist();
    const redo = it.redo.includes(kind);
    const common = { site_id: it.siteId, task_id: it.taskId, kind };
    const input = await this.ask('image-input', 'GET', { ...common, ...(redo ? { redo: 1 } : {}), ...(it.existing ? { for_existing_images: 1 } : {}) });
    it.title = input.title || it.title;
    it.articleId = input.article_id || null;
    if (input.done) { it.images[kind] = { ...it.images[kind], state: 'ready' }; return; }
    // Kept image: only for the prompt and reference it was made from.
    const made = crypto.createHash('sha256').update(JSON.stringify([input.prompt, input.reference && input.reference.base64])).digest('hex');
    let image = this.kept(it.taskId, kind);
    if (!image || image.made !== made) {
      this.abort = new AbortController();
      try {
        image = { ...(await this.generator.generate({ prompt: input.prompt + NOTE[kind], reference: input.reference || null, signal: this.abort.signal })), made };
      } finally { this.abort = null; }
      this.keep(it.taskId, kind, image);
    }
    const res = await this.ask('image-submit', 'POST', {
      ...common, request_id: `img-${it.taskId}-${kind}-${crypto.createHash('sha256').update(image.base64).digest('hex').slice(0, 24)}`,
      image_base64: image.base64, provider: this.generator.provider, model: image.model, ...(it.existing ? { for_existing_images: true } : {}),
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
