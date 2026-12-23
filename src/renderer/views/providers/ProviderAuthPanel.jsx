import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../../api';
import './provider-auth.css';
import { modelText } from '../../providerChoice.mjs';

/**
 * Settings → AI Providers. Sign-in runs the provider's official flow in a hidden process (Native Agent Core);
 * the user only clicks here and finishes on the provider's own web page. No terminal, no typed commands.
 */

const INSTALL = { not_installed: 'Chưa cài đặt', installed: 'Đã cài đặt', incompatible: 'Phiên bản không hỗ trợ', update_available: 'Có bản cập nhật', unknown: 'Không rõ phiên bản' };
const AUTH = { unknown: 'Chưa kiểm tra', unauthenticated: 'Chưa đăng nhập', authenticating: 'Đang đăng nhập…', authenticated: 'Đã đăng nhập', expired: 'Phiên đăng nhập hết hạn', error: 'Không xác minh được' };
const AVAIL = { available: 'Sẵn sàng', rate_limited: 'Đang bị giới hạn tần suất', quota_exhausted: 'Đã hết hạn mức', offline: 'Mất kết nối', unavailable: 'Chưa dùng được', unknown: 'Chưa kiểm tra hạn mức' };
const SEC = { verified: 'Đã kiểm chứng bảo mật', restricted: 'Chỉ chế độ bảo mật hạn chế', unverified: 'Chưa kiểm chứng bảo mật', blocked: 'Bị chặn (bảo mật/chính sách)' };
const COMPAT = { tested: 'đã kiểm thử', untested: 'chưa kiểm thử', incompatible: 'không hỗ trợ', unknown: 'không rõ' };
const SCOPE = {
  global: 'Phiên đăng nhập dùng chung với mọi ứng dụng dùng CLI này trên máy.',
  application: 'Phiên đăng nhập riêng của SEO-OPS Desktop.',
};
const METHOD_HINT = {
  browser: 'Mở trang đăng nhập chính thức trong trình duyệt. Mật khẩu và xác thực 2 lớp chỉ nhập trên trang đó.',
  device_code: 'Hiển thị một mã ngắn; mở trang xác minh của nhà cung cấp và nhập mã để cho phép.',
  existing_session: 'Dùng phiên đăng nhập đang có trên máy, không cần đăng nhập lại.',
};
const METHOD_LABEL = { google: 'Tiếp tục với Google', 'chatgpt-browser': 'Tiếp tục bằng trình duyệt (ChatGPT)', 'chatgpt-device': 'Đăng nhập bằng mã thiết bị', device: 'Đăng nhập bằng mã thiết bị', browser: 'Tiếp tục bằng trình duyệt', 'existing-session': 'Sử dụng phiên đăng nhập hiện có' };
const ERR = {
  not_installed: 'CLI chưa được cài đặt.',
  auth_expired: 'Phiên đăng nhập đã hết hạn.',
  quota_exhausted: 'Đã hết hạn mức sử dụng.',
  provider_unavailable: 'Không thể kết nối đến nhà cung cấp.',
  offline: 'Không thể kết nối đến nhà cung cấp.',
  incompatible_version: 'Phiên bản chưa được hỗ trợ.',
  unsupported: 'Phương thức đăng nhập chưa được hỗ trợ.',
  cancelled: 'Đăng nhập đã bị hủy.',
  auth_required: 'Không xác minh được trạng thái đăng nhập.',
  timeout: 'Hết thời gian chờ: chưa hoàn tất đăng nhập trên trang của nhà cung cấp.',
  unexpected_prompt: 'CLI của nhà cung cấp hiển thị một bước đăng nhập lạ (có thể vừa cập nhật). Ứng dụng đã dừng an toàn, không tự chọn thay bạn.',
  unsafe_url: 'Địa chỉ đăng nhập không thuộc trang chính thức của nhà cung cấp nên đã bị chặn.',
  login_in_progress: 'Đang có một phiên đăng nhập khác cho nhà cung cấp này.',
  confirmation_required: 'Cần xác nhận trước khi đăng xuất trên toàn máy.',
  policy_blocked: 'Nhà cung cấp này chưa được bật trong phiên bản hiện tại.',
  security_blocked: 'Nhà cung cấp bị chặn vì chưa đạt điều kiện bảo mật.',
  busy: 'Nhà cung cấp đang bận (đang đăng nhập hoặc đang chạy).',
  provider_error: 'Nhà cung cấp báo lỗi.',
};
const errText = (e) => (e && (ERR[e.code || e.kind] || e.message)) || 'Lỗi không xác định.';
const pillCls = (ok, warn) => (ok ? 'pill pill-ok' : warn ? 'pill pill-partial' : 'pill pill-error');

