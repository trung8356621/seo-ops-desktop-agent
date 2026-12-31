'use strict';

/** Tools of the Agent Run itself, the same for every product. They read this machine's record, never the backend. */

const { z } = require('zod');

const input = z.object({ result_ref: z.string().regex(/^run_[A-Za-z0-9_-]{6,80}\/s\d{1,3}$/).describe('Mã kết quả của một bước ở lượt trước') }).strict();

const CORE_TOOLS = [{
  id: 'conversation.result.read', title: 'Xem lại kết quả của lượt trước',
  description: 'Đọc lại đầy đủ kết quả một bước đã làm ở lượt trước của cuộc trao đổi này, không chạy lại. Số liệu là của lúc đọc trước đó, nên nêu thời điểm nếu quan trọng.',
  input, inputDoc: (({ $schema, ...doc }) => doc)(z.toJSONSchema(input, { io: 'input' })), scope: 'none', risk: 'read', effects: [], mode: 'sync', views: [],
  async handler({ result_ref: ref }, ctx) {
    const r = ctx.earlier(ref);
    if (!r) throw Object.assign(new Error('Không có kết quả này trong cuộc trao đổi.'), { kind: 'invalid_input' });
    return { data: { read_at: r.saved_at, tool: r.tool, data: r.data }, summary: `Đã xem lại kết quả đọc lúc ${r.saved_at}. ${r.summary || ''}`.trim(), ...(r.list ? { list: r.list } : {}) };
  },
}];

module.exports = { CORE_TOOLS };
