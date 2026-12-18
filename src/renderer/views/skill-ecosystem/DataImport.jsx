import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../../api';
import { FRESHNESS } from './labels';

/**
 * Skills & Knowledge → "Dữ liệu nhập": imported SEO report snapshots (Ahrefs, Semrush, DataForSEO, GSC export,
 * crawlers, generic CSV/JSON) per website, import history, and the import wizard:
 *   1. Chọn file (main-process dialog) → 2. Nhận diện & ánh xạ cột → 3. Kiểm tra & xem trước → 4. Lưu.
 * Report data only: cookies, sessions and credentials are refused by the main process.
 */

const ACTION = { imported: 'Đã nhập', deleted: 'Đã xóa', duplicate_skipped: 'Bỏ qua (trùng file)', failed: 'Lỗi' };
const fmtN = (n) => (n == null ? '—' : Number(n).toLocaleString('vi-VN'));
const tone = (f) => (f && f.status === 'fresh' ? 'ok' : f && f.status === 'stale' ? 'warn' : 'muted');

function Pill({ t = 'muted', children, title }) { return <span className={`se-badge se-${t}`} title={title}>{children}</span>; }

export function freshnessText(f) {
  if (!f) return '—';
  if (f.status === 'unknown') return FRESHNESS.unknown;
  return `${FRESHNESS[f.status]} · ${f.age_days} ngày (hạn ${f.max_age_days} ngày)`;
}

