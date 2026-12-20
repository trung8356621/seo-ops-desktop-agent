import React from 'react';
import { PrepareSettings } from './PrepareSettings';
import { OwnerWorkspace } from './prepare/OwnerWorkspace';

export function PrepareView(props) {
  const { tab, onTabChange, onStepChange, sites, onSelectSite } = props;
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
          ? `Nền tảng, quyết định định kỳ và tài sản chiến lược của ${allSites.length} website, theo cụm ngành.`
          : 'Mỗi phân hệ cho biết bản đang dùng và việc cần xem. Thiếu điều kiện chỉ hạn chế đúng hành động cần nó.'}</span></div>
      </div>
      <div className="tabs prepare-tabs" role="tablist">
        <button type="button" className={tab === 'overview' ? 'on' : ''} onClick={() => onTabChange('overview')} data-prepare-tab="overview">Tổng quan</button>
        <button type="button" className={tab === 'settings' ? 'on' : ''} onClick={() => onTabChange('settings')} data-prepare-tab="settings">Cài đặt</button>
      </div>
      {tab === 'overview'
        ? <OwnerWorkspace sites={allSites} onOpenStep={openStep} />
        : <PrepareSettings {...props} activeStep={props.step} onStepChange={onStepChange} />}
    </div>
  );
}
