import React from 'react';
import { PrepareSettings } from './PrepareSettings';
import { OwnerWorkspace } from './prepare/OwnerWorkspace';

export function PrepareView(props) {
  const { tab, onTabChange, step, onStepChange, siteLabel, life, sites, onSelectSite } = props;
  const allSites = sites || [];
  // Opening a step for one website selects that website (the step views and their gates stay per website).
  const openStep = (id, siteId) => {
    if (siteId != null && onSelectSite) onSelectSite(Number(siteId));
    onStepChange(id);
    onTabChange('settings');
  };
  return (
    <div className="prepare stack" data-view="prepare">
      <div className="row between wrap prepare-heading">
        <div><h1>Prepare</h1><span className="muted">{tab === 'overview'
          ? `Chuẩn bị nền tảng SEO cho toàn bộ ${allSites.length} website của Owner, theo cụm ngành.`
          : `Chuẩn bị nền tảng SEO cho ${siteLabel} theo một quy trình thống nhất.`}</span></div>
        {tab !== 'overview' && <span className={`pill ${life.growthReady ? 'pill-ok' : 'pill-partial'}`}>{life.growthReady ? 'Website Ready' : 'Đang chuẩn bị'}</span>}
      </div>
      <div className="tabs prepare-tabs" role="tablist">
        <button type="button" className={tab === 'overview' ? 'on' : ''} onClick={() => onTabChange('overview')} data-prepare-tab="overview">Tổng quan</button>
        <button type="button" className={tab === 'settings' ? 'on' : ''} onClick={() => onTabChange('settings')} data-prepare-tab="settings">Cài đặt</button>
      </div>
      {tab === 'overview'
        ? <OwnerWorkspace sites={allSites} onOpenStep={openStep} onGo={props.onGo} />
        : <PrepareSettings {...props} activeStep={step} onStepChange={onStepChange} />}
    </div>
  );
}
