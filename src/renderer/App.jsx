import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RichText } from './RichText';

const api = window.agent;

const STATUS_TEXT = {
  available: 'Khả dụng',
  installed: 'Đã cài đặt',
  not_installed: 'Chưa cài đặt',
  auth_required: 'Chưa đăng nhập',
  incompatible: 'Không tương thích',
  security_blocked: 'Bị chặn (bảo mật)',
  policy_blocked: 'Bị chặn (chính sách)',
};

const ERROR_TEXT = {
  auth_required: 'Cần đăng nhập. SEO-OPS Agent: bấm "Đăng nhập SEO-OPS". Native runtime: đăng nhập trong runtime của provider rồi gửi lại.',
  security_blocked: 'Provider bị chặn vì chưa đạt điều kiện bảo mật.',
  policy_blocked: 'Provider bị chặn vì chưa đạt điều kiện chính sách.',
  not_installed: 'Provider chưa được cài đặt.',
  incompatible: 'Provider không tương thích với phiên bản SEO-OPS / máy này.',
  rejected: 'SEO-OPS từ chối yêu cầu.',
  rate_limited: 'SEO-OPS đang giới hạn tần suất. Thử lại sau.',
  quota_exhausted: 'Hết quota của tài khoản provider. Không tự chuyển sang API trả phí. Chờ quota làm mới hoặc đổi provider.',
  offline: 'Native runtime đã dừng hoặc không chạy.',
  unavailable: 'Native runtime chưa được cài đặt.',
  timeout: 'Hết thời gian chờ.',
  permission_denied: 'Không có quyền.',
  unsupported: 'Thao tác không được hỗ trợ.',
  busy: 'Hội thoại đang chạy.',
};

async function unwrap(promise) {
  const res = await promise;
  if (!res.ok) {
    const err = new Error(res.error.message);
    err.kind = res.error.kind;
    if (res.error.fields) err.fields = res.error.fields;
    throw err;
  }
  return res.data;
}