export function ProviderAuthPanel({ legacyProviders = [], inUse = '', onDefaultChanged, onChanged }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState(null);
  const [modal, setModal] = useState(null); // { provider, step: 'methods'|'waiting'|'done'|'error', ... }
  const [logoutFor, setLogoutFor] = useState(null);
  const [modelFor, setModelFor] = useState(null);
  const [busy, setBusy] = useState({});
  const modalRef = useRef(null);
  modalRef.current = modal;

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try { setData(await unwrap(api.providerAuth.states(refresh))); } catch (e) { setNotice({ tone: 'danger', text: errText(e) }); } finally { setLoading(false); }
  }, []);

  const reloadOne = useCallback(async (id, includeUsage = false) => {
    const next = await unwrap(api.providerAuth.state(id, includeUsage));
    setData((d) => (d ? { ...d, providers: d.providers.map((p) => (p.providerId === id ? next : p)) } : d));
    return next;
  }, []);

  useEffect(() => { load(false); }, [load]);

  useEffect(() => api.onEvent((ev) => {
    if (ev.type !== 'provider.auth' || !ev.event) return;
    const e = ev.event;
    const m = modalRef.current;
    if (m && m.provider.providerId === e.providerId && (!m.loginId || m.loginId === e.loginId)) {
      if (e.type === 'auth.browser_required') setModal({ ...m, loginId: e.loginId, step: 'waiting', kind: 'browser', display: e.display || null, opened: e.opened });
      if (e.type === 'auth.device_code_required') setModal({ ...m, loginId: e.loginId, step: 'waiting', kind: 'device_code', userCode: e.userCode, display: e.display });
      if (e.type === 'auth.waiting') setModal((x) => (x ? { ...x, loginId: e.loginId, step: 'waiting' } : x));
      if (e.type === 'auth.authenticated') setModal((x) => (x ? { ...x, step: 'done', account: e.account, userCode: null } : x));
      if (e.type === 'auth.failed') setModal((x) => (x ? { ...x, step: 'error', error: e.error, userCode: null } : x));
      if (e.type === 'auth.cancelled') setModal((x) => (x ? { ...x, step: 'error', error: { code: 'cancelled' }, userCode: null } : x));
    }
    if (e.type === 'auth.models_refreshed') setNotice({ tone: 'info', text: `Đã làm mới danh sách model (${e.count} model) — không gửi prompt.` });
    if (['auth.authenticated', 'auth.failed', 'auth.cancelled', 'auth.models_refreshed'].includes(e.type)) {
      reloadOne(e.providerId).catch(() => {});
      if (onChanged) onChanged();
    }
  }), [reloadOne, onChanged]);

  const legacy = useMemo(() => new Map(legacyProviders.map((p) => [p.id, p])), [legacyProviders]);

  const run = async (id, key, fn, ok) => {
    setBusy((b) => ({ ...b, [`${id}:${key}`]: true })); setNotice(null);
    try { const r = await fn(); if (ok) setNotice({ tone: 'info', text: typeof ok === 'function' ? ok(r) : ok }); return r; } catch (e) { setNotice({ tone: 'danger', text: errText(e), detail: e.message }); return null; } finally { setBusy((b) => ({ ...b, [`${id}:${key}`]: false })); }
  };

  const openLogin = async (p) => {
    setNotice(null);
    try {
      const methods = (await unwrap(api.providerAuth.methods(p.providerId))).filter((m) => m.kind !== 'existing_session' || p.authentication.status === 'authenticated');
      if (!methods.length) { setNotice({ tone: 'warn', text: ERR.unsupported }); return; }
      const real = methods.filter((m) => m.kind !== 'existing_session');
      if (real.length === 1 && methods.length === 1) { setModal({ provider: p, step: 'starting', methods }); start(p, real[0]); return; }
      setModal({ provider: p, step: 'methods', methods });
    } catch (e) { setNotice({ tone: 'danger', text: errText(e) }); }
  };

  const start = async (p, method) => {
    if (method.kind === 'existing_session') {
      const s = await reloadOne(p.providerId).catch(() => null);
      setModal({ provider: p, step: s && s.authentication.status === 'authenticated' ? 'done' : 'error', account: s && s.authentication.account, error: { code: 'auth_required' } });
      return;
    }
    setModal({ provider: p, step: 'starting', method, startedAt: Date.now() });
    try {
      const r = await unwrap(api.providerAuth.begin(p.providerId, method.id));
      setModal((x) => (x && x.step === 'starting' ? { ...x, loginId: r.loginId, step: 'waiting', kind: method.kind } : x && !x.loginId ? { ...x, loginId: r.loginId } : x));
    } catch (e) { setModal({ provider: p, step: 'error', method, error: { code: e.kind, message: e.message } }); }
  };

  const cancel = async () => {
    const m = modalRef.current;
    if (m && m.loginId) await unwrap(api.providerAuth.cancel(m.loginId)).catch(() => {});
    else if (m) await unwrap(api.providerAuth.cancel(m.provider.providerId)).catch(() => {});
  };

  const closeModal = async () => {
    const m = modalRef.current;
    if (m && (m.step === 'waiting' || m.step === 'starting')) await cancel();
    setModal(null);
  };

  if (!data) return <section className="card pa-card"><h3>AI Providers</h3><div className="skeleton">{loading ? 'Đang kiểm tra nhà cung cấp…' : 'Đang tải…'}</div>{notice && <div className={`banner ${notice.tone}`}>{notice.text}</div>}</section>;

  return (
    <section className="card pa-card" data-settings="ai-providers">
      <div className="pa-head">
        <div>
          <h3>AI Providers</h3>
          <div className="muted small">Đăng nhập qua giao diện — không cần mở CMD/PowerShell hay gõ lệnh. Ứng dụng không bao giờ hỏi mật khẩu của bạn.</div>
        </div>
        <button onClick={() => load(true)} disabled={loading} data-act="providers-refresh-all">{loading ? 'Đang kiểm tra…' : 'Kiểm tra lại tất cả'}</button>
      </div>
      {data.simulation && <div className="banner warn small">Chế độ mô phỏng đang bật (DESKTOP_AGENT_AUTH_SIMULATION=1): các nhà cung cấp "Mô phỏng" không phải tài khoản thật.</div>}
      {notice && (
        <div className={`banner ${notice.tone} small`} data-pa="notice">{notice.text}{notice.detail && notice.detail !== notice.text && <details className="pa-diag"><summary>Chi tiết kỹ thuật</summary><pre>{notice.detail}</pre></details>}</div>
      )}
      <div className="pa-list">
        {data.providers.map((p) => p.error ? (
          <div key={p.providerId} className="pa-row" data-provider-card={p.providerId}><b>{p.providerId}</b><span className="pill pill-error">{errText(p.error)}</span></div>
        ) : (
          <ProviderCard key={p.providerId} p={p} legacy={legacy.get(p.providerId)} inUse={inUse === p.providerId} busy={busy}
            onLogin={() => openLogin(p)}
            onLogout={() => setLogoutFor(p)}
            onPickModel={() => setModelFor(p)}
            onCheck={() => run(p.providerId, 'check', () => reloadOne(p.providerId, true), (s) => `${s.displayName}: ${INSTALL[s.installation.status]} · ${AUTH[s.authentication.status]} · ${AVAIL[s.availability.status]}`)}
            onModels={() => run(p.providerId, 'models', () => unwrap(api.providerAuth.models(p.providerId)), (r) => (r.models ? `Đã lấy ${r.models.length} model từ CLI của nhà cung cấp${r.sessionCatalog ? `; catalog phiên ACP: ${r.sessionCatalog.models} model` : ''}. Không gửi prompt.` : r.sessionCatalog ? `Catalog phiên ACP: ${r.sessionCatalog.models} model. Không gửi prompt.` : 'Nhà cung cấp không cung cấp danh sách model qua CLI.')).then(() => onChanged && onChanged())}
            onDefault={() => run(p.providerId, 'default', () => unwrap(api.providerAuth.setDefault(p.providerId)), inUse && inUse !== p.providerId ? `${p.displayName} là mặc định: app tự chọn khi mở. Hiện vẫn đang sử dụng ${(legacy.get(inUse) || {}).label || inUse}; muốn đổi ngay, chọn ở thanh trên cùng.` : `${p.displayName} là mặc định: app tự chọn khi mở.`).then(() => { load(false); if (onDefaultChanged) onDefaultChanged(); })}
            onGuide={() => run(p.providerId, 'guide', () => unwrap(api.providerAuth.openGuide(p.providerId)))}
          />
        ))}
      </div>
      {modal && <LoginModal modal={modal} onPick={(m) => start(modal.provider, m)} onCancel={cancel} onClose={closeModal} onRetry={() => openLogin(modal.provider)} onChooseModel={() => { const p = modal.provider; setModal(null); setModelFor(p); }} />}
      {modelFor && <ModelDialog p={modelFor} onClose={() => setModelFor(null)} onSaved={(text) => { const id = modelFor.providerId; setModelFor(null); setNotice({ tone: 'info', text }); reloadOne(id).catch(() => {}); if (onChanged) onChanged(); }} />}
      {logoutFor && <LogoutDialog p={logoutFor} onClose={() => setLogoutFor(null)} onDone={(text) => { setLogoutFor(null); setNotice({ tone: 'info', text }); reloadOne(logoutFor.providerId).catch(() => {}); if (onChanged) onChanged(); }} />}
    </section>
  );
}

