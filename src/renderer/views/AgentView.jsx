import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, unwrap, ERROR_TEXT } from '../api';
import { autocompleteQuery, insertTag } from '../refs';
import { RichText } from '../RichText';
import { TypedBlocks } from '../output/TypedBlocks';
import ToolActivity from './ToolActivity';
import { userFacingText } from '../output/structured-text';

const STATUS_TEXT = {
  available: 'Khả dụng', installed: 'Đã cài đặt', not_installed: 'Chưa cài đặt', auth_required: 'Chưa đăng nhập',
  incompatible: 'Không tương thích', security_blocked: 'Bị chặn (bảo mật)', policy_blocked: 'Bị chặn (chính sách)',
};

const POLICY_TEXT = { answer_from_routing: 'SEO-OPS trả lời trực tiếp', provider_with_context: 'provider + context SEO-OPS', provider_without_context: 'provider tự tra cứu' };

/** Execution phases owned by the main process (the renderer only mirrors them). */
const PHASE_TEXT = {
  routing: 'Đang định tuyến và đọc dữ liệu SEO-OPS…',
  provider: 'Agent đang phân tích…',
  validating: 'Đang kiểm tra kết quả có cấu trúc…',
  correcting: 'Kết quả chưa hợp lệ — Agent đang sửa (1 lần duy nhất)…',
  saving_plan: 'Đang lưu Plan…',
  persisting: 'Đang hoàn tất…',
};

const OUTCOME_TEXT = { cancelled: 'đã dừng', failed: 'lỗi', failed_validation: 'chưa tạo được Plan', interrupted: 'bị gián đoạn' };
const RETRYABLE = new Set(['failed', 'failed_validation', 'interrupted', 'cancelled']);

/**
 * Renderer-session memory: which conversation was open per scope and where the reader was. The Agent view
 * unmounts on navigation; execution itself lives in the main process and is never restarted from here.
 */
const UI = { convByScope: new Map(), scroll: new Map() };

const emptyLive = (extra = {}) => ({ text: '', tools: [], blocked: [], approvals: [], status: 'running', phase: 'routing', preliminary: null, startedAt: Date.now(), model: null, ...extra });
const liveFromSnapshot = (s) => emptyLive({ text: s.text || '', tools: s.tools || [], blocked: s.blocked || [], approvals: s.approvals || [], phase: s.phase, preliminary: s.preliminary, notices: s.notices || [], startedAt: s.startedAt, providerPrompts: s.providerPrompts, model: s.model || null });

