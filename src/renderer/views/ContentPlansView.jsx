import React, { useMemo, useState } from 'react';
import { ContentExecutionPanel } from './ContentExecutionPanel';
import { CreatePlanForm } from './CreatePlanForm';
import { languageOf, planningTransport } from './PlanningView';
import { StandalonePlansTab } from '../planning/StandalonePlansTab';

const TABS = [['plans', 'Kế hoạch'], ['write', 'Viết bài bằng Agent']];

/**
 * Kế hoạch lẻ: single plans of every website (same detail screen as Planning) and the writing queue of the articles
 * already handed over. Each part names its website itself; the website selector of other screens does not apply here.
 */
export function ContentPlansView({ initialTab = 'plans', siteId, resources, provider, onGo, onGoPrepare }) {
  const [tab, setTab] = useState(initialTab);
  const sites = useMemo(() => (resources || []).map((r) => ({ id: r.id, domain: r.domain || r.label })), [resources]);
  const language = useMemo(() => languageOf(resources), [resources]);
  const [writeSite, setWriteSite] = useState(siteId || (sites[0] && sites[0].id));
  return (
    <div className="stack" data-view="content-plans">
      <div className="tabs" data-cp="tabs">{TABS.map(([k, label]) => <button key={k} className={tab === k ? 'on' : ''} data-tab={k} onClick={() => setTab(k)}>{label}</button>)}</div>
      {tab === 'plans' && (
        <StandalonePlansTab transport={planningTransport} sites={sites} provider={provider} language={language} onOpenProjects={() => setTab('write')} onGoPrepare={onGoPrepare}
          renderCreate={({ onCreated }) => (
            <>
              <CreatePlanForm sites={sites} language={language} initialSite={writeSite} onCreated={onCreated} onGo={onGo} />
              {onGo && <div className="row small"><span className="muted">Hoặc để Agent đề xuất bài cần viết:</span><button className="link" data-act="ask-agent" onClick={() => onGo('agent')}>Hỏi Agent</button><button className="link" data-act="open-plans" onClick={() => onGo('plans')}>Duyệt đề xuất trong Plans</button></div>}
            </>
          )} />
      )}
      {tab === 'write' && (
        <div className="stack" data-cp="write">
          <label className="small">Website <select value={writeSite} data-field="write-site" onChange={(e) => setWriteSite(Number(e.target.value))}>{sites.map((s) => <option key={s.id} value={s.id}>{s.domain}</option>)}</select></label>
          <ContentExecutionPanel key={writeSite} siteId={writeSite} dataLanguage={language(writeSite)} provider={provider} />
        </div>
      )}
    </div>
  );
}
