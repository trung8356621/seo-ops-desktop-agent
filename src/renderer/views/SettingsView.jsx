import React, { useEffect, useState } from 'react';
import { api, unwrap } from '../api';

const STATUS_TEXT = {
  available: 'Khả dụng', installed: 'Đã cài đặt', not_installed: 'Chưa cài đặt', auth_required: 'Chưa đăng nhập',
  incompatible: 'Không tương thích', security_blocked: 'Bị chặn (bảo mật)', policy_blocked: 'Bị chặn (chính sách)',
};

/** Settings: connection, provider and configuration. The key is never shown back to the renderer. */
export function SettingsView({ settings, session, providers, onSaved, onRefreshProviders, onReconnect, connecting }) {
  const [form, setForm] = useState(settings ? { ...settings, key: '', fostaApiKey: '' } : null);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [notice, setNotice] = useState(null);
  const [loggingIn, setLoggingIn] = useState(null);
  if (!form) return <div className="skeleton">Đang tải…</div>;
  const set = (name, value) => { setForm({ ...form, [name]: value }); if (fieldErrors[name]) setFieldErrors({ ...fieldErrors, [name]: undefined }); };
  const save = async () => {
    setError(null); setFieldErrors({});
    const patch = {
      baseUrl: form.baseUrl, agyPath: form.agyPath, codexPath: form.codexPath || '',
      opencodePath: form.opencodePath || '',
      sandbox: form.sandbox, autoAllowSeoTools: form.autoAllowSeoTools,
      foundationReasoningBatchSize: Number(form.foundationReasoningBatchSize) || 50,
      fostaBaseUrl: form.fostaBaseUrl, fostaModel: form.fostaModel,
    };
    if (form.key.trim()) patch.key = form.key;
    if (form.fostaApiKey.trim()) patch.fostaApiKey = form.fostaApiKey;
    try { const s = await unwrap(api.saveSettings(patch)); setForm({ ...s, key: '', fostaApiKey: '' }); await onSaved(s); } catch (e) {
      if (e.fields) { setFieldErrors(e.fields); if (e.fields.form) setError(e.fields.form); } else setError(e.message);
    }
  };
  const fe = (name) => (fieldErrors[name] ? <span className="field-error" role="alert">{fieldErrors[name]}</span> : null);
  const acceptRisk = async (id) => { setNotice(null); try { await unwrap(api.acceptProviderRisk(id)); } catch (e) { setNotice(e.message); } await onRefreshProviders(); };
  const revokeRisk = async (id) => { await unwrap(api.revokeProviderRisk(id)).catch(() => {}); await onRefreshProviders(); };
  const loginProvider = async (id) => {
    if (loggingIn) return;
    setLoggingIn(id);
    setNotice('Đang mở cửa sổ đăng nhập của Provider. Hoàn tất đăng nhập trong browser và giữ cửa sổ terminal mở đến khi nó tự đóng.');
    try {
      const r = await unwrap(api.loginProvider(id));
      setNotice(r.confirmed
        ? `Đăng nhập ${r.name || r.methodId} đã được xác nhận bằng ACP session/new (${r.models} model).`
        : 'Chưa xác nhận đăng nhập.');
    } catch (e) { setNotice(e.message); } finally { setLoggingIn(null); }
    await onRefreshProviders();
  };

  return (
    <div className="settings">
      <section className="card">
        <h3>Kết nối SEO-OPS</h3>
        <label className="field">SEO-OPS URL<input value={form.baseUrl} aria-invalid={!!fieldErrors.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} />{fe('baseUrl')}</label>
        <label className="field">Connection Key (Desktop Manager, chỉ đọc)
          <input type="password" autoComplete="off" value={form.key} aria-invalid={!!fieldErrors.key} placeholder={settings.keyConfigured ? 'Đã lưu — để trống nếu không đổi' : 'ext_agent_xxxxxxxx_…'} onChange={(e) => set('key', e.target.value)} />{fe('key')}
        </label>
        <p className="muted small">Key được mã hóa bằng OS keystore và không bao giờ trả về giao diện. Backend kiểm tra quyền Manager và phạm vi website (Exclude Sites) ở mọi request.</p>
        {error && <div className="banner danger small">{error}</div>}
        <div className="row"><button className="primary" onClick={save}>Lưu & kết nối</button><button onClick={onReconnect} disabled={!settings.keyConfigured || connecting}>Kết nối lại</button></div>
        {session.connected && (
          <dl className="kv">
            <dt>Connection</dt><dd>#{session.connection.id} {session.connection.name}</dd>
            <dt>Phạm vi</dt><dd>{session.connection.siteMode === 'exclude' ? `Mọi website được phép, trừ ${session.connection.excludedSiteIds.join(', ') || '—'}` : session.connection.siteId ? `Chỉ website #${session.connection.siteId} (include)` : 'Mọi website của tài khoản'} · hiệu lực: {session.resources.length} website</dd>
            <dt>Quyền</dt><dd>{session.principal && session.principal.verifiedBy === 'backend' ? `${session.principal.name} · ${session.principal.role}/${session.principal.seoRole} · Manager (backend xác thực)` : 'Chưa xác thực bởi backend (thiếu Native Manager API)'}</dd>
            <dt>Scopes</dt><dd>{(session.connection.scopes || []).join(', ')} · {session.connection.readOnly ? 'chỉ đọc' : 'có quyền ghi'}</dd>
          </dl>
        )}
      </section>
      <StorageCard session={session} />
      <BackupCard enabled={!!(session && session.connected && session.principal && session.principal.verifiedBy === 'backend')} />
      <section className="card">
        <h3>AI Provider</h3>
        <ul className="providers">
          {providers.map((p) => (
            <li key={p.id}>
              <span className={`pill ${p.riskAccepted ? 'pill-partial' : p.usable ? 'pill-ok' : 'pill-error'}`}>{p.riskAccepted ? 'Bật thủ công (có rủi ro)' : (STATUS_TEXT[p.status] || p.status)}</span> <b>{p.label}</b>
              <div className="muted small">{p.billing}{p.version ? ` · ${p.version}` : ''}</div>
              {!p.usable && p.reason && <div className="muted small">{p.reason}</div>}
              {p.riskAccepted && p.warning && <div className="banner warn small">⚠ {p.warning} Shell và thao tác ghi vẫn bị từ chối.</div>}
              {!p.usable && p.optIn && <button onClick={() => acceptRisk(p.id)}>Bật cho thử nghiệm cá nhân…</button>}
              {p.riskAccepted && <button onClick={() => revokeRisk(p.id)}>Tắt</button>}
              {p.kind === 'acp' && p.usable && (
                <div className="row">
                  <button onClick={() => loginProvider(p.id)} data-act="provider-login" disabled={!!loggingIn} aria-busy={loggingIn === p.id}>
                    {loggingIn === p.id ? 'Đang chờ đăng nhập…' : p.authOptional ? 'Đăng nhập Provider (tuỳ chọn)…' : 'Đăng nhập Provider…'}
                  </button>
                </div>
              )}
              {p.authOptional && p.usable && (
                <div className="muted small">Model miễn phí OpenCode dùng được không cần đăng nhập. Chỉ đăng nhập nếu Provider yêu cầu cho model khác.</div>
              )}
              {p.freeDataWarning && p.usable && <div className="banner warn small">⚠ {p.freeDataWarning}</div>}
              {p.thirdPartyWarning && <div className="banner warn small">⚠ {p.thirdPartyWarning}</div>}
              {p.id === 'fosta' && <FostaSettings form={form} set={set} configured={settings.fostaKeyConfigured} setNotice={setNotice} />}
              {p.kind === 'acp' && <ProviderModelPrefs provider={p} onSaved={onRefreshProviders} setNotice={setNotice} />}
            </li>
          ))}
        </ul>
        {notice && <div className="banner warn small">{notice}</div>}
        <label className="field">Đường dẫn agy (để trống để tự tìm)<input value={form.agyPath || ''} onChange={(e) => set('agyPath', e.target.value)} />{fe('agyPath')}</label>
        <label className="field">Đường dẫn codex (để trống = adapter kèm Codex bundled)<input value={form.codexPath || ''} onChange={(e) => set('codexPath', e.target.value)} />{fe('codexPath')}</label>
        <label className="field">Đường dẫn opencode.exe (để trống để tự tìm)<input value={form.opencodePath || ''} onChange={(e) => set('opencodePath', e.target.value)} />{fe('opencodePath')}</label>
        <label className="check"><input type="checkbox" checked={form.sandbox} onChange={(e) => set('sandbox', e.target.checked)} /> Bật sandbox của runtime (--sandbox)</label>
        <label className="check"><input type="checkbox" checked={form.autoAllowSeoTools} onChange={(e) => set('autoAllowSeoTools', e.target.checked)} /> Tự cho phép tool SEO-OPS chỉ đọc. Mọi thao tác khác luôn bị chặn.</label>
        <label className="field">Keyword Foundation · Reasoning Batch Size
          <select
            value={form.foundationReasoningBatchSize || 50}
            onChange={(e) => set('foundationReasoningBatchSize', Number(e.target.value))}
            data-settings="foundation-batch"
          >
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={200}>200</option>
          </select>
        </label>
        {fe('foundationReasoningBatchSize')}
        <p className="muted small">Batch Size pin khi bắt đầu / restart Keyword Audit; resume giữ batch của run. Không API key / không paid fallback. OpenCode mặc định Free-only.</p>
      </section>
      {session.connected && session.gaps && session.gaps.length > 0 && (
        <section className="card">
          <h3>Capability gaps</h3>
          <ul>{session.gaps.map((g) => <li key={g.id}><b>{g.area}</b> — {g.reason}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

function FostaSettings({ form, set, configured, setNotice }) {
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true); setNotice(null);
    try { const r = await unwrap(api.testProviderConnection('fosta')); setNotice(`Fosta kết nối được · ${r.models} model${r.modelAvailable ? ' · model đã chọn có trong catalog' : ' · model đã chọn chưa có trong catalog'}.`); }
    catch (e) { setNotice(e.message); } finally { setBusy(false); }
  };
  return <div className="provider-models" data-provider-settings="fosta">
    <label className="field">API Key<input type="password" autoComplete="off" value={form.fostaApiKey || ''} placeholder={configured ? 'Đã lưu bằng OS keystore — để trống nếu không đổi' : 'Owner nhập API Key'} onChange={(e) => set('fostaApiKey', e.target.value)} /></label>
    <label className="field">Base URL<input value={form.fostaBaseUrl || ''} onChange={(e) => set('fostaBaseUrl', e.target.value)} /></label>
    <label className="field">Model ID<input value={form.fostaModel || ''} onChange={(e) => set('fostaModel', e.target.value)} /></label>
    <div className="muted small">Contract: OpenAI Responses API (/responses); không quảng bá ACP/tool execution. Test chỉ gọi /models, không gửi prompt.</div>
    <button onClick={test} disabled={busy || !configured} data-act="fosta-test">{busy ? 'Đang kiểm tra…' : 'Test Connection'}</button>
  </div>;
}

/** Model / Thinking selectors — options come from the Provider after a session has been opened; never hardcoded. */
function ProviderModelPrefs({ provider, onSaved, setNotice }) {
  const prefs = provider.prefs || { model: null, thoughtLevel: null, freeOnly: false };
  const models = provider.models;
  const thoughts = provider.thoughtLevels;
  const effective = provider.effectiveModel || provider.activeModel || null;
  const lastTurn = provider.lastTurnModel || null;
  const label = (pin) => (pin ? [pin.modelName || pin.model, pin.thoughtLevelName || pin.thoughtLevel].filter(Boolean).join(' · ') : '');
  const nameOf = (list, value) => {
    const hit = list && (list.values || []).find((v) => v.value === value);
    return hit ? (hit.name || hit.value) : value;
  };
  const savedLabel = [prefs.model ? nameOf(models, prefs.model) : 'Mặc định Provider', prefs.thoughtLevel ? nameOf(thoughts, prefs.thoughtLevel) : 'Mặc định Provider'].join(' · ');
  const mismatch = effective && ((prefs.model && effective.model !== prefs.model) || (prefs.thoughtLevel && effective.thoughtLevel !== prefs.thoughtLevel));
  const [model, setModel] = useState(prefs.model || '');
  const [thought, setThought] = useState(prefs.thoughtLevel || '');
  const [billingMode, setBillingMode] = useState(prefs.billingMode || 'free');
  const [busy, setBusy] = useState(false);
  const holds = provider.quota || [];
  const providerHold = holds.find((h) => h.scope === 'provider') || null;
  const holdOf = (value) => providerHold || holds.find((h) => h.model === value) || null;
  const until = (h) => `${new Date(h.reset_at).toLocaleString()}${h.reset_estimated ? ' (ước tính — Provider không báo giờ reset)' : ''}`;
  const clearHold = async (h) => {
    setBusy(true); setNotice(null);
    try {
      await unwrap(api.clearProviderQuota(provider.id, h ? (h.model || null) : null));
      await onSaved();
      setNotice('Đã làm mới trạng thái quota (không gọi Provider). Nếu vẫn hết quota, lượt tiếp theo sẽ ghi nhận lại.');
    } catch (e) { setNotice(e.message); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    setModel(prefs.model || '');
    setThought(prefs.thoughtLevel || '');
    setBillingMode(prefs.billingMode || 'free');
  }, [provider.id, prefs.model, prefs.thoughtLevel, prefs.freeOnly, prefs.billingMode]);

  const discover = async () => {
    setBusy(true); setNotice(null);
    try {
      const r = await unwrap(api.discoverProviderModels(provider.id));
      await onSaved();
      setNotice(`Đã discover ${r.models} model từ ACP session riêng; không gọi inference.`);
    } catch (e) { setNotice(e.message); }
    finally { setBusy(false); }
  };

  const save = async () => {
    setBusy(true); setNotice(null);
    try {
      const r = await unwrap(api.setProviderModelPrefs(provider.id, {
        model: model || null,
        thoughtLevel: thought || null,
        ...(provider.id === 'opencode' ? { freeOnly: billingMode === 'free', billingMode } : {}),
      }));
      await onSaved();
      setNotice(r && r.effectiveError
        ? `Đã lưu, nhưng Provider không xác nhận lựa chọn: ${r.effectiveError}`
        : r && r.effective
          ? `Đã lưu. Provider xác nhận: ${label(r.effective)}. Áp dụng từ lượt / run mới (không đổi run đang chạy).`
          : `Đã lưu model/thinking cho ${provider.label}. Bấm Refresh Models để Provider xác nhận; áp dụng từ lượt / run mới.`);
    } catch (e) { setNotice(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="provider-models" data-provider-models={provider.id}>
      {(models || thoughts) && (
        <div className="muted small" data-model-saved={provider.id}>Đã lưu (áp dụng lượt mới): {savedLabel}</div>
      )}
      {effective && (effective.model || effective.thoughtLevel) && (
        <div className={mismatch ? 'banner warn small' : 'muted small'} data-model-effective={provider.id}>
          Đang dùng (Provider xác nhận cho session mới): {label(effective)}{mismatch ? ' — khác lựa chọn đã lưu, bấm Refresh Models.' : ''}
        </div>
      )}
      {provider.effectiveError && <div className="banner warn small" data-model-effective-error={provider.id}>Provider không xác nhận lựa chọn: {provider.effectiveError}</div>}
      {lastTurn && (lastTurn.model || lastTurn.thoughtLevel) && (
        <div className="muted small" data-model-last-turn={provider.id}>Lượt gần nhất thực tế: {label(lastTurn)}{lastTurn.pinned ? ' (pin của run)' : ''}</div>
      )}
      {holds.length > 0 && (
        <div className="banner warn small stack" data-provider-quota={provider.id}>
          {holds.map((h) => (
            <div key={`${h.scope}:${h.model || '*'}`} className="row between">
              <span>Hết quota: {h.scope === 'provider' ? 'toàn bộ Provider' : (h.modelName || h.model)} — mở lại lúc {until(h)}.{h.notice ? ` Provider: ${h.notice}` : ''}</span>
              <button onClick={() => clearHold(h)} disabled={busy} data-act="quota-clear">Làm mới</button>
            </div>
          ))}
          <span className="muted">Làm mới khi đã nâng cấp gói hoặc đổi tài khoản. Desktop không tự gọi Provider để kiểm tra và không tự đổi Provider/Model.</span>
        </div>
      )}
      {!models && !thoughts && (
        <div className="muted small">Chưa discover catalog ACP. Bấm Refresh Models; thao tác chỉ tạo session/new, không gửi prompt.</div>
      )}
      <div className="row"><button onClick={discover} disabled={busy || !provider.usable} data-act="discover-models">Refresh Models / Discover Models</button></div>
      {provider.id === 'opencode' && (
        <label className="field">OpenCode billing mode
          <select value={billingMode} onChange={(e) => setBillingMode(e.target.value)} data-billing-mode={provider.id}>
            <option value="free">Free-only (mặc định)</option>
            <option value="go">Go Subscription (Owner chủ động bật)</option>
            <option value="payg">Pay-as-you-go (Owner chủ động bật)</option>
          </select>
          <span className="muted small">Không tự fallback giữa Free, Go và Pay-as-you-go.</span>
        </label>
      )}
      {models && (
        <label className="field">Model
          <select value={model} onChange={(e) => setModel(e.target.value)} data-model-select={provider.id}>
            <option value="">— Mặc định của Provider —</option>
            {(models.values || []).map((v) => (
              <option key={v.value} value={v.value} disabled={!!holdOf(v.value) && v.value !== model}>
                {v.name || v.value}{v.tier === 'free' ? ' · Free' : v.tier === 'go' ? ' · Go' : v.tier === 'payg' ? ' · Pay-as-you-go' : ''}{holdOf(v.value) ? ` · hết quota đến ${until(holdOf(v.value))}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {thoughts && (
        <label className="field">Thinking / Reasoning
          <select value={thought} onChange={(e) => setThought(e.target.value)} data-thought-select={provider.id}>
            <option value="">— Mặc định của Provider —</option>
            {(thoughts.values || []).map((v) => <option key={v.value} value={v.value}>{v.name || v.value}</option>)}
          </select>
        </label>
      )}
      {(models || thoughts || provider.id === 'opencode') && (
        <div className="row"><button onClick={save} disabled={busy || !provider.usable} data-act="save-model-prefs">Lưu cho provider này</button></div>
      )}
    </div>
  );
}

function BackupCard({ enabled }) {
  const [msg, setMsg] = useState(null);
  const save = async () => {
    setMsg(null);
    try {
      const r = await unwrap(api.backup.save());
      setMsg(r.saved ? `Đã lưu ${r.files} tệp (${Math.round(r.bytes / 1024)} KB) vào ${r.path}` : 'Đã hủy.');
    } catch (e) { setMsg(e.message); }
  };
  return (
    <section className="card" data-settings="backup">
      <h3>Sao lưu (local-first)</h3>
      <div className="muted small">Dữ liệu Native Manager nằm trên máy này. Bản sao lưu ZIP gồm Template, Plan, Skill và lịch sử; không bao gồm connection key, API key hay thông tin đăng nhập provider.</div>
      {msg && <div className="banner small" data-backup="msg">{msg}</div>}
      <div className="row"><button onClick={save} disabled={!enabled} data-act="backup">Tạo bản sao lưu ZIP…</button>{!enabled && <span className="muted small">Chỉ Manager đã xác thực.</span>}</div>
    </section>
  );
}

/** V0.5 WP1: where local state lives. Business data stays on the SEO-OPS server; the key stays in the OS keystore. */
function StorageCard({ session }) {
  const [st, setSt] = useState(null);
  useEffect(() => { if (api.storageStatus) unwrap(api.storageStatus()).then(setSt).catch(() => setSt(null)); }, [session && session.connected]);
  if (!st) return null;
  const adopted = st.lastAdoption && st.lastAdoption.adopted ? st.lastAdoption.adopted.length : 0;
  return (
    <section className="card" data-card="storage">
      <h3>Lưu trữ cục bộ</h3>
      <dl className="kv">
        <dt>Cơ sở dữ liệu</dt><dd>{st.engine === 'sqlite' ? `SQLite (schema v${st.schemaVersion})` : `JSON (SQLite không khả dụng: ${st.error || '—'})`}</dd>
        <dt>Dữ liệu</dt><dd>{st.engine === 'sqlite' ? `${st.conversations} hội thoại · ${st.records} bản ghi (Plan, Skill, Template, checkpoint)` : '—'}</dd>
        <dt>Connection key</dt><dd>{st.keyStorage === 'os-keystore' ? 'Đã lưu, mã hóa bằng OS keystore (không lưu trong database)' : 'Chưa lưu'}</dd>
        {adopted > 0 && <><dt>Hợp nhất hồ sơ</dt><dd>Đã gộp dữ liệu của {adopted} connection cũ cùng tài khoản ({st.lastAdoption.moved} mục).</dd></>}
      </dl>
      <p className="muted small">Dữ liệu nghiệp vụ, duyệt và đồng bộ WordPress vẫn do server SEO-OPS quản lý.</p>
    </section>
  );
}