/** Agent area: conversation, data analysis and planning. Conversations are per site + data language + provider. */
export function AgentView({ seo, siteId, dataLanguage, providers, provider, setProvider, onOpenPlan, siteLabel, openRequest = null }) {
  const scopeKey = `${siteId}|${dataLanguage}|${provider}`;
  const [conversations, setConversations] = useState([]);
  const [conv, setConv] = useState(null);
  const [live, setLive] = useState(null);
  const [input, setInput] = useState('');
  const [notice, setNotice] = useState(null);
  const [showJump, setShowJump] = useState(false);
  const convRef = useRef(null);
  convRef.current = conv;
  const boxRef = useRef(null);
  const stickRef = useRef(true);
  const restoreRef = useRef(null);

  const loadConversations = useCallback(async () => {
    if (!seo.connected || !siteId || !dataLanguage || !provider) { setConversations([]); return; }
    setConversations(await unwrap(api.listConversations(siteId, dataLanguage, provider)));
  }, [seo.connected, siteId, dataLanguage, provider]);

  /** Opens a conversation and adopts its running turn (if any) from the main process. Never re-sends anything. */
  const openConversation = useCallback(async (id, { restoreScroll = false } = {}) => {
    const c = await unwrap(api.getConversation(siteId, dataLanguage, provider, id));
    if (!c) { setConv(null); setLive(null); return null; }
    const snap = c.running ? await unwrap(api.activeTurn(c.id)) : null;
    restoreRef.current = restoreScroll && UI.scroll.has(c.id) ? UI.scroll.get(c.id) : null;
    stickRef.current = restoreRef.current == null;
    setConv(c);
    setLive(snap ? liveFromSnapshot(snap) : null);
    UI.convByScope.set(scopeKey, c.id);
    return c;
  }, [siteId, dataLanguage, provider, scopeKey]);

  const reloadCurrent = useCallback(async (id) => {
    const c = await unwrap(api.getConversation(siteId, dataLanguage, provider, id));
    if (convRef.current && convRef.current.id === id) { setConv(c); setLive(null); }
    loadConversations().catch(() => {});
  }, [siteId, dataLanguage, provider, loadConversations]);

  useEffect(() => {
    setConv(null); setLive(null);
    loadConversations().catch((e) => setNotice(e.message));
    const remembered = UI.convByScope.get(scopeKey);
    if (remembered) openConversation(remembered, { restoreScroll: true }).catch(() => UI.convByScope.delete(scopeKey));
  }, [loadConversations]); // eslint-disable-line

  // --- scrolling: follow new content only while the reader is at the bottom -------------------------------
  const onScroll = () => {
    const el = boxRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stickRef.current = near;
    setShowJump(!near);
    if (convRef.current) UI.scroll.set(convRef.current.id, el.scrollTop);
  };
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    if (restoreRef.current != null) {
      el.scrollTop = restoreRef.current; restoreRef.current = null;
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      stickRef.current = near; setShowJump(!near);
      return;
    }
    if (stickRef.current) el.scrollTop = el.scrollHeight;
    else setShowJump(true);
  }, [conv, live]);
  const jumpToBottom = () => {
    const el = boxRef.current;
    if (!el) return;
    stickRef.current = true;
    setShowJump(false);
    el.scrollTop = el.scrollHeight;
  };

  // --- events from the main process (the execution owner) --------------------------------------------------
  useEffect(() => api.onEvent((ev) => {
    const current = convRef.current;
    if (!current || ev.conversationId !== current.id) return;
    if (ev.type === 'notice') { setNotice(ev.message); return; }
    if (ev.type === 'turn.finished') { reloadCurrent(current.id).catch(() => {}); return; }
    if (ev.type === 'turn.model') {
      setLive((l) => (l ? { ...l, model: ev.model } : emptyLive({ model: ev.model })));
      return;
    }
    setLive((l) => {
      const base = l || emptyLive();
      switch (ev.type) {
        case 'turn.started': return emptyLive({ startedAt: ev.startedAt || Date.now() });
        case 'turn.phase': return { ...base, phase: ev.phase };
        case 'turn.preliminary': return { ...base, preliminary: ev.blocks };
        case 'turn.notice': return { ...base, notices: [...(base.notices || []), ev.notice] };
        case 'message.delta': return { ...base, text: base.text + ev.text };
        case 'tool.started': return { ...base, tools: [...base.tools, { id: ev.toolCallId, name: ev.tool, title: ev.title, status: ev.status, request: ev.request }] };
        case 'tool.updated':
        case 'tool.completed': return { ...base, tools: base.tools.map((t) => (t.id === ev.toolCallId ? { ...t, status: ev.status, title: ev.title || t.title } : t)) };
        case 'tool.blocked': return { ...base, blocked: [...(base.blocked || []), { id: ev.toolCallId, name: ev.tool, title: ev.title, by: ev.by, reason: ev.reason, reasonText: ev.reasonText, request: ev.request }] };
        case 'approval.required': return { ...base, approvals: [...base.approvals, ev] };
        case 'run.failed': return { ...base, error: ev.error };
        // run.completed / run.cancelled are provider-level: the turn ends only with turn.finished.
        default: return base;
      }
    });
  }), [reloadCurrent]);

  // V0.5 WP10: a Plan dialogue request opens the originating conversation (once scope matches) with the draft.
  const consumedRef = useRef(null);
  useEffect(() => {
    const r = openRequest;
    if (!r || consumedRef.current === r.at) return;
    if (r.siteId && Number(r.siteId) !== Number(siteId)) return;
    if (r.dataLanguage && r.dataLanguage !== dataLanguage) return;
    if (r.provider && r.provider !== provider) return;
    consumedRef.current = r.at;
    (async () => {
      if (r.conversationId) {
        UI.convByScope.set(scopeKey, r.conversationId);
        const c = await openConversation(r.conversationId).catch(() => null);
        if (!c) { UI.convByScope.delete(scopeKey); setConv(null); setNotice('Hội thoại gốc không còn trong phạm vi này — câu hỏi sẽ mở hội thoại mới (ngữ cảnh Plan vẫn được gửi qua tham chiếu $).'); }
      }
      setInput(r.draft || '');
    })();
  }, [openRequest, siteId, dataLanguage, provider, scopeKey, openConversation]);

  // V0.6 WP9: `$` reference autocomplete (legacy § still accepted); prices like "$100" never open it.
  const [suggest, setSuggest] = useState([]);
  const [refBusy, setRefBusy] = useState(false);
  // B-125: suggestions may come from the website (server read) — debounce and drop out-of-order answers.
  const suggestSeq = useRef(0);
  const suggestTimer = useRef(null);
  const onInput = (v) => {
    setInput(v);
    const m = autocompleteQuery(v);
    clearTimeout(suggestTimer.current);
    const seq = ++suggestSeq.current;
    if (!m || !siteId) { setSuggest([]); return; }
    suggestTimer.current = setTimeout(() => {
      setRefBusy(true);
      unwrap(api.plansV2.suggestRefs({ siteId, dataLanguage, query: m.query, kind: m.kind }))
        .then((list) => { if (seq === suggestSeq.current) setSuggest(list || []); })
        .catch(() => { if (seq === suggestSeq.current) setSuggest([]); })
        .finally(() => { if (seq === suggestSeq.current) setRefBusy(false); });
    }, 250);
  };
  const stopSuggest = () => { suggestSeq.current++; clearTimeout(suggestTimer.current); setSuggest([]); setRefBusy(false); };
  // Warm the website topic list for $Topic: suggestions (paged read, cached in the main process).
  useEffect(() => { if (siteId) api.plansV2.suggestRefs({ siteId, dataLanguage, query: '', kind: 'Topic' }).catch(() => {}); }, [siteId, dataLanguage]);
  const pickRef = (tag) => { setInput((v) => insertTag(v, tag)); stopSuggest(); };

  const newConversation = async () => {
    setLive(null);
    const c = await unwrap(api.createConversation(siteId, dataLanguage, provider));
    stickRef.current = true;
    setConv(c);
    UI.convByScope.set(scopeKey, c.id);
    loadConversations();
    return c;
  };

  const runTurn = async (c, call) => {
    setNotice(null);
    stickRef.current = true;
    setLive(emptyLive());
    const res = await call();
    if (convRef.current && convRef.current.id === c.id) await reloadCurrent(c.id).catch(() => {});
    if (!res.ok) setNotice(ERROR_TEXT[res.error.kind] || res.error.message);
  };

  // V0.6 WP4/WP7: Master Strategy Directions. Generate = exactly one active Direction + a short request.
  const [directions, setDirections] = useState([]);
  const [directionId, setDirectionId] = useState('');
  const [generate, setGenerate] = useState(false);
  useEffect(() => {
    let alive = true;
    setDirectionId(''); setGenerate(false);
    if (!api.foundation) return undefined;
    unwrap(api.foundation.strategy(siteId)).then((d) => { if (alive) setDirections(d && d.active ? d.active.body.directions.filter((x) => x.status === 'active') : []); }).catch(() => alive && setDirections([]));
    return () => { alive = false; };
  }, [siteId]);
  const direction = directions.find((d) => d.id === directionId) || null;

  const send = async (preset) => {
    const raw = (preset || input).trim();
    let c = conv;
    if (!raw || (live && live.status === 'running') || (c && c.running)) return;
    if (generate && (!direction || raw.length > 600)) { setNotice(!direction ? 'Generate cần chọn đúng một Direction.' : 'Yêu cầu Generate cần ngắn gọn (tối đa 600 ký tự).'); return; }
    const text = generate ? `Generate theo hướng “${direction.name}”: ${raw}` : raw;
    if (!c) c = await newConversation();
    setInput('');
    setConv({ ...c, messages: [...c.messages, { role: 'user', text }] });
    await runTurn(c, () => api.send({ siteId, dataLanguage, provider, conversationId: c.id, text, directionId: direction ? direction.id : null, mode: generate ? 'generate' : null }));
  };

  const retry = async () => {
    const c = conv;
    if (!c || (live && live.status === 'running')) return;
    await runTurn(c, () => api.retry({ siteId, dataLanguage, provider, conversationId: c.id }));
  };

  const cancel = () => { if (conv) api.cancel(conv.id); };
  const resolveApproval = async (approval, allow) => {
    await api.resolvePermission(provider, approval.requestKey, allow);
    setLive((l) => (l ? { ...l, approvals: l.approvals.filter((a) => a.requestKey !== approval.requestKey) } : l));
  };
  const running = !!(live && live.status === 'running');
  const providerInfo = providers.find((p) => p.id === provider);
  const lastAssistant = conv ? [...conv.messages].reverse().find((m) => m.role === 'assistant') : null;
  const lastIsAssistant = conv && conv.messages.length && conv.messages[conv.messages.length - 1].role === 'assistant';

  return (
    <div className="agent">
      <aside className="agent-side">
        <div className="field" data-agent="provider-exec">
          <div className="small"><b>Provider đang sử dụng</b></div>
          <div>{providerInfo ? `${providerInfo.label} · ${STATUS_TEXT[providerInfo.status] || providerInfo.status}` : (provider || '— chưa chọn —')}</div>
          <div className="muted small">Chọn tại thanh trên (cạnh Website / Ngôn ngữ). Model/Thinking tại Settings.</div>
        </div>
        {providerInfo && <div className="muted small">{providerInfo.kind === 'acp' ? `Runtime: ${providerInfo.running ? 'đang chạy' : 'chưa chạy'} · ` : ''}{providerInfo.billing}</div>}
        {providerInfo && providerInfo.activeModel && (providerInfo.activeModel.model || providerInfo.activeModel.thoughtLevel) && (
          <div className="muted small" data-active-model>
            Model: {providerInfo.activeModel.modelName || providerInfo.activeModel.model || '—'}
            {providerInfo.activeModel.thoughtLevel ? ` · Thinking: ${providerInfo.activeModel.thoughtLevelName || providerInfo.activeModel.thoughtLevel}` : ''}
          </div>
        )}
        {providerInfo && providerInfo.prefs && (providerInfo.prefs.model || providerInfo.prefs.thoughtLevel) && !(providerInfo.activeModel && providerInfo.activeModel.model) && (
          <div className="muted small">Ưu tiên đã lưu: {[providerInfo.prefs.model, providerInfo.prefs.thoughtLevel].filter(Boolean).join(' · ')} (áp dụng khi mở session)</div>
        )}
        <div className="row between"><b className="small">Hội thoại</b><button onClick={newConversation} disabled={!seo.connected || !siteId || !provider} title={!seo.connected ? 'Chưa kết nối SEO-OPS' : !siteId ? 'Chọn một website ở thanh trên' : !provider ? 'Chọn Agent Provider ở thanh trên' : undefined}>+ Mới</button></div>
        <ul className="convs">
          {conversations.map((c) => <li key={c.id} className={conv && conv.id === c.id ? 'active' : ''} onClick={() => openConversation(c.id)}>{c.running && <span className="run-dot" title="Đang chạy">●</span>}{c.title}</li>)}
          {conversations.length === 0 && <li className="muted small">Chưa có hội thoại cho {siteLabel}.</li>}
        </ul>
      </aside>
      <section className="chat">
        <header className="chat-head">
          <div><b>{conv ? conv.title : 'Agent'}</b><div className="muted small">{siteLabel} · {providerInfo ? providerInfo.label : 'chưa chọn provider'} · không có paid fallback</div></div>
        </header>
        <div className="messages-wrap">
          <div className="messages" ref={boxRef} onScroll={onScroll} data-messages>
            {!conv && (
              <div className="agent-empty">
                <h3>Phân tích dữ liệu và lập kế hoạch</h3>
                <p className="muted">Agent dùng dữ liệu SEO-OPS của website đang chọn. Mọi đề xuất thay đổi được trình bày dưới dạng Plan để bạn xem trước và duyệt; không có thay đổi nào được áp dụng tự động.</p>
                <div className="suggestions">
                  {['Tạo báo cáo tổng quan bài viết với metric, bảng và biểu đồ, kèm phân tích.', 'Thêm số bài viết chưa có internal link và tỷ lệ phần trăm vào Article Report.', 'Phân tích website và lập kế hoạch cải thiện SEO cho Keyword, Internal Link và Article.'].map((s) => <button key={s} className="chip" onClick={() => send(s)} disabled={!seo.connected || !provider}>{s}</button>)}
                </div>
              </div>
            )}
            {conv && conv.messages.map((m, i) => (
              <Message key={i} m={m} onOpenPlan={onOpenPlan}
                onRetry={!running && lastIsAssistant && m === lastAssistant && RETRYABLE.has(m.outcome) ? retry : null} />
            ))}
            {live && <LiveTurn live={live} onApprove={resolveApproval} onOpenPlan={onOpenPlan} />}
            {notice && <div className="banner warn">{notice}</div>}
          </div>
          {showJump && <button className="jump-bottom" onClick={jumpToBottom} data-jump-bottom>↓ Mới nhất</button>}
        </div>
        {directions.length > 0 && (
          <div className="composer-direction row small" data-direction-bar>
            <label>Direction
              <select value={directionId} onChange={(e) => { setDirectionId(e.target.value); if (!e.target.value) setGenerate(false); }} data-direction-select>
                <option value="">Không chọn (hỏi chung)</option>
                {directions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
            <label className="row"><input type="checkbox" checked={generate} disabled={!directionId} onChange={(e) => setGenerate(e.target.checked)} data-generate-toggle /> Generate (một Direction + yêu cầu ngắn)</label>
            {generate && <span className="muted">Agent đề xuất nội dung mới trước cho hướng “{direction && direction.name}”; không đề xuất dọn dẹp.</span>}
          </div>
        )}
        <footer className="composer">
          {refBusy && suggest.length === 0 && <ul className="ref-suggest" data-ref-busy><li className="muted small">Đang tìm trên website…</li></ul>}
          {suggest.length > 0 && (
            <ul className="ref-suggest" data-ref-suggest>{suggest.slice(0, 12).map((x) => (
              <li key={x.tag} onMouseDown={(e) => { e.preventDefault(); pickRef(x.tag); }}><code>{x.tag}</code> <span className="muted small">{x.label}</span></li>
            ))}</ul>
          )}
          <textarea value={input} maxLength={generate ? 600 : 8000} placeholder={generate ? 'Yêu cầu ngắn, ví dụ: 10 bài mới cho khách mua sỉ' : 'Hỏi, yêu cầu báo cáo, hoặc lập kế hoạch… Gõ $ để tham chiếu Plan / bài viết / từ khóa ($Plan:024, $Article:373)'} disabled={!seo.connected || !provider}
            onChange={(e) => onInput(e.target.value)} onKeyDown={(e) => {
              if (e.key === 'Tab' && suggest.length) { e.preventDefault(); pickRef(suggest[0].tag); return; }
              if (e.key === 'Escape' && suggest.length) { stopSuggest(); return; }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); stopSuggest(); send(); }
            }} />
          {running ? <button className="danger" onClick={cancel}>Dừng</button> : <button className="primary" onClick={() => send()} disabled={!input.trim() || !provider} title={!provider ? 'Chọn Agent Provider ở thanh trên' : !input.trim() ? 'Nhập nội dung trước khi gửi' : undefined}>Gửi</button>}
        </footer>
      </section>
    </div>
  );
}