export default function App() {
  const [settings, setSettings] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [seo, setSeo] = useState({ connected: false });
  const [seoError, setSeoError] = useState(null);
  const [providers, setProviders] = useState([]);
  const [provider, setProvider] = useState('');
  const [siteId, setSiteId] = useState(null);
  const [dataLanguage, setDataLanguage] = useState('');
  const [conversations, setConversations] = useState([]);
  const [conv, setConv] = useState(null);
  const [live, setLive] = useState(null); // in-flight assistant turn
  const [input, setInput] = useState('');
  const [notice, setNotice] = useState(null);
  const liveRef = useRef(null);
  liveRef.current = live;
  const convRef = useRef(null);
  convRef.current = conv;

  const refreshProviders = useCallback(async () => {
    const list = await unwrap(api.listProviders());
    setProviders(list);
    setProvider((cur) => (cur && list.some((p) => p.id === cur && p.usable) ? cur : (list.find((p) => p.usable) || {}).id || ''));
  }, []);

  useEffect(() => {
    unwrap(api.getSettings()).then((s) => { setSettings(s); if (!s.keyConfigured) setShowSettings(true); });
    refreshProviders().catch(() => {});
  }, [refreshProviders]);

  const connect = useCallback(async () => {
    setSeoError(null);
    try {
      const state = await unwrap(api.connect());
      setSeo(state);
      const nextSiteId = siteId ?? (state.sites[0] ? state.sites[0].siteId : null);
      const nextSite = state.sites.find((s) => s.siteId === nextSiteId);
      setSiteId(nextSiteId);
      setDataLanguage(nextSite?.primaryLanguage || nextSite?.languages?.[0]?.code || 'all');
    } catch (err) {
      setSeo({ connected: false });
      setSeoError(err.message);
    }
  }, [siteId]);

  useEffect(() => { if (settings && settings.keyConfigured && !seo.connected) connect(); }, [settings]); // eslint-disable-line

  const loadConversations = useCallback(async () => {
    if (!seo.connected || !siteId || !dataLanguage || !provider) { setConversations([]); return; }
    setConversations(await unwrap(api.listConversations(siteId, dataLanguage, provider)));
  }, [seo.connected, siteId, dataLanguage, provider]);

  useEffect(() => { setConv(null); loadConversations().catch((e) => setNotice(e.message)); }, [loadConversations]);

  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'provider.status') { refreshProviders().catch(() => {}); return; }
    const current = convRef.current;
    if (!current || ev.conversationId !== current.id) return;
    if (ev.type === 'notice') { setNotice(ev.message); return; }
    setLive((l) => {
      const base = l || { text: '', tools: [], approvals: [], thinking: false, status: 'running' };
      switch (ev.type) {
        case 'run.started': return { ...base, status: 'running', startedAt: Date.now() };
        case 'message.blocks': return { ...base, blocks: ev.blocks, refs: ev.refs };
        case 'message.delta': return { ...base, text: base.text + ev.text, thinking: false, firstTokenAt: base.firstTokenAt || Date.now() };
        case 'thinking': return { ...base, thinking: true };
        case 'tool.started': return { ...base, tools: [...base.tools, { id: ev.toolCallId, title: ev.title, status: ev.status }] };
        case 'tool.updated':
        case 'tool.completed': return { ...base, tools: base.tools.map((t) => (t.id === ev.toolCallId ? { ...t, status: ev.status, title: ev.title || t.title } : t)) };
        case 'tool.blocked': return { ...base, tools: [...base.tools, { id: `blocked-${base.tools.length}`, title: ev.title, status: 'blocked' }] };
        case 'approval.required': return { ...base, approvals: [...base.approvals, ev] };
        case 'usage.updated': return { ...base, usage: { used: ev.used, size: ev.size } };
        case 'agent.status': return { ...base, thinking: true, serverStatus: { runStatus: ev.runStatus, model: ev.model, attempts: ev.attempts } };
        case 'run.completed': return { ...base, status: 'completed' };
        case 'run.cancelled': return { ...base, status: 'cancelled' };
        case 'run.failed': return { ...base, status: 'failed', error: ev.error };
        default: return base;
      }
    });
  }), [refreshProviders]);

  const openConversation = async (id) => {
    setLive(null);
    setConv(await unwrap(api.getConversation(siteId, dataLanguage, provider, id)));
  };

  const newConversation = async () => {
    setLive(null);
    const c = await unwrap(api.createConversation(siteId, dataLanguage, provider));
    setConv(c);
    loadConversations();
  };

  const send = async () => {
    const text = input.trim();
    if (!text || !conv || (live && live.status === 'running')) return;
    setInput('');
    setNotice(null);
    setConv((c) => ({ ...c, messages: [...c.messages, { role: 'user', text }] }));
    setLive({ text: '', tools: [], approvals: [], thinking: false, status: 'running', startedAt: Date.now() });
    const res = await api.send({ siteId, dataLanguage, provider, conversationId: conv.id, text });
    const refreshed = await unwrap(api.getConversation(siteId, dataLanguage, provider, conv.id));
    setConv(refreshed);
    setLive(null);
    if (!res.ok) setNotice(ERROR_TEXT[res.error.kind] || res.error.message);
    else if (res.data.error) setNotice(ERROR_TEXT[res.data.error.kind] || res.data.error.message);
    loadConversations();
  };

  const cancel = () => { if (conv) api.cancel(conv.id); };

  const seoApiLogin = async () => {
    setNotice(null);
    try {
      const r = await unwrap(api.seoApiLogin());
      if (!r.signedIn) setNotice('Chưa đăng nhập SEO-OPS.');
    } catch (e) { setNotice(e.message); }
    await refreshProviders();
  };

  const seoApiLogout = async () => {
    await unwrap(api.seoApiLogout()).catch(() => {});
    await refreshProviders();
  };

  const acceptRisk = async (id) => {
    setNotice(null);
    try { await unwrap(api.acceptProviderRisk(id)); } catch (e) { setNotice(e.message); }
    await refreshProviders();
  };

  const revokeRisk = async (id) => {
    await unwrap(api.revokeProviderRisk(id)).catch(() => {});
    await refreshProviders();
  };

  const resolveApproval = async (approval, allow) => {
    await api.resolvePermission(provider, approval.requestKey, allow);
    setLive((l) => (l ? { ...l, approvals: l.approvals.filter((a) => a.requestKey !== approval.requestKey) } : l));
  };

  const providerInfo = providers.find((p) => p.id === provider);
  const site = useMemo(() => (seo.sites || []).find((s) => s.siteId === siteId), [seo, siteId]);
  const languageLabel = dataLanguage === 'all' ? 'Tất cả ngôn ngữ' : (site?.languages || []).find((x) => x.code === dataLanguage)?.label || dataLanguage;
  const running = live && live.status === 'running';

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">SEO-OPS Desktop Agent</div>

        <section>
          <div className="label">SEO-OPS</div>
          <div className={`status ${seo.connected ? 'ok' : 'off'}`}>
            {seo.connected ? `Đã kết nối · ${seo.connection.name}` : 'Chưa kết nối'}
          </div>
          {seoError && <div className="error small">{seoError}</div>}
          <div className="row">
            <button onClick={connect} disabled={!settings || !settings.keyConfigured}>Kết nối lại</button>
            <button onClick={() => setShowSettings(true)}>Cài đặt</button>
          </div>
        </section>

        <section>
          <div className="label">Website</div>
          <select value={siteId ?? ''} onChange={(e) => {
            const nextId = Number(e.target.value) || null;
            const nextSite = (seo.sites || []).find((s) => s.siteId === nextId);
            setSiteId(nextId);
            setDataLanguage(nextSite?.primaryLanguage || nextSite?.languages?.[0]?.code || 'all');
          }} disabled={!seo.connected}>
            {(seo.sites || []).map((s) => <option key={s.siteId} value={s.siteId}>{s.domain} (#{s.siteId})</option>)}
          </select>
        </section>

        <section>
          <div className="label">Ngôn ngữ dữ liệu</div>
          <select value={dataLanguage} onChange={(e) => setDataLanguage(e.target.value)} disabled={!seo.connected || !site}>
            {(site?.languages || []).map((language) => <option key={language.code} value={language.code}>{language.label}{language.code === site.primaryLanguage ? ' · chính' : ''}</option>)}
            <option value="all">Tất cả ngôn ngữ</option>
          </select>
          <div className="small muted">Không thay đổi ngôn ngữ giao tiếp của Agent.</div>
        </section>

        <section>
          <div className="label">AI Provider</div>
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            {provider === '' && <option value="">— Chưa có provider khả dụng —</option>}
            {providers.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.usable}>{p.label} · {STATUS_TEXT[p.status] || p.status}</option>
            ))}
          </select>
          <ul className="providers small">
            {providers.map((p) => (
              <li key={p.id} className={`provider ${p.status}`} title={p.reason || ''}>
                <span className={`tag ${p.riskAccepted ? 'warn' : p.usable ? 'ok' : 'off'}`}>{p.riskAccepted ? 'Bật thủ công (có rủi ro)' : (STATUS_TEXT[p.status] || p.status)}</span> {p.label}
                {!p.usable && p.reason && <div className="muted">{p.reason}</div>}
                {p.riskAccepted && p.warning && <div className="warn small">⚠ {p.warning} Shell và thao tác ghi vẫn bị từ chối.</div>}
                {!p.usable && p.optIn && <button onClick={() => acceptRisk(p.id)}>Bật cho thử nghiệm cá nhân…</button>}
                {p.riskAccepted && <button onClick={() => revokeRisk(p.id)}>Tắt</button>}
              </li>
            ))}
          </ul>
          <div className="small"><button onClick={seoApiLogin}>Đăng nhập SEO-OPS web</button> <button onClick={seoApiLogout}>Đăng xuất web</button></div>
          {providerInfo && providerInfo.usable && (
            <div className="small muted">
              {providerInfo.riskAccepted && <><b className="warn">⚠ Giới hạn bảo mật đã biết: runtime có thể đọc file ngoài workspace.</b><br /></>}
              {providerInfo.version ? `Phiên bản: ${providerInfo.version}` : ''}
              {providerInfo.kind === 'acp' && <><br />Runtime: {providerInfo.running ? 'đang chạy' : 'chưa chạy'}</>}
              <br />Nguồn model/quota: {providerInfo.billing}
            </div>
          )}
        </section>

        <section className="grow">
          <div className="label row between">
            <span>Hội thoại</span>
            <button onClick={newConversation} disabled={!seo.connected || !siteId || !dataLanguage || !provider}>+ Mới</button>
          </div>
          <ul className="convs">
            {conversations.map((c) => (
              <li key={c.id} className={conv && conv.id === c.id ? 'active' : ''} onClick={() => openConversation(c.id)}>
                {c.title}
              </li>
            ))}
          </ul>
        </section>
      </aside>

      <main className="chat">
        <header className="chat-head">
          <div>{conv ? conv.title : 'Chọn hoặc tạo hội thoại'}</div>
          <div className="small muted">{site ? `${site.domain} · ${languageLabel} · ` : ''}{providerInfo ? providerInfo.label : ''}</div>
        </header>

        <div className="messages">
          {conv && conv.messages.map((m, i) => <Message key={i} m={m} />)}
          {live && <LiveTurn live={live} onApprove={resolveApproval} />}
          {notice && <div className="notice">{notice}</div>}
        </div>

        <footer className="composer">
          <textarea
            value={input}
            placeholder={conv ? 'Hỏi về website này…' : 'Tạo hội thoại để bắt đầu'}
            disabled={!conv}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          />
          {running
            ? <button className="danger" onClick={cancel}>Dừng</button>
            : <button className="primary" onClick={send} disabled={!conv || !input.trim()}>Gửi</button>}
        </footer>
      </main>

      {showSettings && settings && (
        <Settings
          settings={settings}
          onClose={() => setShowSettings(false)}
          onSaved={async (s) => { setSettings(s); setShowSettings(false); await connect(); await refreshProviders(); }}
        />
      )}
    </div>
  );
}

