import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { TypedBlocks } from '../output/TypedBlocks';

/** Renders one template (dashboard/report) for the current scope, straight from backend bindings (no model). */
export function TemplateView({ templateId, scope, onEdit, compact, refreshKey }) {
  const [state, setState] = useState({ loading: true });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const started = performance.now();
      const data = await unwrap(api.manager.dashboard(templateId, scope));
      setState({ loading: false, data, ms: Math.round(performance.now() - started) });
    } catch (err) {
      setState({ loading: false, error: err.message });
    }
  }, [templateId, scope && scope.siteId, scope && scope.dataLanguage, refreshKey]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  const t = state.data && state.data.template;
  return (
    <div className={`template-view ${compact ? 'compact' : ''}`} data-template={templateId}>
      <div className="tv-head">
        <div>
          <h2>{t ? t.title : templateId}</h2>
          {t && <div className="muted small">Template <code>{t.id}</code> · v{t.version} ({t.layer === 'system' ? 'System Default' : 'Organization'}){state.ms != null ? ` · ${state.ms} ms` : ''} · không gọi AI</div>}
        </div>
        <div className="row">
          {onEdit && <button onClick={() => onEdit(templateId)}>Sửa template</button>}
          <button onClick={load} disabled={state.loading}>{state.loading ? 'Đang tải…' : 'Làm mới'}</button>
        </div>
      </div>
      {state.error && <div className="banner danger">{state.error}</div>}
      {state.loading && !state.data && <div className="skeleton">Đang tải dữ liệu từ backend…</div>}
      {state.data && <TypedBlocks blocks={state.data.blocks} layout="grid" />}
      {state.data && state.data.gaps && state.data.gaps.length > 0 && (
        <details className="gaps">
          <summary>Capability gaps ({state.data.gaps.length}) — số liệu không khả dụng, không dùng số giả</summary>
          <ul>{state.data.gaps.map((g, i) => <li key={i}><code>{g.binding}</code> ({g.block}): {g.reason || g.status}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