export function DataTab({ siteId, rev, onChanged, initialVendor = null, onConsumedVendor }) {
  const [list, setList] = useState(null);
  const [hist, setHist] = useState([]);
  const [catalog, setCatalog] = useState(null);
  const [wizard, setWizard] = useState(null);
  const [view, setView] = useState(null);
  const [msg, setMsg] = useState(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(async () => {
    const [l, h, c] = await Promise.all([unwrap(api.seoData.list(siteId || null)), unwrap(api.seoData.history(siteId || null)), unwrap(api.seoData.catalog())]);
    setList(l); setHist(h); setCatalog(c);
  }, [siteId]);
  useEffect(() => { load().catch((e) => setMsg({ tone: 'danger', text: e.message })); }, [load, rev, tick]);
  useEffect(() => { if (initialVendor) { setWizard({ vendor: initialVendor }); if (onConsumedVendor) onConsumedVendor(); } }, [initialVendor, onConsumedVendor]);
  if (!list || !catalog) return <div className="skeleton">Đang tải…</div>;
  const remove = async (d) => {
    setMsg(null);
    try { await unwrap(api.seoData.remove(d.id)); setMsg({ tone: 'ok', text: `Đã xóa bộ dữ liệu ${d.file_name}. Lịch sử nhập vẫn được giữ.` }); setTick((x) => x + 1); if (onChanged) onChanged(); } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
  };
  const vendors = catalog.vendors.filter((v) => v.id !== 'generic');
  return (
    <div className="stack" data-se="data">
      <div className="se-data-intro">
        <div>
          <b>Nhập dữ liệu SEO từ file (CSV / JSON)</b>
          <div className="muted small">Dùng file báo cáo xuất từ Ahrefs, Semrush, DataForSEO, Search Console, Screaming Frog… để kỹ năng phân tích mà không cần kết nối API trả phí. Dữ liệu nhập là <b>ảnh chụp tại ngày thu thập</b>, không phải dữ liệu trực tiếp; không thay được URL Inspection hay kiểm tra HTTP trực tiếp.</div>
          <div className="muted small">Chỉ nhập dữ liệu báo cáo. File cookie, phiên đăng nhập, HAR hay thông tin xác thực bị từ chối; cột giống token / mật khẩu / API key tự động bị loại.</div>
        </div>
        <button className="primary" onClick={() => setWizard({})} disabled={!siteId} data-act="data-import" title={siteId ? '' : 'Chọn website ở thanh trên'}>+ Nhập dữ liệu</button>
      </div>
      {!siteId && <div className="banner warn small">Chọn một website ở thanh trên: dữ liệu nhập luôn gắn với một website.</div>}
      {msg && <div className={`banner ${msg.tone} small`} data-se="data-msg">{msg.text}</div>}
      <div className="se-vendor-strip">
        {vendors.map((v) => {
          const n = list.filter((d) => d.vendor === v.id).length;
          return (
            <button key={v.id} className={`se-vendor ${n ? 'has' : ''}`} onClick={() => siteId && setWizard({ vendor: v.id })} disabled={!siteId} data-vendor={v.id}>
              <b>{v.name}</b>
              <span className="muted small">{n ? `${n} bộ dữ liệu` : 'Chưa nhập'}</span>
            </button>
          );
        })}
      </div>
      <h4>Bộ dữ liệu đang dùng {siteId ? '' : '(mọi website)'}</h4>
      {list.length === 0 ? <div className="se-empty small">Chưa có dữ liệu nhập cho website này.</div> : (
        <table className="se-table" data-se="datasets">
          <thead><tr><th>Nguồn</th><th>Loại dữ liệu</th><th>Tên miền</th><th>Ngày thu thập</th><th>Độ mới</th><th>Dòng</th><th>Chức năng đáp ứng</th><th /></tr></thead>
          <tbody>
            {list.map((d) => (
              <tr key={d.id} data-dataset={d.id}>
                <td><b>{d.vendor_name}</b><div className="muted small" title={d.file_name}>{d.file_name}</div></td>
                <td>{d.dataset_label}{d.subject === 'competitor' ? <div className="muted small">Dữ liệu đối thủ</div> : null}</td>
                <td>{d.domain || '—'}</td>
                <td>{d.collected_at}<div className="muted small">nhập {new Date(d.imported_at).toLocaleDateString('vi-VN')}</div></td>
                <td><Pill t={tone(d.freshness)}>{freshnessText(d.freshness)}</Pill></td>
                <td>{fmtN(d.rows)}{d.error_rows ? <div className="muted small">{d.error_rows} dòng lỗi bỏ qua</div> : null}</td>
                <td className="small">{(d.capabilities || []).map((c) => <span key={c} className="se-chip">{capName(catalog, c)}</span>)}</td>
                <td className="row"><button className="link" onClick={() => setView(d.id)}>Xem</button><button className="link danger-ghost" onClick={() => remove(d)} data-act="data-remove">Xóa</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h4>Lịch sử nhập</h4>
      {hist.length === 0 ? <div className="muted small">Chưa có.</div> : (
        <ul className="compact-list small" data-se="import-history">
          {hist.slice(0, 15).map((h) => <li key={h.id}><span className="muted">{new Date(h.at).toLocaleString('vi-VN')}</span> · <b>{ACTION[h.action] || h.action}</b> · {h.file_name}{h.rows != null ? ` · ${fmtN(h.rows)} dòng` : ''}{h.collected_at ? ` · thu thập ${h.collected_at}` : ''}{h.replaced ? ' · thay thế bộ trước' : ''}</li>)}
        </ul>
      )}
      {wizard && <DataImportWizard siteId={siteId} catalog={catalog} vendor={wizard.vendor || null} onClose={(changed) => { setWizard(null); if (changed) { setTick((x) => x + 1); if (onChanged) onChanged(); } }} />}
      {view && <DatasetViewer id={view} onClose={() => setView(null)} />}
    </div>
  );
}

const CAP_NAMES = {
  'keyword.research': 'Nghiên cứu từ khóa', 'keyword.volume': 'Lượng tìm kiếm', 'keyword.difficulty': 'Độ khó từ khóa', 'backlink.analysis': 'Phân tích backlink',
  'competitor.discovery': 'Tìm đối thủ', 'serp.analysis': 'Phân tích SERP', 'search.performance': 'Hiệu suất tìm kiếm', 'content.cannibalization': 'Ăn thịt từ khóa',
  'website.crawl': 'Crawl website', 'website.http': 'Phân tích HTTP', 'website.canonical': 'Phân tích canonical',
};
const capName = (_c, id) => CAP_NAMES[id] || id;

function DatasetViewer({ id, onClose }) {
  const [d, setD] = useState(null);
  const [offset, setOffset] = useState(0);
  const [err, setErr] = useState(null);
  useEffect(() => { unwrap(api.seoData.get(id, offset)).then(setD).catch((e) => setErr(e.message)); }, [id, offset]);
  const cols = d ? (d.dataset.fields || []) : [];
  return (
    <div className="se-overlay" onClick={onClose}>
      <div className="se-modal wide" onClick={(e) => e.stopPropagation()} data-se="dataset-viewer">
        <div className="row between"><b>{d ? `${d.dataset.vendor_name} · ${d.dataset.dataset_label}` : 'Bộ dữ liệu'}</b><button onClick={onClose}>Đóng</button></div>
        {err && <div className="banner danger small">{err}</div>}
        {d && (
          <>
            <div className="muted small">{d.dataset.file_name} · thu thập {d.dataset.collected_at} · {fmtN(d.total)} dòng · chế độ: ảnh chụp dữ liệu</div>
            {d.dataset.warnings && d.dataset.warnings.length > 0 && <ul className="compact-list small">{d.dataset.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
            <div className="se-scroll"><table className="se-table small"><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{d.rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c}>{r[c] == null ? '—' : String(r[c])}</td>)}</tr>)}</tbody></table></div>
            <div className="row"><button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>‹ Trước</button><span className="muted small">{offset + 1}–{Math.min(offset + 50, d.total)} / {d.total}</span><button disabled={offset + 50 >= d.total} onClick={() => setOffset(offset + 50)}>Sau ›</button></div>
          </>
        )}
      </div>
    </div>
  );
}

const STEPS = ['Chọn file', 'Nhận diện & ánh xạ cột', 'Kiểm tra & xem trước', 'Hoàn tất'];

export function DataImportWizard({ siteId, catalog, vendor: initialVendor, onClose }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [a, setA] = useState(null); // analysis
  const [form, setForm] = useState(null);
  const [pv, setPv] = useState(null);
  const [done, setDone] = useState(null);
  const types = useMemo(() => new Map(catalog.types.map((t) => [t.id, t])), [catalog]);
  const vendorOf = (id) => catalog.vendors.find((v) => v.id === id);

  const pick = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await unwrap(api.seoData.pick());
      if (r.cancelled) return;
      setA(r);
      const s = r.suggested || {};
      const v = initialVendor && vendorOf(initialVendor).types.includes(s.dataset_type) ? initialVendor : s.vendor;
      setForm({ vendor: v || 'generic', datasetType: s.dataset_type, mapping: s.mapping || {}, collectedAt: s.collected_at || '', collectedSource: s.collected_at_source, domain: s.domain || '', subject: 'own', duplicatePolicy: r.duplicate_file.length ? 'skip' : 'keep_both' });
      setStep(1);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const changeType = async (type) => {
    setBusy(true); setErr(null);
    try {
      const p = await unwrap(api.seoData.propose(a.token, type));
      const v = vendorOf(form.vendor).types.includes(type) ? form.vendor : 'generic';
      setForm({ ...form, datasetType: type, mapping: p.mapping, vendor: v });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const toPreview = async () => {
    setBusy(true); setErr(null);
    try { setPv(await unwrap(api.seoData.preview(a.token, { datasetType: form.datasetType, mapping: form.mapping, siteId, vendor: form.vendor }))); setStep(2); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const commit = async () => {
    setBusy(true); setErr(null);
    try { setDone(await unwrap(api.seoData.commit(a.token, { ...form, siteId }))); setStep(3); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const t = form && types.get(form.datasetType);
  return (
    <div className="se-overlay" onClick={() => onClose(!!done)}>
      <div className="se-modal wide" onClick={(e) => e.stopPropagation()} data-se="data-wizard" data-step={step}>
        <div className="row between"><b>Nhập dữ liệu SEO{initialVendor ? ` · ${vendorOf(initialVendor).name}` : ''}</b><button onClick={() => onClose(!!done)}>Đóng</button></div>
        <ol className="se-steps">{STEPS.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>{i + 1}. {s}</li>)}</ol>
        {err && <div className="banner danger small" data-se="data-error">{err}</div>}

        {step === 0 && (
          <div className="stack">
            <div className="small">Định dạng: {catalog.limits.formats.join(', ')} · tối đa {catalog.limits.max_file_mb} MB. Hỗ trợ file xuất UTF-8 / UTF-16 (Ahrefs), dấu phân cách , ; tab, JSON của DataForSEO / SerpApi.</div>
            {initialVendor && <div className="muted small">Nguồn: {vendorOf(initialVendor).name} — loại dữ liệu: {vendorOf(initialVendor).types.map((x) => types.get(x).label).join(', ')}.</div>}
            <div><button className="primary" onClick={pick} disabled={busy} data-act="data-pick">{busy ? 'Đang đọc file…' : 'Chọn file…'}</button></div>
          </div>
        )}

        {step === 1 && a && form && (
          <div className="stack">
            <div className="muted small" data-se="file-info">{a.file.name} · {a.file.format.toUpperCase()} · {a.file.encoding} · {fmtN(a.file.rows)} dòng · {a.columns.length} cột{a.file.envelope && a.file.envelope !== 'array' ? ` · cấu trúc ${a.file.envelope}` : ''}</div>
            {a.dropped_columns.length > 0 && <div className="banner warn small" data-se="dropped">Đã loại {a.dropped_columns.length} cột giống thông tin xác thực: {a.dropped_columns.join(', ')}. Giá trị của chúng không được đọc hay lưu.</div>}
            {a.duplicate_file.length > 0 && <div className="banner warn small" data-se="dup-file">File này đã được nhập trước đó ({a.duplicate_file.map((d) => `${d.file_name}, ${new Date(d.imported_at).toLocaleDateString('vi-VN')}`).join('; ')}).</div>}
            <div className="se-form-grid">
              <label className="field">Nguồn dữ liệu
                <select value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} data-field="vendor">
                  {catalog.vendors.filter((v) => v.types.includes(form.datasetType)).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <span className="muted small">Nhận diện: {a.detection.vendor_scores.filter((x) => x.score > 0).slice(0, 2).map((x) => `${vendorOf(x.vendor).name} (${x.score})`).join(', ') || 'không rõ → dữ liệu chung'}</span>
              </label>
              <label className="field">Loại dữ liệu
                <select value={form.datasetType} onChange={(e) => changeType(e.target.value)} data-field="type">
                  {catalog.types.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
                <span className="muted small">{t && t.description}</span>
              </label>
              <label className="field">Ngày thu thập (ngày xuất báo cáo)
                <input type="date" value={form.collectedAt || ''} onChange={(e) => setForm({ ...form, collectedAt: e.target.value })} data-field="collected" />
                <span className="muted small">{form.collectedSource ? `Đoán từ ${({ file_name: 'tên file', file_metadata: 'nội dung file', data_column: 'cột ngày trong dữ liệu', file_modified: 'ngày sửa file' })[form.collectedSource]} — kiểm tra lại.` : 'Bắt buộc nhập.'}</span>
              </label>
              <label className="field">Tên miền của báo cáo
                <input value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} placeholder="vd. example.com" data-field="domain" />
                <span className="muted small"><label className="check"><input type="checkbox" checked={form.subject === 'competitor'} onChange={(e) => setForm({ ...form, subject: e.target.checked ? 'competitor' : 'own' })} /> Đây là dữ liệu của đối thủ</label></span>
              </label>
            </div>
            <div className="small"><b>Ánh xạ cột</b> <span className="muted">(cột bắt buộc có dấu *)</span></div>
            <table className="se-table small" data-se="mapping">
              <thead><tr><th>Trường chuẩn</th><th>Cột trong file</th><th>Ví dụ</th></tr></thead>
              <tbody>
                {t && t.fields.map((f) => (
                  <tr key={f.id}>
                    <td>{f.id}{f.required ? ' *' : ''} <span className="muted">({f.type})</span></td>
                    <td><select value={form.mapping[f.id] || ''} onChange={(e) => setForm({ ...form, mapping: { ...form.mapping, [f.id]: e.target.value } })} data-map={f.id}><option value="">— Không dùng —</option>{a.columns.map((c) => <option key={c} value={c}>{c}</option>)}</select></td>
                    <td className="muted">{form.mapping[f.id] && a.sample[0] ? String(a.sample[0][form.mapping[f.id]] ?? '').slice(0, 60) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="row"><button onClick={() => setStep(0)}>‹ Chọn file khác</button><button className="primary" onClick={toPreview} disabled={busy || !form.datasetType} data-act="data-preview">{busy ? 'Đang kiểm tra…' : 'Kiểm tra dữ liệu ›'}</button></div>
          </div>
        )}

        {step === 2 && pv && (
          <div className="stack">
            <div className="se-kpis">
              <div className="se-kpi"><b>{fmtN(pv.valid_rows)}</b><span>dòng hợp lệ</span></div>
              <div className="se-kpi"><b>{fmtN(pv.error_rows)}</b><span>dòng lỗi (bỏ qua)</span></div>
              <div className="se-kpi"><b>{fmtN(pv.duplicates_in_file)}</b><span>dòng trùng trong file</span></div>
              <div className="se-kpi"><b>{pv.capabilities.length}</b><span>chức năng đáp ứng</span></div>
            </div>
            <div className="small" data-se="caps">Chức năng kỹ năng có thể dùng: {pv.capabilities.map((c) => <span key={c} className="se-chip">{capName(catalog, c)}</span>)}{!pv.capabilities.length && <span className="muted">không có (thiếu cột cần thiết)</span>}</div>
            {pv.warnings.length > 0 && <ul className="compact-list small" data-se="warnings">{pv.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
            {pv.errors.length > 0 && <details className="small"><summary>{pv.errors.length} dòng lỗi đầu tiên</summary><ul className="compact-list">{pv.errors.map((e) => <li key={e.row}>Dòng {e.row}: {e.errors.join('; ')}</li>)}</ul></details>}
            {pv.overlap && (
              <div className="banner warn small" data-se="overlap">
                Đã có bộ dữ liệu cùng nguồn và loại cho website này ({pv.overlap.file_name}, thu thập {pv.overlap.collected_at}): trùng {fmtN(pv.overlap.overlapping_rows)} dòng, mới {fmtN(pv.overlap.new_rows)} dòng.
              </div>
            )}
            {(pv.overlap || a.duplicate_file.length > 0) && (
              <label className="field">Xử lý trùng lặp
                <select value={form.duplicatePolicy} onChange={(e) => setForm({ ...form, duplicatePolicy: e.target.value })} data-field="dup-policy">
                  <option value="keep_both">Giữ cả hai (lưu thành ảnh chụp mới, bộ cũ vào lịch sử dùng chung)</option>
                  <option value="replace">Thay thế bộ dữ liệu trước</option>
                  <option value="skip">Bỏ qua nếu là cùng một file</option>
                </select>
              </label>
            )}
            <div className="se-scroll"><table className="se-table small" data-se="preview"><thead><tr>{pv.fields.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{pv.sample.map((r, i) => <tr key={i}>{pv.fields.map((c) => <td key={c}>{r[c] == null ? '—' : String(r[c])}</td>)}</tr>)}</tbody></table></div>
            <div className="muted small">Dữ liệu sẽ lưu trên máy này, theo tài khoản SEO-OPS và website đang chọn, kèm nguồn, ngày thu thập và lịch sử nhập.</div>
            <div className="row"><button onClick={() => setStep(1)}>‹ Sửa ánh xạ</button><button className="primary" onClick={commit} disabled={busy || !pv.valid_rows || !form.collectedAt} data-act="data-commit">{busy ? 'Đang lưu…' : `Nhập ${fmtN(pv.valid_rows)} dòng`}</button></div>
          </div>
        )}

        {step === 3 && done && (
          <div className="stack" data-se="data-done">
            {done.skipped ? <div className="banner warn">File đã được nhập trước đó nên đã bỏ qua.</div> : (
              <div className="banner info">Đã nhập {fmtN(done.dataset.rows)} dòng {done.dataset.dataset_label} từ {done.dataset.vendor_name} (thu thập {done.dataset.collected_at}). Kỹ năng dùng được ngay các chức năng: {(done.dataset.capabilities || []).map((c) => capName(catalog, c)).join(', ')}.</div>
            )}
            <div className="row"><button className="primary" onClick={() => onClose(true)} data-act="data-done">Xong</button></div>
          </div>
        )}
      </div>
    </div>
  );
}
