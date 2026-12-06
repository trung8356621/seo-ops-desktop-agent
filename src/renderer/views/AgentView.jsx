import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, unwrap, ERROR_TEXT } from '../api';
import { RichText } from '../RichText';
import { TypedBlocks } from '../output/TypedBlocks';
import ToolActivity from './ToolActivity';

const STATUS_TEXT = {
  available: 'Khả dụng', installed: 'Đã cài đặt', not_installed: 'Chưa cài đặt', auth_required: 'Chưa đăng nhập',
  incompatible: 'Không tương thích', security_blocked: 'Bị chặn (bảo mật)', policy_blocked: 'Bị chặn (chính sách)',
};

const POLICY_TEXT = { answer_from_routing: 'SEO-OPS trả lời trực tiếp', provider_with_context: 'provider + context SEO-OPS', provider_without_context: 'provider tự tra cứu' };

/** Agent area: conversation, data analysis and planning. Conversations are per site + data language + provider. */
export function AgentView({ seo, siteId, dataLanguage, providers, provider, setProvider, onOpenPlan, siteLabel }) {
  const [conversations, setConversations] = useState([]);
  const [conv, setConv] = useState(null);
  const [live, setLive] = useState(null);
  const [input, setInput] = useState('');
  const [notice, setNotice] = useState(null);
  const convRef = useRef(null);
  convRef.current = conv;
  const endRef = useRef(null);

  const loadConversations = useCallback(async () => {
    if (!seo.connected || !siteId || !dataLanguage || !provider) { setConversations([]); return; }
    setConversations(await unwrap(api.listConversations(siteId, dataLanguage, provider)));
  }, [seo.connected, siteId, dataLanguage, provider]);

  useEffect(() => { setConv(null); loadConversations().catch((e) => setNotice(e.message)); }, [loadConversations]);
  useEffect(() => { if (endRef.current) endRef.current.scrollIntoView({ block: 'end' }); }, [conv, live]);

  useEffect(() => api.onEvent((ev) => {
    const current = convRef.current;
    if (!current || ev.conversationId !== current.id) return;
    if (ev.type === 'notice') { setNotice(ev.message); return; }
    setLive((l) => {
      const base = l || { text: '', tools: [], approvals: [], thinking: false, status: 'running' };
      switch (ev.type) {
        case 'run.started': return { ...base, status: 'running', startedAt: Date.now() };
        case 'message.blocks': return { ...base, blocks: ev.blocks };
        case 'message.output': return { ...base, output: ev.blocks };
        case 'message.delta': return { ...base, text: base.text + ev.text, thinking: false };
        case 'thinking': return { ...base, thinking: true };
        case 'tool.started': return { ...base, tools: [...base.tools, { id: ev.toolCallId, name: ev.tool, title: ev.title, status: ev.status, request: ev.request }] };
        case 'tool.updated':
        case 'tool.completed': return { ...base, tools: base.tools.map((t) => (t.id === ev.toolCallId ? { ...t, status: ev.status, title: ev.title || t.title } : t)) };
        case 'tool.blocked': return { ...base, blocked: [...(base.blocked || []), { id: ev.toolCallId, name: ev.tool, title: ev.title, by: ev.by, reason: ev.reason, reasonText: ev.reasonText, request: ev.request }] };
        case 'approval.required': return { ...base, approvals: [...base.approvals, ev] };
        case 'run.completed': return { ...base, status: 'completed' };
        case 'run.cancelled': return { ...base, status: 'cancelled' };
        case 'run.failed': return { ...base, status: 'failed', error: ev.error };
        default: return base;
      }
    });
  }), []);

  const openConversation = async (id) => { setLive(null); setConv(await unwrap(api.getConversation(siteId, dataLanguage, provider, id))); };
  const newConversation = async () => { setLive(null); const c = await unwrap(api.createConversation(siteId, dataLanguage, provider)); setConv(c); loadConversations(); return c; };

  const send = async (preset) => {
    const text = (preset || input).trim();
    let c = conv;
    if (!text || (live && live.status === 'running')) return;
    if (!c) c = await newConversation();
    setInput('');
    setNotice(null);
    setConv({ ...c, messages: [...c.messages, { role: 'user', text }] });
    setLive({ text: '', tools: [], approvals: [], thinking: false, status: 'running', startedAt: Date.now() });
    const res = await api.send({ siteId, dataLanguage, provider, conversationId: c.id, text });
    setConv(await unwrap(api.getConversation(siteId, dataLanguage, provider, c.id)));
    setLive(null);
    if (!res.ok) setNotice(ERROR_TEXT[res.error.kind] || res.error.message);
    else if (res.data.error) setNotice(ERROR_TEXT[res.data.error.kind] || res.data.error.message);
    loadConversations();
  };

  const cancel = () => { if (conv) api.cancel(conv.id); };
  const resolveApproval = async (approval, allow) => {
    await api.resolvePermission(provider, approval.requestKey, allow);
    setLive((l) => (l ? { ...l, approvals: l.approvals.filter((a) => a.requestKey !== approval.requestKey) } : l));
  };
  const running = live && live.status === 'running';
  const providerInfo = providers.find((p) => p.id === provider);

  return (
    <div className="agent">
      <aside className="agent-side">
        <label className="field">AI Provider
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            {provider === '' && <option value="">— Chưa có provider khả dụng —</option>}
            {providers.map((p) => <option key={p.id} value={p.id} disabled={!p.usable}>{p.label} · {STATUS_TEXT[p.status] || p.status}</option>)}
          </select>
        </label>
        {providerInfo && <div className="muted small">{providerInfo.kind === 'acp' ? `Runtime: ${providerInfo.running ? 'đang chạy' : 'chưa chạy'} · ` : ''}{providerInfo.billing}</div>}
        <div className="row between"><b className="small">Hội thoại</b><button onClick={newConversation} disabled={!seo.connected || !siteId || !provider}>+ Mới</button></div>
        <ul className="convs">
          {conversations.map((c) => <li key={c.id} className={conv && conv.id === c.id ? 'active' : ''} onClick={() => openConversation(c.id)}>{c.title}</li>)}
          {conversations.length === 0 && <li className="muted small">Chưa có hội thoại cho {siteLabel}.</li>}
        </ul>
      </aside>
      <section className="chat">
        <header className="chat-head">
          <div><b>{conv ? conv.title : 'Agent'}</b><div className="muted small">{siteLabel} · {providerInfo ? providerInfo.label : 'chưa chọn provider'} · không có paid fallback</div></div>
        </header>
        <div className="messages">
          {!conv && (
            <div className="agent-empty">
              <h3>Phân tích dữ liệu và lập kế hoạch</h3>
              <p className="muted">Agent dùng dữ liệu SEO-OPS của website đang chọn. Mọi đề xuất thay đổi được trình bày dưới dạng Plan để bạn xem trước và duyệt; không có thay đổi nào được áp dụng tự động.</p>
              <div className="suggestions">
                {['Tạo báo cáo tổng quan bài viết với metric, bảng và biểu đồ, kèm phân tích.', 'Thêm số bài viết chưa có internal link và tỷ lệ phần trăm vào Article Report.', 'Phân tích website và lập kế hoạch cải thiện SEO cho Keyword, Internal Link và Article.'].map((s) => <button key={s} className="chip" onClick={() => send(s)} disabled={!seo.connected || !provider}>{s}</button>)}
              </div>
            </div>
          )}
          {conv && conv.messages.map((m, i) => <Message key={i} m={m} onOpenPlan={onOpenPlan} />)}
          {live && <LiveTurn live={live} onApprove={resolveApproval} onOpenPlan={onOpenPlan} />}
          {notice && <div className="banner warn">{notice}</div>}
          <div ref={endRef} />
        </div>
        <footer className="composer">
          <textarea value={input} placeholder="Hỏi, yêu cầu báo cáo, hoặc yêu cầu lập kế hoạch…" disabled={!seo.connected || !provider}
            onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
          {running ? <button className="danger" onClick={cancel}>Dừng</button> : <button className="primary" onClick={() => send()} disabled={!input.trim() || !provider}>Gửi</button>}
        </footer>
      </section>
    </div>
  );
}

