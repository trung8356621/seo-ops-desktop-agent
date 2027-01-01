'use strict';

/**
 * Calls a model that uses tools itself (control provider: OpenCode) through Native Agent Core, `restricted` profile. The
 * business tools of the Run are served over a local MCP server; every call goes back into service.js (`act`), so the
 * checks, the prohibitions, the confirmation and the record are the same as for a step chosen in JSON.
 * One turn of the model may take several steps. Any other tool of the provider (files, shell, web) stays refused.
 */

const path = require('node:path');
const { serveMcp, PROTOCOL } = require('../research-tools/mcp-server');
const { orderText, packed, rulesText } = require('./prompt');
const { providerError } = require('./planner-json');
const { providerQuotaNotice } = require('../provider-quota');

const SERVER = 'seo-ops-agent';
const ASK = 'ask_person';
const BUDGET = Object.freeze({ maxTurns: 2, maxToolCalls: 40, maxDurationMs: 20 * 60 * 1000, maxConsecutiveErrors: 5 });
const ASK_TOOL = { name: ASK, description: 'Hỏi lại người dùng đúng một câu ngắn khi thiếu thông tin bắt buộc. Sau khi gọi thì dừng, không làm thêm bước nào.', inputSchema: { type: 'object', properties: { question: { type: 'string', maxLength: 1000 } }, required: ['question'], additionalProperties: false }, annotations: { readOnlyHint: true, openWorldHint: false } };

/** "planning.ideas.read" → "planning_ideas_read": the names MCP clients accept. */
const mcpName = (id) => id.replace(/\./g, '_');
const capability = (id) => `agent-run.${id}`;
const plain = (kind, text) => Object.assign(new Error(text), { kind, plain: text });

/** createAgent({ providerId, mcp, names }): Core with only the tools of this Run allowed; nothing asks the person. */
function runAgentFactory({ baseDir, mockAgentPath = null, createAgent = null }) {
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  return ({ providerId, mcp, names }) => (createAgent || require('@trung8356621/native-agent-core').createAgent)({
    appId: 'seo-ops-desktop-agent-run', provider: providerId, workspace: path.join(baseDir, providerId, 'workspace'), jobsDir: path.join(baseDir, providerId, 'jobs'),
    permissionPolicy: { allowedTools: [], autoAllowTools: false }, mcpServers: [mcp.entry],
    appTools: Object.fromEntries(names.map((n) => [`${mcp.name}/${n}`, capability(n)])),
    permissions: { rules: [{ id: 'agent-run-tools', effect: 'allow', operations: ['app'], resources: names.map(capability) }], interactive: false },
    ...(providerId === 'mock-acp' && mockAgentPath ? { mockAgentPath } : {}), logger: quiet,
  });
}

/** @param {{ provider, label, createAgent: ReturnType<typeof runAgentFactory>, model?: (id) => Promise<string|null>, today: () => string, trace?: (e) => void }} deps */
function mcpPlanner({ provider, label, createAgent, model = async () => null, today, trace = () => {} }) {
  return {
    id: provider,
    async next(turn) {
      const { run, tools, act, signal, send = async () => {} } = turn;
      const began = Date.now();
      const ids = new Map(tools.map((t) => [mcpName(t.id), t.id]));
      let asked = null;
      let refused = null; // the app did not let a result out: the turn ends with that reason
      let waiting = false; // a card is on screen: a model that stops there without a word did what it was told
      const said = (value, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(value) }], isError });
      const handle = async (msg) => {
        if (msg.method === 'initialize') return { protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: SERVER, version: '1.0.0' } };
        if (msg.method === 'ping') return {};
        if (msg.method === 'tools/list') return { tools: [...tools.map((t) => ({ name: mcpName(t.id), description: `${t.title}. ${t.description}`, inputSchema: t.input, annotations: { readOnlyHint: t.risk === 'read' || t.risk === 'control', openWorldHint: false } })), ASK_TOOL] };
        if (msg.method === 'tools/call') {
          const { name, arguments: input } = msg.params || {};
          if (asked) return said({ loi: 'Đã hỏi người dùng. Dừng lại và chờ câu trả lời.' }, true);
          if (name === ASK) { asked = String((input && input.question) || '').trim() || null; return said(asked ? { ok: true, tiep_theo: 'Dừng lại, chờ người dùng trả lời.' } : { loi: 'Thiếu câu hỏi.' }, !asked); }
          const o = await act(ids.get(name) || String(name), input);
          waiting = waiting || o.state === 'waiting_approval';
          const told = o.state === 'waiting_approval' ? { trang_thai: 'waiting_approval', tiep_theo: 'Việc này đang chờ người dùng xác nhận. Dừng lại, không làm thêm bước nào.' } : packed(o);
          try { await send({ text: JSON.stringify(told) }); } catch (err) { refused = err; return said({ loi: 'Ứng dụng không gửi kết quả này. Dừng lại.' }, true); }
          return said(told, o.state !== 'done');
        }
        if (typeof msg.method === 'string' && msg.method.startsWith('notifications/')) return undefined;
        throw Object.assign(new Error(`Method not found: ${msg.method}`), { rpc: -32601 });
      };
      const prompt = [rulesText(), 'Gọi công cụ để làm từng bước. Khi đủ dữ liệu thì viết câu trả lời cuối cho người dùng bằng Markdown, chỉ có câu trả lời, không kể lại các bước.', orderText(turn, { today: today() })].join('\n\n');
      let mcp = null;
      let session = null;
      try {
        const chosen = await model(provider); // refuses here while the provider's quota is used up
        mcp = await serveMcp({ name: SERVER, handle, trace });
        const agent = createAgent({ providerId: provider, mcp, names: [...ids.keys(), ASK] });
        await send({ text: prompt });
        session = await agent.createSession({ providerId: provider, profile: 'restricted', background: true, externalRunId: `agent-run:${run.run_id}:${run.steps.length}`, budget: BUDGET });
        const r = await session.run({ prompt, model: chosen, signal, onEvent: trace });
        const by = { transport: 'mcp', provider, model: (r && (r.model || r.modelId)) || chosen || null, turns: 1, repairs: 0, ms: Date.now() - began };
        if (refused) throw refused;
        if (asked) return { type: 'ask', text: asked, by };
        const status = r && r.outcome && r.outcome.status;
        if (signal.aborted || status === 'cancelled') throw Object.assign(new Error('cancelled'), { kind: signal.aborted ? 'cancelled' : 'provider_error' });
        if (status && status !== 'completed') throw Object.assign(new Error(`${status} ${r.outcome.reason || ''}`), { kind: 'provider_error' });
        const text = String((r && r.text) || '').trim();
        if (providerQuotaNotice(text)) throw plain('provider_quota_exhausted', `${label} đã hết hạn mức sử dụng nên yêu cầu này dừng lại. Chờ hạn mức mở lại hoặc chọn provider khác, tôi không tự đổi.`);
        if (!text && waiting) return { type: 'final', text: 'Đang chờ bạn xác nhận.', by };
        if (!text) throw plain('invalid_plan', `${label} không viết câu trả lời nào nên tôi dừng lại. Các bước đã đọc vẫn còn, bạn thử lại được.`);
        return { type: 'final', text, by };
      } catch (err) {
        if (err && err.plain) throw err;
        throw providerError(err, label);
      } finally {
        if (session) await session.close().catch(() => {});
        if (mcp) await mcp.close().catch(() => {});
      }
    },
  };
}

module.exports = { ASK, SERVER, mcpName, mcpPlanner, runAgentFactory };
