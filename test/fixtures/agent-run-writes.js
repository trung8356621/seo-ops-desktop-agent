'use strict';

/**
 * A writing tool for tests only: the app has none yet (they open after P17). It writes into the synthetic SEO-OPS of the
 * test through the same path a real one will use: preview → confirmation → one POST with its key → reconcile.
 */
const { z } = require('zod');

const addTool = {
  id: 'test.add', title: 'Bổ sung từ khóa (công cụ thử)', description: 'Chỉ có trong kiểm thử.', input: z.object({ site_id: z.number().int(), count: z.number().int().min(1) }).strict(),
  inputDoc: { type: 'object', properties: { site_id: { type: 'integer' }, count: { type: 'integer' } }, required: ['site_id', 'count'] }, scope: 'site', risk: 'write', effects: ['imports_keywords'], mode: 'sync', views: ['prepare'], idempotency: true,
  preview: async (input, ctx) => { const p = await ctx.call('test-writes', 'preview', 'GET', input); return { hash: p.version, versions: { kho: p.version }, title: `Bổ sung ${input.count} từ khóa`, lines: [`Kho hiện có ${p.have} từ khóa`], count: input.count, undo: false }; },
  handler: async (input, ctx) => { const r = await ctx.call('test-writes', 'add', 'POST', { ...input, key: ctx.idempotency_key }); return { data: r, summary: `Đã bổ sung ${r.added} từ khóa.` }; },
  reconcile: async (input, ctx) => { const r = await ctx.call('test-writes', 'look', 'GET', { key: ctx.idempotency_key }); return r.found ? { state: 'done', data: r, summary: `Đã bổ sung ${r.added} từ khóa từ trước.` } : { state: 'not_done' }; },
};

/** The synthetic side: every POST is counted, the same key is carried out once. */
function writesBackend(state = { have: 40, done: {}, posts: 0, lose: false }) {
  const handlers = {
    'test-writes/preview': () => ({ have: state.have, version: `v${state.have}` }),
    'test-writes/add': (i) => { state.posts += 1; if (!state.done[i.key]) { state.done[i.key] = i.count; state.have += i.count; } if (state.lose) throw Object.assign(new Error('mất mạng'), { kind: 'timeout', status: 500, body: null }); return { added: state.done[i.key] }; },
    'test-writes/look': (i) => ({ found: !!state.done[i.key], added: state.done[i.key] || 0 }),
  };
  return { state, handlers };
}

module.exports = { tools: [addTool], writesBackend };
