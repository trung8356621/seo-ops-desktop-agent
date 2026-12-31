'use strict';

/**
 * The imported keywords against Search Console, for every website of the research session.
 *
 * The websites come from the session (SEO-OPS puts only websites the key may use in it, and checks each request
 * again). Reads run a few at a time. A website that fails is reported and never costs the others their rows. What
 * reaches the prompt has one size for the whole cluster, whatever the number of websites.
 */

/** Requests in flight at once: production runs php-fpm with few workers. */
const CONCURRENCY = 3;
/** Rows read per website, and rows in the prompt for all websites together. */
const ROWS_PER_SITE = 50;
const PROMPT_ROWS = 120;
/** Failed websites named in one sentence. */
const NAMED = 10;

/**
 * @param {object} o
 * @param {(siteId: number) => Promise<object>} o.read one website's matching queries
 * @param {{site_id: number, domain?: string|null}[]} o.sites
 * @param {() => void} [o.check] throws when the run was stopped
 * @returns {Promise<{site_id: number, domain: string|null, data: object|null, error: Error|null}[]>} in the order of `sites`
 */
async function readSites({ read, sites, check = () => {}, concurrency = CONCURRENCY }) {
  const out = new Array(sites.length);
  let next = 0;
  const worker = async () => {
    while (next < sites.length) {
      check();
      const i = next++;
      const base = { site_id: Number(sites[i].site_id), domain: sites[i].domain || null };
      try { out[i] = { ...base, data: await read(base.site_id), error: null }; } catch (error) { out[i] = { ...base, data: null, error }; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, sites.length)) }, worker));
  check();
  return out;
}

/** Shares the prompt rows: one per website in turn, so no website is dropped because it comes last. */
function shareRows(packets, total = PROMPT_ROWS) {
  const has = packets.map((p) => (p.rows || []).length);
  const take = has.map(() => 0);
  let left = total;
  for (let moved = true; moved && left > 0;) {
    moved = false;
    for (let i = 0; i < has.length && left > 0; i++) if (take[i] < has[i]) { take[i]++; left--; moved = true; }
  }
  return packets.map((p, i) => ({ ...p, rows: (p.rows || []).slice(0, take[i]) }));
}

const nameOf = (s) => s.domain || `website ${s.site_id}`;
function names(sites) {
  const list = sites.slice(0, NAMED).map(nameOf).join(', ');
  return sites.length > NAMED ? `${list} và ${sites.length - NAMED} website khác` : list;
}

/** The step line and, when a website is missing, the sentence people see. */
function resultText(results, terms) {
  const missed = results.filter((r) => r.error);
  const detail = `Đã đối chiếu ${results.length - missed.length}/${results.length} website · ${terms} từ khóa`;
  return { detail: missed.length ? `${detail} · chưa đối chiếu được: ${names(missed)}` : detail, note: missed.length ? `Chưa đối chiếu được từ khóa nhập với Search Console của ${names(missed)}.` : null };
}

module.exports = { CONCURRENCY, ROWS_PER_SITE, PROMPT_ROWS, readSites, shareRows, names, resultText };
