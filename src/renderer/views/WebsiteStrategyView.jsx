import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { GroupDirections } from './industry/GroupDirections';

/**
 * §12 Website Strategy (Định hướng website) — Global Workspace by Industry group.
 * Loads lightweight industry.summary by default; heavy research context is only fetched when Generate runs.
 */
export function WebsiteStrategyView({ dataLanguage, provider, onGo, focusSiteId = null, onSelectSite = null }) {
  const [hydrating, setHydrating] = useState(true);
  const [summary, setSummary] = useState(null);
  const [selectedKey, setSelectedKey] = useState('');
  const [pendingAction, setPendingAction] = useState(null);
  const [error, setError] = useState(null);

  const loadSummary = useCallback(async (key = null) => {
    setHydrating(true);
    setError(null);
    try {
      const res = await unwrap(api.industry.summary(key || null));
      if (res && res.available !== false) {
        setSummary(res);
        setSelectedKey(res.key || key || '');
      } else {
        setSummary(res || { available: false });
      }
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setHydrating(false);
    }
  }, []);

  useEffect(() => { loadSummary(selectedKey || null); }, [loadSummary]);

  const reloadSites = useCallback(async () => {
    const k = selectedKey || (summary && summary.key);
    if (!k) return [];
    const res = await unwrap(api.industry.summary(k));
    if (res && res.available !== false) {
      setSummary(res);
      return Array.isArray(res.sites) ? res.sites : [];
    }
    return [];
  }, [selectedKey, summary]);

  const runAction = useCallback(async (actionKey, fn) => {
    setPendingAction(actionKey);
    try {
      return await fn();
    } finally {
      setPendingAction(null);
    }
  }, []);

  if (hydrating && !summary) {
    return (
      <div className="card stack" data-website-strategy-loading="1">
        <div className="muted small">Đang tải dữ liệu Định hướng website…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="card stack">
        <div className="banner error small row between">
          <span>{error}</span>
          <button type="button" onClick={() => loadSummary(selectedKey || null)}>Tải lại</button>
        </div>
      </div>
    );
  }

  const industries = Array.isArray(summary && summary.industries) ? summary.industries : [];
  const sites = Array.isArray(summary && summary.sites) ? summary.sites : [];
  const catalogReady = !!(summary && summary.skill_catalog && summary.skill_catalog.semantic_ready);
  const allReady = sites.length > 0 && sites.every((s) => s.step0_ready);

  if (!summary || summary.available === false || !catalogReady) {
    return (
      <div className="card stack" data-website-strategy-empty="1">
        <h2 style={{ margin: 0 }}>Định hướng website</h2>
        <div className="muted small">
          Cần hoàn tất Industry Context (4 nhánh kiến thức và Skill Catalog) trước khi thiết lập chiến lược cho nhóm website.
        </div>
        <div>
          <button type="button" className="primary" onClick={() => onGo('industry')} data-act="go-industry">
            Mở Industry Context →
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack" data-website-strategy="1">
      <div className="row between wrap">
        <div>
          <h2 style={{ margin: 0 }}>Định hướng website · {summary.name || summary.key}</h2>
          <div className="muted small">Phân hóa vai trò và tỷ trọng 5 tiêu chí cho toàn nhóm website · {sites.length} website</div>
        </div>
        {industries.length > 1 && (
          <select
            value={selectedKey || summary.key}
            onChange={(e) => { setSelectedKey(e.target.value); loadSummary(e.target.value); }}
            aria-label="Chọn nhóm Industry"
          >
            {industries.map((ind) => (
              <option key={ind.key} value={ind.key}>{ind.name || ind.key}</option>
            ))}
          </select>
        )}
      </div>

      <GroupDirections
        industryKey={summary.key}
        provider={provider}
        dataLanguage={dataLanguage}
        enabled={catalogReady}
        hydrating={hydrating}
        busy={!!pendingAction || !!summary.directions_generating}
        runAction={runAction}
        initialSites={sites}
        loadSites={reloadSites}
        focusSiteId={focusSiteId}
        onSelectSite={onSelectSite}
      />

      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={!allReady}
          onClick={() => onGo('master-strategy')}
          data-act="go-master-strategy"
        >
          Sang Master Strategy →
        </button>
      </div>
    </div>
  );
}