function Message({ m }) {
  return (
    <div className={`msg ${m.role}`}>
      <div className="bubble">{m.role === 'assistant' && (m.text || m.blocks) ? <RichText text={m.text} blocks={m.blocks} /> : (m.text || (m.role === 'assistant' ? '(không có nội dung)' : ''))}</div>
      {m.role === 'assistant' && (
        <div className="meta">
          {m.outcome && m.outcome !== 'completed' && <span className={`tag ${m.outcome}`}>{m.outcome}</span>}
          {m.error && <span className="tag failed">{ERROR_TEXT[m.error.kind] || m.error.message}</span>}
          {m.metrics && (
            <span>
              {m.metrics.ttftMs != null ? `TTFT ${(m.metrics.ttftMs / 1000).toFixed(1)}s · ` : ''}
              Tổng {(m.metrics.totalMs / 1000).toFixed(1)}s · {m.metrics.toolCalls} tool
              {m.metrics.blocked && m.metrics.blocked.length ? ` · chặn ${m.metrics.blocked.length}` : ''}
            </span>
          )}
          {m.metrics && m.metrics.readMode && <span className="tag warn" title={m.metrics.readMode.notice || ''}>Chế độ đọc · chưa áp dụng thay đổi</span>}
          {m.metrics && m.metrics.routing && <RoutingTag routing={m.metrics.routing} />}
          {m.metrics && !m.metrics.routing && m.metrics.typed && <TypedTag typed={m.metrics.typed} />}
        </div>
      )}
    </div>
  );
}

