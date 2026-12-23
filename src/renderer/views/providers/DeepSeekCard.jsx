import React, { useState } from 'react';
import { api, unwrap } from '../../api';

/** Settings → DeepSeek API: the Owner's key (encrypted, never shown again) and the most the app may spend. */
export function DeepSeekCard({ settings, onSaved }) {
  const [saved, setSaved] = useState(settings);
  const [key, setKey] = useState('');
  const [budget, setBudget] = useState(String(settings.deepseekBudgetUsd || ''));
  const [errors, setErrors] = useState({});
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const spend = saved.deepseekSpend || {};
  const save = async () => {
    setErrors({}); setDone(false); setBusy(true);
    try {
      const s = await unwrap(api.saveSettings({ deepseekBudgetUsd: budget, ...(key.trim() ? { deepseekKey: key } : {}) }));
      setSaved(s); setKey(''); setDone(true);
      if (onSaved) await onSaved();
    } catch (e) { setErrors(e.fields || { form: e.message }); } finally { setBusy(false); }
  };
  const fe = (name) => (errors[name] ? <span className="field-error" role="alert">{errors[name]}</span> : null);
  return (
    <section className="card" id="deepseek-api">
      <h3>DeepSeek API</h3>
      <p className="muted small">Trả phí theo token từ số dư DeepSeek của bạn, dùng cho Từ khóa và Tag. Key được mã hóa bằng OS keystore, chỉ gửi tới api.deepseek.com và không hiện lại.</p>
      <label className="field">API key
        <input type="password" autoComplete="off" value={key} aria-invalid={!!errors.deepseekKey} placeholder={saved.deepseekKeyConfigured ? 'Đã lưu, để trống nếu không đổi' : 'sk-…'} onChange={(e) => setKey(e.target.value)} />{fe('deepseekKey')}
      </label>
      <label className="field">Ngân sách tối đa (USD)
        <input type="number" min="0" max="100" step="0.5" value={budget} aria-invalid={!!errors.deepseekBudgetUsd} onChange={(e) => setBudget(e.target.value)} />{fe('deepseekBudgetUsd')}
      </label>
      <p className="muted small">{spend.spentUsd == null ? 'Không đọc được sổ chi phí.' : `Đã dùng ${spend.spentUsd.toFixed(3)} USD qua ${spend.turns} lượt.`} App dừng trước khi vượt ngân sách và luôn giữ phần số dư còn lại.</p>
      {errors.form && <div className="banner danger small">{errors.form}</div>}
      {done && <div className="banner info small" role="status">Đã lưu.</div>}
      <div className="row"><button className="primary" onClick={save} disabled={busy}>Lưu DeepSeek</button></div>
    </section>
  );
}
