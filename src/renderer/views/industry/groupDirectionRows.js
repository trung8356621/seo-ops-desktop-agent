import {
  criteriaWeightSum,
  emptyCriteria,
  isCriteriaComplete,
  normalizeCriteria,
} from '../../../shared/website-strategy.js';

function sameCriteria(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Server rows → UI rows: numeric site ids, primary domain (seo_is_main) first, server order otherwise. */
export function directionRows(sites) {
  const rows = (Array.isArray(sites) ? sites : []).map((s, i) => {
    const draftCriteria = normalizeCriteria(s.criteria_draft);
    const confirmedCriteria = normalizeCriteria(s.criteria);
    const criteria = draftCriteria || confirmedCriteria || emptyCriteria();
    const hasCriteria = !!(draftCriteria || confirmedCriteria);
    const dirConfirmed = !!s.direction_confirmed_at && (!s.direction_draft || s.direction_draft === s.direction);
    const critConfirmed = hasCriteria ? (!!confirmedCriteria && (!draftCriteria || sameCriteria(draftCriteria, confirmedCriteria))) : true;
    return {
      site_id: Number(s.site_id),
      domain: s.domain || `Website #${s.site_id}`,
      is_primary_domain: s.is_primary_domain === true,
      direction: String(s.direction_draft || s.direction || ''),
      // Text in effect (confirmed), kept apart from the proposal being edited.
      confirmed_direction: s.direction_confirmed_at ? String(s.direction || '') : '',
      confirmed_at: s.direction_confirmed_at || null,
      criteria,
      has_criteria: hasCriteria,
      confirmed: dirConfirmed && critConfirmed && isCriteriaComplete(criteria),
      // Version in effect + impact review against the current approved research (never an invalidation).
      lifecycle: s.direction_lifecycle || null,
      period_priorities: Array.isArray(s.period_priorities) ? s.period_priorities : ((s.direction_lifecycle && s.direction_lifecycle.active && s.direction_lifecycle.active.period_priorities) || []),
      depends_on_gaps: Array.isArray(s.depends_on_gaps) ? s.depends_on_gaps : ((s.direction_lifecycle && s.direction_lifecycle.active && s.direction_lifecycle.active.depends_on_gaps) || []),
      order: i,
    };
  });
  return rows.sort((a, b) => (Number(b.is_primary_domain) - Number(a.is_primary_domain)) || (a.order - b.order));
}

export function rowWeightSum(row) {
  return criteriaWeightSum(row && row.criteria);
}

export function isRowValid(row) {
  return !!(row && String(row.direction || '').trim() && isCriteriaComplete(row.criteria));
}