function LiveTurn({ live, onApprove }) {
  return (
    <div className="msg assistant live">
      {live.tools.length > 0 && (
        <div className="tools">
          {live.tools.map((t) => <span key={t.id} className={`tool ${t.status}`}>{t.title} · {t.status}</span>)}
        </div>
      )}
      {live.approvals.map((a) => (
        <div key={a.requestKey} className="approval">
          Agent muốn gọi <b>{a.tool || a.title}</b>
          <button className="primary" onClick={() => onApprove(a, true)}>Cho phép</button>
          <button onClick={() => onApprove(a, false)}>Từ chối</button>
        </div>
      ))}
      {live.serverStatus && (
        <div className="small muted">
          SEO-OPS: {live.serverStatus.runStatus || 'processing'}{live.serverStatus.model ? ` · ${live.serverStatus.model}` : ''}
        </div>
      )}
      <div className="bubble">{live.text || live.blocks ? <RichText text={live.text} blocks={live.blocks} /> : (live.thinking ? 'Đang phân tích…' : 'Đang xử lý…')}</div>
      {live.error && <div className="error small">{ERROR_TEXT[live.error.kind] || live.error.message}</div>}
    </div>
  );
}

function Settings({ settings, onClose, onSaved }) {
  const [form, setForm] = useState({ ...settings, key: '' });
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const set = (name, value) => {
    setForm({ ...form, [name]: value });
    if (fieldErrors[name]) setFieldErrors({ ...fieldErrors, [name]: undefined });
  };
  const save = async () => {
    setError(null);
    setFieldErrors({});
    const patch = { baseUrl: form.baseUrl, agyPath: form.agyPath, sandbox: form.sandbox, autoAllowSeoTools: form.autoAllowSeoTools };
    if (form.key.trim()) patch.key = form.key;
    try {
      onSaved(await unwrap(api.saveSettings(patch)));
    } catch (e) {
      // Entered values stay in the form; only the messages change.
      if (e.fields) { setFieldErrors(e.fields); if (e.fields.form) setError(e.fields.form); } else setError(e.message);
    }
  };
  const fieldError = (name) => fieldErrors[name] ? <span className="field-error" role="alert">{fieldErrors[name]}</span> : null;
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h3>Cài đặt</h3>
        <label>SEO-OPS URL<input value={form.baseUrl} aria-invalid={!!fieldErrors.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} />{fieldError('baseUrl')}</label>
        <label>
          Connection key (External Agent, chỉ đọc)
          <input type="password" autoComplete="off" value={form.key} aria-invalid={!!fieldErrors.key} placeholder={settings.keyConfigured ? 'Đã lưu — để trống nếu không đổi' : 'ext_agent_xxxxxxxx_… (chỉ dán chuỗi key)'} onChange={(e) => set('key', e.target.value)} />
          {fieldError('key')}
        </label>
        <label>Đường dẫn agy (để trống để tự tìm)<input value={form.agyPath} aria-invalid={!!fieldErrors.agyPath} onChange={(e) => set('agyPath', e.target.value)} />{fieldError('agyPath')}</label>
        <label className="check"><input type="checkbox" checked={form.sandbox} onChange={(e) => set('sandbox', e.target.checked)} /> Bật sandbox của runtime (--sandbox)</label>
        {fieldError('sandbox')}
        <label className="check"><input type="checkbox" checked={form.autoAllowSeoTools} onChange={(e) => set('autoAllowSeoTools', e.target.checked)} /> Tự cho phép tool SEO-OPS chỉ đọc (seo.*). Mọi thao tác khác luôn bị chặn.</label>
        {fieldError('autoAllowSeoTools')}
        {error && <div className="error small">{error}</div>}
        <div className="row end">
          <button onClick={onClose}>Đóng</button>
          <button className="primary" onClick={save}>Lưu</button>
        </div>
      </div>
    </div>
  );
}

