import React, { useEffect, useState } from 'react';
import { api, unwrap } from '../api';

const STATUS_TEXT = {
  available: 'Khả dụng', installed: 'Đã cài đặt', not_installed: 'Chưa cài đặt', auth_required: 'Chưa đăng nhập',
  incompatible: 'Không tương thích', security_blocked: 'Bị chặn (bảo mật)', policy_blocked: 'Bị chặn (chính sách)',
};

/** Settings: connection, provider and configuration. The key is never shown back to the renderer. */
export function SettingsView({ settings, session, providers, onSaved, onRefreshProviders, onReconnect, connecting }) {
  const [form, setForm] = useState(settings ? { ...settings, key: '' } : null);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [notice, setNotice] = useState(null);
  if (!form) return <div className="skeleton">Đang tải…</div>;
  const set = (name, value) => { setForm({ ...form, [name]: value }); if (fieldErrors[name]) setFieldErrors({ ...fieldErrors, [name]: undefined }); };
  const save = async () => {
    setError(null); setFieldErrors({});
    const patch = { baseUrl: form.baseUrl, agyPath: form.agyPath, sandbox: form.sandbox, autoAllowSeoTools: form.autoAllowSeoTools };
    if (form.key.trim()) patch.key = form.key;
    try { const s = await unwrap(api.saveSettings(patch)); setForm({ ...s, key: '' }); await onSaved(s); } catch (e) {
      if (e.fields) { setFieldErrors(e.fields); if (e.fields.form) setError(e.fields.form); } else setError(e.message);
    }
  };
  const fe = (name) => (fieldErrors[name] ? <span className="field-error" role="alert">{fieldErrors[name]}</span> : null);
  const acceptRisk = async (id) => { setNotice(null); try { await unwrap(api.acceptProviderRisk(id)); } catch (e) { setNotice(e.message); } await onRefreshProviders(); };
  const revokeRisk = async (id) => { await unwrap(api.revokeProviderRisk(id)).catch(() => {}); await onRefreshProviders(); };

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
            </li>
          ))}
        </ul>
        {notice && <div className="banner warn small">{notice}</div>}
        <label className="field">Đường dẫn agy (để trống để tự tìm)<input value={form.agyPath} onChange={(e) => set('agyPath', e.target.value)} />{fe('agyPath')}</label>
        <label className="check"><input type="checkbox" checked={form.sandbox} onChange={(e) => set('sandbox', e.target.checked)} /> Bật sandbox của runtime (--sandbox)</label>
        <label className="check"><input type="checkbox" checked={form.autoAllowSeoTools} onChange={(e) => set('autoAllowSeoTools', e.target.checked)} /> Tự cho phép tool SEO-OPS chỉ đọc. Mọi thao tác khác luôn bị chặn.</label>
        <p className="muted small">Không có paid fallback, không có Answer Model phía server.</p>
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