function Preliminary({ blocks, onOpenPlan, final = false }) {
  if (!Array.isArray(blocks) || !blocks.length) return null;
  const body = <TypedBlocks blocks={blocks} onOpenPlan={onOpenPlan} />;
  if (final) return <details className="preliminary"><summary>Dữ liệu SEO-OPS đã dùng cho câu trả lời</summary>{body}</details>;
  return <div className="preliminary" data-preliminary><div className="preliminary-head">Dữ liệu SEO-OPS (sơ bộ — chưa phải đề xuất của Agent)</div>{body}</div>;
}

function Notices({ list }) {
  if (!Array.isArray(list) || !list.length) return null;
  return <div className="turn-notices" data-notices>{list.map((n, i) => <div key={i} className={`notice notice-${n.kind}`}>ℹ {n.text}</div>)}</div>;
}

function Message({ m, onOpenPlan, onRetry }) {
  let body = m.text;
  let diagnostics = null;
  if (m.role === 'assistant') {
    const providerAnswer = !!(m.metrics && m.metrics.routing && m.metrics.routing.providerCalled);
    const prose = providerAnswer || !Array.isArray(m.output) ? userFacingText(m.text).prose : '';
    const hasOutput = Array.isArray(m.output) && m.output.length;
    body = (
      <>
        {prose && <RichText text={prose} blocks={!hasOutput && !providerAnswer ? m.blocks : null} />}
        {!prose && !hasOutput && m.blocks && <RichText text={m.text} blocks={m.blocks} />}
        {hasOutput && <TypedBlocks blocks={m.output} onOpenPlan={onOpenPlan} />}
        {!prose && !hasOutput && !m.blocks && !m.error && '(không có nội dung)'}
      </>
    );
    if (Array.isArray(m.planV2Raw) && m.planV2Raw.length) {
      diagnostics = (
        <details className="diagnostics small"><summary>Chi tiết kỹ thuật (chẩn đoán)</summary>
          {m.metrics && m.metrics.planV2 && Array.isArray(m.metrics.planV2.attempts) && <div className="muted">{m.metrics.planV2.attempts.length} lần thử · lỗi kiểm tra được lưu để điều tra</div>}
          {m.planV2Raw.map((r, i) => <pre key={i}>{String(r).slice(0, 20000)}</pre>)}
        </details>
      );
    }
  }
  return (
    <div className={`msg ${m.role}`}>
      {m.role === 'assistant' && m.metrics && Array.isArray(m.metrics.tools) && <ToolActivity tools={m.metrics.tools} blocked={m.metrics.blocked} />}
      {m.role === 'assistant' && <Notices list={m.notices} />}
      {m.role === 'assistant' && <Preliminary blocks={m.preliminary} onOpenPlan={onOpenPlan} final />}
      <div className="bubble">{body}</div>
      {m.role === 'assistant' && m.error && <div className="banner danger small">{ERROR_TEXT[m.error.kind] || m.error.message}</div>}
      {diagnostics}
      {m.role === 'assistant' && (
        <div className="meta">
          {m.outcome && m.outcome !== 'completed' && <span className={`tag ${m.outcome}`}>{OUTCOME_TEXT[m.outcome] || m.outcome}</span>}
          {onRetry && <button className="small" onClick={onRetry} data-retry>Chạy lại</button>}
          {m.metrics && m.metrics.model && (m.metrics.model.model || m.metrics.model.thoughtLevel) && (
            <span className="tag" data-msg-model>{[m.metrics.model.modelName || m.metrics.model.model, m.metrics.model.thoughtLevelName || m.metrics.model.thoughtLevel].filter(Boolean).join(' · ')}</span>
          )}
          {m.metrics && m.metrics.totalMs != null && <span>{m.metrics.ttftMs != null ? `TTFT ${(m.metrics.ttftMs / 1000).toFixed(1)}s · ` : ''}Tổng {(m.metrics.totalMs / 1000).toFixed(1)}s · {m.metrics.toolCalls} tool{m.metrics.blocked && m.metrics.blocked.length ? ` · chặn ${m.metrics.blocked.length}` : ''}{m.metrics.providerPrompts ? ` · ${m.metrics.providerPrompts} lần gọi provider` : ''}</span>}
          {m.metrics && m.metrics.readMode && <span className="tag warn">Chế độ đọc · chưa áp dụng thay đổi</span>}
          {m.metrics && m.metrics.routing && <span className="tag route" title={m.metrics.routing.skill || ''}>route: {[m.metrics.routing.capability || m.metrics.routing.outcome, POLICY_TEXT[m.metrics.routing.providerCalled === false ? 'answer_from_routing' : m.metrics.routing.policy] || m.metrics.routing.policy].filter(Boolean).join(' · ')}</span>}
        </div>
      )}
    </div>
  );
}