const POLICY_TEXT = {
  answer_from_routing: 'SEO-OPS trả lời trực tiếp',
  provider_with_context: 'provider + context SEO-OPS',
  provider_without_context: 'provider tự tra cứu',
};

/** R-1: one compact line saying how SEO-OPS routed the turn (capability · implicit skill · policy). */
function RoutingTag({ routing }) {
  if (routing.status === 'unavailable' || routing.error) {
    return <span className="tag warn" title={routing.error || ''}>routing không khả dụng</span>;
  }
  const parts = [routing.capability || routing.outcome, routing.skill, POLICY_TEXT[routing.policy] || routing.policy].filter(Boolean);
  const extra = routing.seoDataToolCalls && routing.seoDataToolCalls.length ? ` · tra lại ${routing.seoDataToolCalls.length}` : '';
  const cut = routing.context && routing.context.truncated ? ' · context rút gọn' : '';
  const catalog = routing.catalogSkills && routing.catalogSkills.length ? `Skill catalog: ${routing.catalogSkills.join(', ')}` : 'Semantic Router của SEO-OPS';
  return (
    <>
      <span className="tag route" title={catalog}>route: {parts.join(' · ')}{extra}{cut}</span>
      {routing.typed && <TypedTag typed={routing.typed} />}
    </>
  );
}

/** Typed payload (agent.typed-data.v1) summary: dataset types with shown/total rows. */
function TypedTag({ typed }) {
  const sets = (typed.datasets || []).map((d) => `${d.type || 'data'} ${d.shown}/${d.total ?? d.shown}`);
  return <span className="tag route" title={`${typed.schema}${typed.skillIds && typed.skillIds.length ? ` · ${typed.skillIds.join(', ')}` : ''}`}>dữ liệu: {sets.join(' · ') || typed.capability}</span>;
}
