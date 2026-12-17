import React, { useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { IndustryView } from './IndustryView';
import { WebsiteStrategyView } from './WebsiteStrategyView';
import { MasterStrategyView } from './MasterStrategyView';
import { FoundationView } from './FoundationView';

const STEPS = [
  { id: 'industry', number: 1, title: 'Industry Context', description: 'Bối cảnh ngành và Skill Catalog dùng chung.' },
  { id: 'website-strategy', number: 2, title: 'Định hướng website', description: 'Vai trò, mục tiêu và tỷ trọng cho nhóm website.' },
  { id: 'master-strategy', number: 3, title: 'Master Strategy', description: 'Chiến lược, vòng đời và chủ đề nội dung.' },
  { id: 'foundation', number: 4, title: 'Keyword Foundation', description: 'Khảo sát, review, Apply và Verify nền từ khóa.' },
];

const allowed = (life, id) => life.phase === 'unknown' || id === 'industry' || id === 'website-strategy' || (id === 'master-strategy' ? life.access?.['master-strategy'] !== false : life.foundationUnlocked);
const ready = (life, id, directionReady) => id === 'industry' ? life.industryReady : id === 'website-strategy' ? directionReady : id === 'master-strategy' ? life.strategyReady : id === 'foundation' ? life.growthReady : false;

export function PrepareSettings({ activeStep, onStepChange, siteId, dataLanguage, provider, providers, siteLabel, life, resourceCount, onLifecycleChanged, onGo }) {
  const [direction, setDirection] = useState({ ready: false, total: 0, confirmed: 0, pending: [] });

  useEffect(() => {
    if (!STEPS.some((step) => step.id === activeStep)) onStepChange('industry');
  }, [activeStep, onStepChange]);

  useEffect(() => {
    let cancelled = false;
    unwrap(api.industry.summary()).then((summary) => {
      if (cancelled) return;
      const sites = Array.isArray(summary?.sites) ? summary.sites : [];
      const cluster = summary?.cluster_direction || {};
      const pending = Array.isArray(cluster.pending_sites) ? cluster.pending_sites : sites.filter((site) => site.direction_status !== 'confirmed' || site.criteria_status !== 'confirmed');
      setDirection({
        ready: cluster.ready === true || (sites.length > 0 && pending.length === 0),
        total: Number(cluster.total_sites ?? sites.length),
        confirmed: Number(cluster.confirmed_count ?? Math.max(0, sites.length - pending.length)),
        pending,
      });
    }).catch(() => {
      if (!cancelled) setDirection({ ready: false, total: 0, confirmed: 0, pending: [] });
    });
    return () => { cancelled = true; };
  }, [life.phase]);

  const childGo = (target) => {
    if (STEPS.some((step) => step.id === target)) onStepChange(target);
    else onGo(target);
  };

  return (
    <div className="prepare-settings stack" data-prepare-settings="1">
      <div className="prepare-workflow">
        {STEPS.map((step) => {
          const canOpen = allowed(life, step.id);
          const legacyStrategy = step.id === 'master-strategy' && life.strategyReady && !direction.ready;
          const isReady = legacyStrategy ? false : ready(life, step.id, direction.ready);
          const isActive = activeStep === step.id;
          return (
            <button key={step.id} type="button" className={`${isActive ? 'active' : ''} ${isReady ? 'done' : ''}`} disabled={!canOpen} onClick={() => onStepChange(step.id)} data-prepare-step={step.id}>
              <span>{isReady ? '✓' : step.number}</span><div><b>Bước {step.number} — {step.title}</b><small>{step.id === 'website-strategy' && direction.total ? `${direction.confirmed}/${direction.total} website đã xác nhận` : step.description}</small></div><em>{legacyStrategy ? 'CẦN CẬP NHẬT' : isReady ? 'PASS' : canOpen ? 'PENDING' : 'BLOCKED'}</em>
            </button>
          );
        })}
      </div>

      {!direction.ready && direction.total > 0 && (
        <div className="banner warn small" data-prepare-direction-pending="1">
          <b>Định hướng toàn cụm: {direction.confirmed}/{direction.total} website đã xác nhận.</b>
          <div>Chưa thể Generate Master Strategy mới. Còn cần xác nhận: {direction.pending.map((site) => `${site.domain || site.site_id} (${site.direction_status || 'pending'} / ${site.criteria_status || 'pending'})`).join(', ')}.</div>
        </div>
      )}

      <div className="prepare-step-detail" data-prepare-step-detail={activeStep}>
        {activeStep === 'industry' && <IndustryView siteId={null} dataLanguage="all" provider={provider} providers={providers} siteLabel="Phạm vi Manager (global)" resourceCount={resourceCount} onGo={childGo} onLifecycleChanged={onLifecycleChanged} />}
        {activeStep === 'website-strategy' && <WebsiteStrategyView dataLanguage="all" provider={provider} onGo={childGo} />}
        {activeStep === 'master-strategy' && siteId && <MasterStrategyView siteId={siteId} dataLanguage={dataLanguage} provider={provider} providers={providers} siteLabel={siteLabel} onGo={childGo} onLifecycleChanged={onLifecycleChanged} />}
        {activeStep === 'foundation' && siteId && <FoundationView siteId={siteId} dataLanguage={dataLanguage} provider={provider} providers={providers} siteLabel={siteLabel} onGo={childGo} onUnlocked={onLifecycleChanged} />}
        {(activeStep === 'master-strategy' || activeStep === 'foundation') && !siteId && <div className="card muted">Chọn website để mở chi tiết bước này.</div>}
      </div>
    </div>
  );
}