function initials(name) {
  return String(name || '?').replace(/^Mô phỏng:\s*/, 'M ').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
}

function ProviderCard({ p, legacy, inUse, busy, onLogin, onLogout, onPickModel, onCheck, onModels, onDefault, onGuide }) {
  const inst = p.installation || {};
  const auth = p.authentication || {};
  const av = p.availability || {};
  const sec = p.security || {};
  const installed = inst.status === 'installed' || inst.status === 'unknown';
  const blocked = sec.reason === 'policy_blocked';
  const authed = auth.status === 'authenticated';
  const caps = p.capabilities || {};
  const canLogin = installed && !blocked && (caps.browserLogin !== 'unsupported' || caps.deviceCode !== 'unsupported');
  const model = legacy ? modelText(legacy) : p.defaultModel || null;
  const usage = p.usage && p.usage.supported && p.usage.groups && p.usage.groups.length ? p.usage : null;
  const b = (k) => !!busy[`${p.providerId}:${k}`];
  return (
    <div className="pa-row" data-provider-card={p.providerId}>
      <div className={`pa-logo pa-logo-${p.providerId.replace(/[^a-z0-9-]/g, '')}`} aria-hidden="true">{initials(p.displayName)}</div>
      <div className="pa-main">
        <div className="pa-title">
          <b>{p.displayName}</b>
          {p.isDefault && <span className="pill pill-plan-approved" title="App tự chọn provider này khi mở" data-pa-default>Mặc định khi mở app</span>}
          {inUse && <span className="pill pill-ok" title="Các lượt Agent mới dùng provider này" data-pa-in-use>Đang sử dụng</span>}
          {p.simulated && <span className="pill">Mô phỏng</span>}
        </div>
        <div className="pa-pills">
          <span className={pillCls(inst.status === 'installed', inst.status === 'unknown')} data-pa-install={inst.status}>{INSTALL[inst.status] || inst.status}{inst.version ? ` · ${inst.version}` : ''}{inst.version ? ` (${COMPAT[inst.compatibility] || inst.compatibility})` : ''}</span>
          {!blocked && <span className={pillCls(authed, auth.status === 'unknown' || auth.status === 'authenticating' || (auth.required === false && auth.status === 'unauthenticated'))} data-pa-auth={auth.status}>{AUTH[auth.status] || auth.status}{auth.required === false && auth.status === 'unauthenticated' ? ' (không bắt buộc)' : ''}</span>}
          <span className={pillCls(av.status === 'available', av.status === 'unknown')} data-pa-avail={av.status}>{AVAIL[av.status] || av.status}</span>
          <span className={pillCls(sec.status === 'verified', sec.status === 'restricted' || sec.status === 'unverified')} data-pa-sec={sec.status}>{SEC[sec.status] || sec.status}</span>
        </div>
        <dl className="pa-kv">
          {authed && auth.account && <><dt>Tài khoản</dt><dd data-pa-account>{auth.account.display}{auth.method ? ` · ${auth.method}` : ''}</dd></>}
          {auth.required === false && auth.status !== 'authenticated' && installed && <><dt>Không đăng nhập</dt><dd>Dùng được model miễn phí (hạn mức ẩn danh dùng chung).</dd></>}
          {model && <><dt>Model đã chọn</dt><dd>{model}</dd></>}
          {usage && <><dt>Hạn mức</dt><dd>{usage.groups.map((g) => <span key={g.name} className="pa-usage">{g.name}: {g.windows.map((w) => `${w.window} ${w.remainingFraction == null ? '?' : Math.round(w.remainingFraction * 100)}%`).join(' · ')}{g.resetAt ? ` (mở lại ${new Date(g.resetAt).toLocaleString()})` : ''}</span>)}</dd></>}
          {p.usage && p.usage.supported === false && <><dt>Hạn mức</dt><dd className="muted">Nhà cung cấp không công bố hạn mức qua CLI.</dd></>}
          {auth.scope && SCOPE[auth.scope] && installed && !blocked && <><dt>Phạm vi</dt><dd className="muted">{SCOPE[auth.scope]}</dd></>}
          {p.executionModes && p.executionModes.restricted && p.executionModes.restricted.auth === 'anonymous' && <><dt>Chế độ bảo mật</dt><dd className="muted">Phiên hạn chế chạy ẩn danh (không dùng tài khoản cá nhân) nên chỉ có model miễn phí.</dd></>}
          {inst.status === 'installed' && inst.compatibility === 'untested' && <><dt>Phiên bản</dt><dd className="muted">Chưa nằm trong danh sách đã kiểm thử ({(inst.testedVersions || []).join(', ') || '—'}): đăng nhập vẫn dùng được; chế độ bảo mật sẽ tự kiểm tra lại trước khi chạy.</dd></>}
          {blocked && <><dt>Trạng thái</dt><dd className="muted">{ERR.policy_blocked}</dd></>}
        </dl>
        {auth.error && <details className="pa-diag"><summary>Chi tiết kỹ thuật</summary><pre>{JSON.stringify(auth.error, null, 2)}</pre></details>}
        <div className="pa-actions">
          {canLogin && !authed && <button className="primary" onClick={onLogin} data-act="pa-login">{auth.status === 'expired' || auth.status === 'error' ? 'Kết nối lại' : 'Đăng nhập'}</button>}
          {canLogin && authed && <button onClick={onLogin} data-act="pa-switch">Đổi tài khoản</button>}
          {canLogin && authed && <button className="danger-ghost" onClick={onLogout} data-act="pa-logout">Đăng xuất</button>}
          {installed && !blocked && <button onClick={onCheck} disabled={b('check')} data-act="pa-check">{b('check') ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}</button>}
          {installed && !blocked && (authed || auth.required === false) && <button onClick={onPickModel} data-act="pa-model">Chọn model</button>}
          {installed && !blocked && (authed || auth.required === false) && caps.models !== 'unsupported' && <button onClick={onModels} disabled={b('models')} data-act="pa-models">{b('models') ? 'Đang làm mới…' : 'Làm mới danh sách model'}</button>}
          {installed && !blocked && !p.isDefault && <button onClick={onDefault} disabled={b('default')} data-act="pa-default">Đặt làm mặc định khi mở app</button>}
          {(inst.status === 'not_installed' || inst.status === 'incompatible') && p.guide && p.guide.url && <button onClick={onGuide} data-act="pa-guide">Hướng dẫn cài đặt</button>}
        </div>
        {(inst.status === 'not_installed' || inst.status === 'incompatible') && p.guide && <ul className="pa-guide muted small">{p.guide.steps.map((s) => <li key={s}>{s}</li>)}</ul>}
      </div>
    </div>
  );
}