function Elapsed({ since }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.round((Date.now() - (since || Date.now())) / 1000));
  return <span className="muted small">{s >= 60 ? `${Math.floor(s / 60)} phút ${s % 60}s` : `${s}s`}</span>;
}

const OPERATION_TEXT = {
  'file.read': 'đọc file', 'file.write': 'ghi file', 'file.edit': 'sửa file', 'file.delete': 'xóa file',
  'directory.list': 'liệt kê thư mục', search: 'tìm kiếm trong file', network: 'truy cập mạng',
  subagent: 'chạy agent phụ', mcp: 'gọi công cụ MCP', app: 'dùng chức năng ứng dụng',
};

/**
 * Secured runtime (Core permission engine) request: requests the engine rejects on its own (shell, .env,
 * keys, credential stores...) never get here, so every button below is a real choice for the user.
 */
function ScopedApproval({ approval: a, onApprove }) {
  const p = a.permission;
  const scopes = p.scopes || ['once'];
  const answer = (decision, scope) => onApprove(a, { decision, scope });
  return (
    <div className="approval scoped" data-approval-operation={p.operation}>
      <div>Agent muốn <b>{OPERATION_TEXT[p.operation] || p.operation}</b>{a.tool ? <> qua <b>{a.tool}</b></> : null}
        {p.resources && p.resources.length > 0 && <ul className="small">{p.resources.map((r) => <li key={`${r.type}:${r.value}`}><code>{r.value}</code></li>)}</ul>}
      </div>
      <div className="approval-actions">
        <button className="primary" onClick={() => answer('allow', 'once')}>Cho phép 1 lần</button>
        {scopes.includes('session') && <button onClick={() => answer('allow', 'session')}>Cho phép trong phiên</button>}
        {scopes.includes('persistent') && <button onClick={() => answer('allow', 'persistent')}>Luôn cho phép tài nguyên này</button>}
        <button onClick={() => answer('deny', 'once')}>Từ chối</button>
        {scopes.includes('persistent') && <button onClick={() => answer('deny', 'persistent')}>Luôn từ chối</button>}
      </div>
    </div>
  );
}

