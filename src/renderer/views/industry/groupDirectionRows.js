/** Server rows → UI rows: numeric site ids, primary domain (seo_is_main) first, server order otherwise. */
export function directionRows(sites) {
  const rows = (Array.isArray(sites) ? sites : []).map((s, i) => ({
    site_id: Number(s.site_id),
    domain: s.domain || `Website #${s.site_id}`,
    is_primary_domain: s.is_primary_domain === true,
    direction: String(s.direction_draft || s.direction || ''),
    confirmed: !!s.direction_confirmed_at && (!s.direction_draft || s.direction_draft === s.direction),
    order: i,
  }));
  return rows.sort((a, b) => (Number(b.is_primary_domain) - Number(a.is_primary_domain)) || (a.order - b.order));
}
