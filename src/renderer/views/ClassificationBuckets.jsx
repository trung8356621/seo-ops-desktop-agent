import React from 'react';
import { classificationBucketsModel } from '../../shared/classification-buckets.js';

const REASON = {
  metrics_unavailable: 'Skill metrics chưa tải được',
  no_current_run: 'run hiện tại chưa có assessment',
  classification_missing: 'server chưa trả classification cho run hiện tại',
};

/** Shared below every site-scoped SEO Skill Map Radar. Never adds axes to the Radar. */
export function ClassificationBuckets({ metrics, scope = 'skill-map' }) {
  const m = classificationBucketsModel(metrics);
  return (
    <div className="card stack small" data-fnd="classification-buckets" data-buckets-scope={scope} data-available={m.available ? '1' : '0'}>
      <b>Keyword Classification · run hiện tại{m.available ? '' : ` · chưa có dữ liệu (${REASON[m.reason] || m.reason})`}</b>
      <div className="row wrap gap">
        {m.buckets.map((b) => (
          <div key={b.key} className="small" data-stat={b.label} data-bucket={b.key}>
            <div className="muted">{b.label}</div>
            <div>
              <b>{b.display}</b>
              <span className="muted"> · {b.percent != null ? `${b.percent}% · ` : ''}{b.hint}</span>
            </div>
          </div>
        ))}
        {m.available && (
          <div className="small" data-stat="Denominator">
            <div className="muted">Denominator</div>
            <div><b>{m.denominators.topic ?? '—'}</b><span className="muted"> · Topic: evaluated (không gồm Pending/chưa đánh giá/cách ly) · Skill: {m.denominators.skill ?? '—'}</span></div>
          </div>
        )}
      </div>
    </div>
  );
}
