'use strict';

/**
 * Which tools can supply the data a finding lacks, and what is really on hand from each. Pure; no list of its own:
 *   - what a tool provides: the SEO tool catalogue (skill-ecosystem/seo-tool-catalog.js) by capability;
 *   - which exports Desktop can import and as what: the import profiles (seo-data/profiles.js);
 *   - which services SEO-OPS can call and whether they are connected: the server's API Connections rows.
 *
 * A tool appears for a capability only when its data can get in: an API connection, an export file, or a document the
 * user attaches. A connection is never evidence: `evidence` counts data this session has, `files` counts imported
 * files the report has not used yet (they join the next research run).
 */

const C = require('./contract');
const T = require('./tools');
const { SUGGESTED_TOOLS } = require('../skill-ecosystem/seo-tool-catalog');
const { DATASET_TYPES, VENDORS } = require('../seo-data/profiles');
const { tagState } = require('./api-evidence');

/** Provider ids of the server that name the same product differently. */
const SAME = Object.freeze({ google_search_console: 'google.search-console-api' });
const idOf = (provider) => SAME[provider] || String(provider).replace(/_/g, '-');
/** Any other tool's CSV/JSON goes in through the generic profile, which the user maps by hand. */
const GENERIC = VENDORS.find((v) => v.id === 'generic');
const VENDOR_OF = new Map(VENDORS.filter((v) => v.catalog_tool).map((v) => [v.catalog_tool, v]));
const TOOL_OF = new Map(VENDORS.filter((v) => v.catalog_tool).map((v) => [v.id, v.catalog_tool]));
const FILE = 'file';
const CATALOG = new Map(SUGGESTED_TOOLS.map((t) => [t.id, t]));
/** The capabilities a finding can lack, in the order of the tools screen. */
const CAPS = T.BAR.filter((k) => !['web_search', 'web_fetch'].includes(k));

const typesFor = (vendor, cap) => (vendor ? vendor.types.filter((t) => (T.IMPORT_TYPES[cap] || []).includes(t)) : []);
const typeInfo = (id) => { const t = DATASET_TYPES[id]; return { id, label: t.label, description: t.description, required: t.required.map((f) => (t.fields[f] ? t.fields[f].synonyms[0] : f)) }; };

function evidenceSources({ tools = null, toolsError = null, serp = [], trends = [], imports = [], files = [] } = {}) {
  const out = new Map();
  const by = {};
  const tool = (id, name) => {
    if (!out.has(id)) {
      const c = CATALOG.get(id) || {};
      out.set(id, { id, name: c.name || name || id, homepage: c.homepage || null, cost: c.cost || null, description: c.description || null, limitations: c.limitations || [], connection: null, import: null, document: false, capabilities: [], evidence: {}, files: {} });
    }
    return out.get(id);
  };
  const add = (cap, t) => { if (!by[cap].includes(t.id)) by[cap].push(t.id); if (!t.capabilities.includes(cap)) t.capabilities.push(cap); return t; };
  const importWith = (t, vendor, types) => {
    const known = t.import ? t.import.types : [];
    t.import = { vendor: vendor.id, types: [...known, ...types.filter((x) => !known.some((k) => k.id === x)).map(typeInfo)] };
  };

  for (const cap of CAPS) {
    by[cap] = [];
    // 1. Services SEO-OPS has an adapter for, connected or not.
    for (const row of (tools && tools.tools) || []) {
      const tag = tagState(row, cap);
      if (!(row.capabilities || []).includes(cap) && !tag) continue;
      const t = add(cap, tool(idOf(row.provider), row.label));
      t.connection = { configured: !!row.configured, active: !!row.active, label: row.status_label || null, usage: row.usage_label || null, path: row.config_path || null };
      if (tag) t.connection.tags = { ...(t.connection.tags || {}), [cap]: { state: tag.state, error: tag.last_error || null } };
    }
    // 2. Catalogue products that declare this data and whose data can get in as a file or a document.
    const want = (C.CAPABILITIES[cap] || {}).desktop || [];
    for (const c of SUGGESTED_TOOLS) {
      if (!c.provides.some((p) => want.includes(p.capability))) continue;
      const own = VENDOR_OF.get(c.id);
      // Without an export profile of its own, only the plain export for that data is promised (first in the list).
      const types = own ? typesFor(own, cap) : typesFor(GENERIC, cap).slice(0, 1);
      if (types.length) importWith(add(cap, tool(c.id)), own || GENERIC, types);
      else if (!own && !(T.IMPORT_TYPES[cap] || []).length) add(cap, tool(c.id)).document = true;
    }
    // 3. A file from anywhere else.
    const any = typesFor(GENERIC, cap);
    if (any.length) importWith(add(cap, tool(FILE, 'File dữ liệu khác')), GENERIC, any);
  }

  const count = (bag, cap, id, name) => { if (!by[cap]) return; const t = add(cap, tool(id, name)); t[bag][cap] = (t[bag][cap] || 0) + 1; };
  const providerOf = (e) => idOf((e && e.provenance && e.provenance.provider) || 'serpapi');
  for (const e of serp) count('evidence', 'serp_snapshot', providerOf(e));
  for (const e of trends) count('evidence', 'trend_tool', providerOf(e));
  const used = new Set();
  const each = (bag, d) => { for (const cap of CAPS) if ((T.IMPORT_TYPES[cap] || []).includes(d.dataset_type)) count(bag, cap, TOOL_OF.get(d.vendor) || FILE); };
  for (const d of imports) { each('evidence', d); if (d.dataset_id) used.add(String(d.dataset_id)); }
  for (const d of files) if (d.eligible !== false && !used.has(String(d.id))) each('files', d);

  return { tools: [...out.values()], by_capability: by, unknown: !!toolsError };
}

module.exports = { evidenceSources };
