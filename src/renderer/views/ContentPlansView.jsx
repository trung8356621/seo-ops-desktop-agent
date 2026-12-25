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
export function ContentPlansView({ initialTab = 'plans', initialTarget = null, siteId, resources, provider, onGo, onGoPrepare }) {
  const [tab, setTab] = useState(initialTab);
  const sites = useMemo(() => (resources || []).map((r) => ({ id: r.id, domain: r.domain || r.label })), [resources]);
  const language = useMemo(() => languageOf(resources), [resources]);
  const [target, setTarget] = useState(initialTarget); // the articles just handed over: { projectIds, month }
  return (
    <div className="stack" data-view="content-plans">
      <div className="tabs" data-cp="tabs">{TABS.map(([k, label]) => <button key={k} className={tab === k ? 'on' : ''} data-tab={k} onClick={() => { setTarget(null); setTab(k); }}>{label}</button>)}</div>
      {tab === 'plans' && (
        <StandalonePlansTab transport={planningTransport} sites={sites} provider={provider} language={language} onOpenProjects={(projectIds, month) => { setTarget({ projectIds, month }); setTab('write'); }} onGoPrepare={onGoPrepare}
          renderCreate={({ onCreated }) => (
            <>
              <CreatePlanForm sites={sites} language={language} initialSite={siteId || (sites[0] && sites[0].id)} onCreated={onCreated} onGo={onGo} />
              {onGo && <div className="row small"><span className="muted">Hoặc để Agent đề xuất bài cần viết:</span><button className="link" data-act="ask-agent" onClick={() => onGo('agent')}>Hỏi Agent</button><button className="link" data-act="open-plans" onClick={() => onGo('plans')}>Duyệt đề xuất trong Plans</button></div>}
            </>
          )} />
      )}
      {tab === 'write' && (
        <div className="stack" data-cp="write">
          <ContentExecutionPanel key={target ? 'target' : 'all'} sites={sites} language={language} provider={provider} initialSite={siteId || null} target={target} />
        </div>
      )}
    </div>
  );
}