function Message({ m, onOpenPlan }) {
  const body = m.role === 'assistant'
    ? (Array.isArray(m.output) && m.output.length ? <TypedBlocks blocks={m.output} onOpenPlan={onOpenPlan} /> : (m.text || m.blocks ? <RichText text={m.text} blocks={m.blocks} /> : '(không có nội dung)'))
    : m.text;
  return (
    <div className={`msg ${m.role}`}>
      {m.role === 'assistant' && m.metrics && Array.isArray(m.metrics.tools) && <ToolActivity tools={m.metrics.tools} blocked={m.metrics.blocked} />}
      <div className="bubble">{body}</div>
      {m.role === 'assistant' && (
        <div className="meta">
          {m.outcome && m.outcome !== 'completed' && <span className={`tag ${m.outcome}`}>{m.outcome}</span>}
          {m.error && <span className="tag failed">{ERROR_TEXT[m.error.kind] || m.error.message}</span>}
          {m.metrics && <span>{m.metrics.ttftMs != null ? `TTFT ${(m.metrics.ttftMs / 1000).toFixed(1)}s · ` : ''}Tổng {(m.metrics.totalMs / 1000).toFixed(1)}s · {m.metrics.toolCalls} tool{m.metrics.blocked && m.metrics.blocked.length ? ` · chặn ${m.metrics.blocked.length}` : ''}</span>}
          {m.metrics && m.metrics.readMode && <span className="tag warn">Chế độ đọc · chưa áp dụng thay đổi</span>}
          {m.metrics && m.metrics.typedOutput && <span className="tag route">typed output · {m.metrics.typedOutput.fences} khối{m.metrics.typedOutput.rejected ? ` · ${m.metrics.typedOutput.rejected} bị từ chối` : ''}</span>}
          {m.metrics && m.metrics.routing && <span className="tag route" title={m.metrics.routing.skill || ''}>route: {[m.metrics.routing.capability || m.metrics.routing.outcome, POLICY_TEXT[m.metrics.routing.policy] || m.metrics.routing.policy].filter(Boolean).join(' · ')}</span>}
        </div>
      )}
    </div>
  );
}

function LiveTurn({ live, onApprove, onOpenPlan }) {
  return (
    <div className="msg assistant live">
      <ToolActivity tools={live.tools} blocked={live.blocked} live />
      {live.approvals.map((a) => (
        <div key={a.requestKey} className="approval">Agent muốn gọi <b>{a.tool || a.title}</b>
          <button className="primary" onClick={() => onApprove(a, true)}>Cho phép</button>
          <button onClick={() => onApprove(a, false)}>Từ chối</button>
        </div>
      ))}
      <div className="bubble">{live.output ? <TypedBlocks blocks={live.output} onOpenPlan={onOpenPlan} /> : (live.text || live.blocks ? <RichText text={live.text} blocks={live.blocks} /> : (live.thinking ? 'Đang phân tích…' : 'Đang xử lý…'))}</div>
      {live.error && <div className="banner danger small">{ERROR_TEXT[live.error.kind] || live.error.message}</div>}
    </div>
  );
}
