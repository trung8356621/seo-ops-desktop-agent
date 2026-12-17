import React from 'react';
import { PrepareOverview } from './PrepareOverview';
import { PrepareSettings } from './PrepareSettings';

export function PrepareView(props) {
  const { tab, onTabChange, step, onStepChange, siteLabel, life } = props;
  const openStep = (id) => { onStepChange(id); onTabChange('settings'); };
  return (
    <div className="prepare stack" data-view="prepare">
      <div className="row between wrap prepare-heading">
        <div><h1>Prepare</h1><span className="muted">Chuẩn bị nền tảng SEO cho {siteLabel} theo một quy trình thống nhất.</span></div>
        <span className={`pill ${life.growthReady ? 'pill-ok' : 'pill-partial'}`}>{life.growthReady ? 'Website Ready' : 'Đang chuẩn bị'}</span>
      </div>
      <div className="tabs prepare-tabs" role="tablist">
        <button type="button" className={tab === 'overview' ? 'on' : ''} onClick={() => onTabChange('overview')} data-prepare-tab="overview">Tổng quan</button>
        <button type="button" className={tab === 'settings' ? 'on' : ''} onClick={() => onTabChange('settings')} data-prepare-tab="settings">Cài đặt</button>
      </div>
      {tab === 'overview'
        ? <PrepareOverview siteId={props.siteId} life={life} onOpenStep={openStep} onGo={props.onGo} />
        : <PrepareSettings {...props} activeStep={step} onStepChange={onStepChange} />}
    </div>
  );
}