function LoginModal({ modal, onPick, onCancel, onClose, onRetry, onChooseModel }) {
  const { provider: p, step } = modal;
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (step !== 'waiting') return undefined; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [step]);
  const elapsed = modal.startedAt ? Math.max(0, Math.round((now - modal.startedAt) / 1000)) : 0;
  const copy = () => api.clipboard.writeText(modal.userCode || '').catch(() => {});
  const reopen = () => modal.loginId && api.providerAuth.reopen(modal.loginId).catch(() => {});
  return (
    <div className="pa-overlay" role="dialog" aria-modal="true" aria-label={`Đăng nhập ${p.displayName}`} data-pa-modal={step}>
      <div className="pa-modal">
        <div className="pa-modal-head"><b>Đăng nhập {p.displayName}</b><button className="link" onClick={onClose} aria-label="Đóng">✕</button></div>
        {step === 'methods' && (
          <div className="pa-methods">
            <div className="muted small">Chọn cách đăng nhập. Chỉ hiển thị các phương thức nhà cung cấp thực sự hỗ trợ.</div>
            {modal.methods.map((m) => (
              <button key={m.id} className="pa-method" onClick={() => onPick(m)} data-method={m.id}>
                <b>{METHOD_LABEL[m.id] || m.label}</b>
                <span className="muted small">{METHOD_HINT[m.kind]}</span>
                {m.support === 'supported_unverified' && <span className="muted small">Theo hướng dẫn chính thức; chưa được kiểm chứng đầu-cuối với tài khoản thật trong bản này.</span>}
              </button>
            ))}
            <div className="muted small">{SCOPE[p.authentication.scope] || ''}</div>
          </div>
        )}
        {step === 'starting' && <div className="pa-wait"><div className="pa-spinner" />Đang khởi động quy trình đăng nhập chính thức…<div className="pa-modal-actions"><button onClick={onCancel}>Hủy</button></div></div>}
        {step === 'waiting' && (
          <div className="pa-wait">
            {modal.kind === 'device_code' && modal.userCode ? (
              <>
                <div>Mở trang xác minh của nhà cung cấp và nhập mã sau:</div>
                <div className="pa-code" data-pa="device-code">{modal.userCode}</div>
                <div className="muted small">Trang: {modal.display || '—'} · Mã chỉ dùng một lần; không chia sẻ cho người khác.</div>
                <div className="pa-modal-actions"><button onClick={copy}>Sao chép mã</button><button onClick={reopen} disabled={!modal.loginId}>Mở trang xác minh</button></div>
              </>
            ) : (
              <>
                <div><div className="pa-spinner" />{modal.opened === 'not_opened' ? 'Không tự mở được trình duyệt. Bấm "Mở lại trình duyệt".' : 'Đã mở trang đăng nhập trong trình duyệt. Hoàn tất đăng nhập ở đó (mật khẩu, xác thực 2 lớp do nhà cung cấp xử lý).'}</div>
                {modal.display && <div className="muted small">Trang: {modal.display}</div>}
                {modal.display && <div className="pa-modal-actions"><button onClick={reopen}>Mở lại trình duyệt</button></div>}
              </>
            )}
            <div className="muted small">Đang chờ xác nhận… {elapsed ? `${elapsed}s` : ''}</div>
            <div className="pa-modal-actions"><button onClick={onCancel} data-act="pa-cancel">Hủy đăng nhập</button></div>
          </div>
        )}
        {step === 'done' && (
          <div className="pa-wait">
            <div className="banner info">Đăng nhập thành công{modal.account && modal.account.display ? `: ${modal.account.display}` : ''}. Đang làm mới danh sách model; không cần khởi động lại ứng dụng.</div>
            <div className="muted small">Bước tiếp theo: chọn model mặc định cho nhà cung cấp này (có thể đổi sau trong thẻ nhà cung cấp).</div>
            <div className="pa-modal-actions"><button className="primary" onClick={onChooseModel} data-act="pa-login-model">Chọn model</button><button onClick={onClose}>Để sau</button></div>
          </div>
        )}
        {step === 'error' && (
          <div className="pa-wait">
            <div className={`banner ${modal.error && modal.error.code === 'cancelled' ? 'warn' : 'danger'}`} data-pa-error={modal.error && modal.error.code}>{errText(modal.error)}</div>
            {modal.error && modal.error.message && <details className="pa-diag"><summary>Chi tiết kỹ thuật</summary><pre>{JSON.stringify(modal.error, null, 2)}</pre></details>}
            <div className="pa-modal-actions"><button className="primary" onClick={onRetry} data-act="pa-retry">Thử lại</button><button onClick={onClose}>Đóng</button></div>
          </div>
        )}
      </div>
    </div>
  );
}