function LiveTurn({ live, onApprove, onOpenPlan }) {
  const { prose, structuredChars } = userFacingText(live.text);
  const modelLabel = live.model && (live.model.modelName || live.model.model)
    ? [live.model.modelName || live.model.model, live.model.thoughtLevelName || live.model.thoughtLevel].filter(Boolean).join(' · ')
    : null;
  return (
    <div className="msg assistant live" data-live-phase={live.phase}>
      <div className="phase-bar"><span className="spinner" /> <b>{PHASE_TEXT[live.phase] || 'Đang xử lý…'}</b> <Elapsed since={live.startedAt} />{modelLabel && <span className="muted small" data-live-model> · {modelLabel}</span>}</div>
      <Notices list={live.notices} />
      <Preliminary blocks={live.preliminary} onOpenPlan={onOpenPlan} />
      <ToolActivity tools={live.tools} blocked={live.blocked} live />
      {live.approvals.map((a) => (a.permission ? <ScopedApproval key={a.requestKey} approval={a} onApprove={onApprove} /> : (
        <div key={a.requestKey} className="approval">Agent muốn gọi <b>{a.tool || a.title}</b>
          <button className="primary" onClick={() => onApprove(a, true)}>Cho phép</button>
          <button onClick={() => onApprove(a, false)}>Từ chối</button>
        </div>
      )))}
      {prose && <div className="bubble"><RichText text={prose} /></div>}
      {structuredChars > 0 && <div className="muted small structured-progress" data-structured-progress>Đang nhận kết quả có cấu trúc ({Math.round(structuredChars / 1024)} KB) — Plan sẽ hiển thị khi đã kiểm tra xong.</div>}
      {live.error && <div className="banner danger small">{ERROR_TEXT[live.error.kind] || live.error.message}</div>}
    </div>
  );
}
