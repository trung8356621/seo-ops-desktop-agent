'use strict';

const { zip } = require('../../core/backup');

function xml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
}

function colName(n) {
  let out = '';
  for (let x = n + 1; x > 0; x = Math.floor((x - 1) / 26)) out = String.fromCharCode(65 + ((x - 1) % 26)) + out;
  return out;
}

function scalar(v) {
  if (v == null) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function objectRows(value) {
  if (Array.isArray(value)) {
    const keys = [...new Set(value.flatMap((v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : ['value'])))];
    return [keys, ...value.map((v) => keys.map((k) => scalar(v && typeof v === 'object' && !Array.isArray(v) ? v[k] : v)))];
  }
  if (value && typeof value === 'object') return [['key', 'value'], ...Object.entries(value).map(([k, v]) => [k, scalar(v)])];
  return [['value'], [scalar(value)]];
}

function sheetXml(rows) {
  const body = rows.map((row, ri) => `<row r="${ri + 1}">${row.map((v, ci) => {
    const ref = `${colName(ci)}${ri + 1}`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(scalar(v))}</t></is></c>`;
  }).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

function safeName(name, used) {
  let base = String(name).replace(/[\\/?*:[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let out = base; let n = 2;
  while (used.has(out)) out = `${base.slice(0, 27)} ${n++}`;
  used.add(out);
  return out;
}

function workbookBuffer(sections, now = new Date()) {
  const used = new Set();
  const sheets = Object.entries(sections).map(([name, value], i) => ({ id: i + 1, name: safeName(name, used), rows: objectRows(value) }));
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s) => `<sheet name="${xml(s.name)}" sheetId="${s.id}" r:id="rId${s.id}"/>`).join('')}</sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s) => `<Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`).join('')}</Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((s) => `<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  const entries = [
    ['[Content_Types].xml', types], ['_rels/.rels', rootRels], ['xl/workbook.xml', workbook], ['xl/_rels/workbook.xml.rels', rels],
    ...sheets.map((s) => [`xl/worksheets/sheet${s.id}.xml`, sheetXml(s.rows)]),
  ].map(([name, data]) => ({ name, data: Buffer.from(data), mtime: now }));
  return zip(entries);
}

function flattenKeywordResults(rows) {
  return rows.map((r) => ({
    batch_no: r.batch_no, provider: r.provider, model: r.model, thinking: r.thinking,
    ref: r.ref, phrase: r.phrase, decision: r.decision, relevance: r.relevance,
    classification: r.skill_mapping && r.skill_mapping.classification,
    industry_zone: r.skill_mapping && r.skill_mapping.industry_zone,
    skill_node_id: r.skill_mapping && r.skill_mapping.skill_node_id,
    catalog_topic_id: r.skill_mapping && r.skill_mapping.catalog_topic_id,
    tag_ids: r.tag_ids || r.range_tag_ids || [], topic_ref: r.topic_ref,
    group_ref: r.group_ref, mapping_source: r.mapping_source, confidence: r.confidence,
    full_result: r,
  }));
}

function sections(payload) {
  return {
    Summary: payload.summary,
    'Industry Context': payload.industry_context,
    'Master Strategy': payload.master_strategy,
    'Skill Catalog': (payload.skill_catalog && payload.skill_catalog.nodes) || payload.skill_catalog,
    'Canonical Tags': (payload.canonical_tags && payload.canonical_tags.tags) || payload.canonical_tags,
    'Semantic Groups': (payload.semantic_groups && payload.semantic_groups.groups) || payload.semantic_groups,
    'Keyword Results': flattenKeywordResults(payload.keyword_results || []),
    'Review Proposals': payload.review_proposals || [],
    'Skill Map Preview': payload.skill_map_preview,
    'Skill Map Official': payload.skill_map_official,
    'Skill Map Metrics': payload.skill_map_metrics,
  };
}

module.exports = { workbookBuffer, sections, objectRows, flattenKeywordResults };