const SOURCE = {
  session: 'Danh sách model do nhà cung cấp trả về trong phiên làm việc (không gửi prompt).',
  cli: 'Danh sách model do CLI của nhà cung cấp công bố.',
  none: 'Chưa có danh sách model.',
};

/** Provider → model (and thinking level when the provider reports one). Only ids the provider published can be saved. */
export function ModelDialog({ p, onClose, onSaved, initial = null }) {
  const [c, setC] = useState(initial);
  const [model, setModel] = useState(initial ? initial.current.model || '' : '');
  const [thought, setThought] = useState(initial ? initial.current.thoughtLevel || '' : '');
  const [busy, setBusy] = useState(initial ? null : 'load');
  const [error, setError] = useState(null);
  const load = useCallback(async (discover) => {
    setBusy(discover ? 'discover' : 'load'); setError(null);
    try {
      const r = await unwrap(api.providerAuth.modelChoices(p.providerId, { discover }));
      setC(r); setModel(r.current.model || ''); setThought(r.current.thoughtLevel || '');
    } catch (e) { setError(e); } finally { setBusy(null); }
  }, [p.providerId]);
  useEffect(() => { if (!initial) load(false); }, [load, initial]);
  const save = async () => {
    setBusy('save'); setError(null);
    try {
      const r = await unwrap(api.providerAuth.setModel(p.providerId, { model: model || null, ...(c && c.thoughtLevels ? { thoughtLevel: thought || null } : {}) }));
      if (r.effectiveError) { setError({ message: `Nhà cung cấp chưa xác nhận lựa chọn: ${r.effectiveError}` }); return; }
      const name = (c.models.find((m) => m.id === model) || {}).name || model;
      onSaved(model ? `${p.displayName}: đã chọn model ${name}${r.effective && r.effective.model ? ' (nhà cung cấp đã xác nhận)' : ''}.` : `${p.displayName}: dùng model mặc định của nhà cung cấp.`);
    } catch (e) { setError(e); } finally { setBusy(null); }
  };
  return (
    <div className="pa-overlay" role="dialog" aria-modal="true" aria-label={`Chọn model ${p.displayName}`} data-pa-modal="model">
      <div className="pa-modal">
        <div className="pa-modal-head"><b>Chọn model · {p.displayName}</b><button className="link" onClick={onClose} aria-label="Đóng">✕</button></div>
        {!c && busy && <div className="pa-wait"><div className="pa-spinner" />Đang đọc danh sách model…</div>}
        {c && (
          <div className="pa-methods" data-pa-model-source={c.source}>
            <div className="muted small">{SOURCE[c.source]}{c.note ? ` ${c.note}` : ''}</div>
            <label className="pa-radio"><input type="radio" name="pa-model" checked={!model} onChange={() => setModel('')} data-model="" /> <span><b>Nhà cung cấp tự chọn</b><br /><span className="muted small">Không ghim model.</span></span></label>
            <div className="pa-model-list">
              {c.models.map((m) => (
                <label key={m.id} className="pa-radio"><input type="radio" name="pa-model" checked={model === m.id} onChange={() => setModel(m.id)} data-model={m.id} /> <span><b>{m.name}</b>{m.name !== m.id && <span className="muted small"> · {m.id}</span>}{m.tier && <span className="pill">{m.tier === 'free' ? 'Miễn phí' : m.tier}</span>}{m.description && <><br /><span className="muted small">{m.description}</span></>}</span></label>
              ))}
            </div>
            {c.thoughtLevels && c.thoughtLevels.length > 0 && (
              <label className="field">Mức suy nghĩ (thinking)<select value={thought} onChange={(e) => setThought(e.target.value)} data-field="thought"><option value="">Mặc định</option>{c.thoughtLevels.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            )}
            {c.effective && c.effective.model && <div className="muted small">Model nhà cung cấp xác nhận: {c.effective.modelName || c.effective.model}</div>}
            {c.source !== 'session' && <button onClick={() => load(true)} disabled={!!busy} data-act="pa-model-discover">{busy === 'discover' ? 'Đang tải…' : 'Tải danh sách model từ phiên làm việc'}</button>}
          </div>
        )}
        {(error || (c && c.error)) && <div className="banner danger small" data-pa="model-error">{error ? errText(error) : c.error}</div>}
        <div className="pa-modal-actions">
          <button className="primary" onClick={save} disabled={!c || !!busy} data-act="pa-model-save">{busy === 'save' ? 'Đang lưu…' : 'Lưu lựa chọn'}</button>
          <button onClick={onClose}>Hủy</button>
        </div>
      </div>
    </div>
  );
}

function LogoutDialog({ p, onClose, onDone }) {
  const global = p.authentication.scope === 'global';
  const [scope, setScope] = useState('application');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const accounts = p.authentication.accounts || [];
  const [credentialId, setCredentialId] = useState(accounts.length === 1 ? accounts[0].credentialId : '');
  const go = async () => {
    setBusy(true); setError(null);
    try {
      const r = await unwrap(api.providerAuth.logout(p.providerId, { scope: global ? scope : 'application', confirmGlobal: confirm, credentialId: credentialId || null }));
      onDone(r.changed ? `Đã đăng xuất ${p.displayName}${scope === 'global' || !global ? '' : ' khỏi ứng dụng'}.` : (r.note ? `Ứng dụng đã ngắt kết nối. Phiên đăng nhập của CLI trên máy vẫn giữ nguyên.` : 'Không có thay đổi.'));
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="pa-overlay" role="dialog" aria-modal="true" data-pa-modal="logout">
      <div className="pa-modal">
        <div className="pa-modal-head"><b>Đăng xuất {p.displayName}</b><button className="link" onClick={onClose} aria-label="Đóng">✕</button></div>
        {global ? (
          <div className="pa-methods">
            <label className="pa-radio"><input type="radio" checked={scope === 'application'} onChange={() => setScope('application')} /> <span><b>Ngắt kết nối khỏi SEO-OPS Desktop</b><br /><span className="muted small">Không đăng xuất CLI; các ứng dụng khác vẫn dùng được tài khoản.</span></span></label>
            <label className="pa-radio"><input type="radio" checked={scope === 'global'} onChange={() => setScope('global')} /> <span><b>Đăng xuất CLI trên toàn máy</b><br /><span className="muted small">Mọi ứng dụng và terminal dùng {p.displayName} trên tài khoản Windows này sẽ phải đăng nhập lại.</span></span></label>
            {scope === 'global' && accounts.length > 1 && (
              <label className="field">Tài khoản cần đăng xuất<select value={credentialId} onChange={(e) => setCredentialId(e.target.value)}><option value="">— Chọn —</option>{accounts.map((a) => <option key={a.credentialId} value={a.credentialId}>{a.display || a.credentialId}</option>)}</select></label>
            )}
            {scope === 'global' && <label className="check"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-act="pa-confirm-global" /> Tôi hiểu thao tác này ảnh hưởng tới các ứng dụng khác.</label>}
          </div>
        ) : (
          <div className="muted small">Phiên đăng nhập này chỉ thuộc SEO-OPS Desktop; đăng xuất không ảnh hưởng ứng dụng khác.</div>
        )}
        <div className="muted small">Thu hồi hoàn toàn quyền truy cập: thực hiện trong trang quản lý tài khoản của nhà cung cấp.</div>
        {error && <div className="banner danger small">{errText(error)}</div>}
        <div className="pa-modal-actions">
          <button className="danger" onClick={go} disabled={busy || (global && scope === 'global' && (!confirm || (accounts.length > 1 && !credentialId)))} data-act="pa-logout-confirm">{busy ? 'Đang xử lý…' : 'Xác nhận'}</button>
          <button onClick={onClose}>Hủy</button>
        </div>
      </div>
    </div>
  );
}
