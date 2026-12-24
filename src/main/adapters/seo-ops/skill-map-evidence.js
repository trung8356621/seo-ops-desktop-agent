'use strict';

/**
 * What the Agent reads before it proposes how to widen the Skill Map of one website: a compact view of data SEO-OPS
 * already holds (coverage metrics, applied structure, Topical Map, Google demand, active Master Strategy). Read only.
 */
const TOPICS = 60;
const TAGS = 60;
const NAMES = 12;

const n = (v) => Number(v) || 0;
const key = (s) => String(s || '').normalize('NFC').trim().toLowerCase();

function buildSkillMapEvidence({ metrics, structure, strategy }) {
  const cov = new Map((((metrics || {}).node_coverage || {}).nodes || []).map((x) => [String(x.node_id), x]));
  const demand = (metrics && metrics.search_demand) || null;
  const byTopic = new Map(((demand && demand.topics) || []).map((t) => [String(t.id), t]));
  const s = structure && structure.available ? structure : {};
  const mapTopics = new Map((((s.topical_map || {}).topics) || []).map((t) => [String(t.id), t]));
  const tags = new Map();
  const structureNodes = new Map((s.nodes || []).map((x) => [String(x.node_id), x]));
  const ids = [...new Set([...cov.keys(), ...structureNodes.keys()])];
  const groups = ids.map((id) => {
    const c = cov.get(id) || {};
    const node = structureNodes.get(id) || {};
    const topics = (node.catalog_topics || []).filter((t) => (t.status || 'active') === 'active');
    for (const t of topics) {
      for (const g of t.tags || []) {
        const e = tags.get(String(g.tag_id)) || { name: g.label || String(g.tag_id), keywords: 0, knowledge: t.name };
        e.keywords = Math.max(e.keywords, n(g.keywords));
        tags.set(String(g.tag_id), e);
      }
    }
    const sorted = topics.slice().sort((a, b) => n(b.keywords) - n(a.keywords));
    return {
      id, name: c.name || node.name || id, in_strategy: c.status !== 'out_of_scope',
      covered: c.numerator != null ? n(c.numerator) : null, total: c.denominator != null ? n(c.denominator) : null,
      keywords: n(c.keywords != null ? c.keywords : node.keywords),
      strongest: sorted.filter((t) => n(t.keywords) > 2).slice(0, 5).map((t) => ({ name: t.name, keywords: n(t.keywords) })),
      thin: sorted.filter((t) => n(t.keywords) > 0 && n(t.keywords) <= 2).slice(0, NAMES).map((t) => t.name),
      without_keyword: sorted.filter((t) => !n(t.keywords)).slice(0, NAMES).map((t) => t.name),
    };
  });
  const websiteTopics = (s.website_topics || []).filter((t) => t.id != null).sort((a, b) => n(b.keywords) - n(a.keywords)).map((t) => {
    const m = mapTopics.get(String(t.id)) || {};
    const d = byTopic.get(String(t.id));
    return {
      name: t.name, keywords: n(t.keywords),
      ...(m.article_count != null ? { articles: n(m.article_count) } : {}),
      ...((m.tags || []).length ? { tags: m.tags.slice(0, 4).map((g) => g.name) } : {}),
      ...(d ? { impressions: n(d.impressions), clicks: n(d.clicks) } : {}),
    };
  });
  const directions = ((((strategy || {}).active || {}).body || {}).directions || []).filter((d) => d && d.name);
  const inScope = groups.filter((g) => g.in_strategy && g.total);
  return {
    coverage: { covered: inScope.reduce((a, g) => a + n(g.covered), 0), total: inScope.reduce((a, g) => a + g.total, 0), knowledge_groups_outside_strategy: groups.filter((g) => !g.in_strategy).length },
    knowledge_groups: groups,
    website_topics: { total: websiteTopics.length, items: websiteTopics.slice(0, TOPICS) },
    tags: { total: tags.size, items: [...tags.values()].sort((a, b) => b.keywords - a.keywords).slice(0, TAGS) },
    search_demand: demand
      ? { source: 'Google Search Console', days: demand.days, searches_without_keyword: (demand.uncovered || []).map((q) => ({ query: q.query, impressions: n(q.impressions), clicks: n(q.clicks), position: q.position })) }
      : { available: false, note: 'Google data was not read: do not state any search figure.' },
    master_strategy: directions.map((d) => ({ name: d.name, status: d.status || 'active', goal: String(d.goal || '').slice(0, 300), content_scope: String(d.content_scope || '').slice(0, 300) })),
  };
}

/** Rules of an expansion proposal. */
const EXPANSION_RULES = [
  'mode propose_additions: skill_map is the current state of this website. Propose 1 to 5 additions that this data supports, strongest first. Return an empty `directions` list and say why in `none_reason` when nothing is justified; never fill up a number.',
  'Each addition has `expansion`: "widen" adds a knowledge group or theme the website does not work on yet (a group with in_strategy false, a discovery or breakout theme, searches without a keyword); "deepen" goes further into one Topic that already works, named exactly in `parent_topic` as in skill_map.website_topics or skill_map.master_strategy.',
  'Coverage at 100% only means each catalog topic has a keyword. Look for depth too: groups with thin topics, Topics with many impressions and few articles, tags with many keywords but no Topic of their own.',
  '`reason` names the figures it rests on, copied from skill_map (keywords, articles, impressions, coverage). Use no figure that is not there. Queries in search_demand have no accents: write proper Vietnamese. The Owner reads this text: at most three plain sentences, no field name (skill_map, website_topics, thin, …), no reference id.',
  '`keywords_hint`: 5 to 12 real search phrases in Vietnamese for the addition. `content_scope` says where it ends, so it does not overlap existing Topics or sibling websites.',
  'skill_map.master_strategy is the approved topic registry. Propose only what it does not cover; never rename, merge, replace or pause an existing topic.',
  'Do not ask for a new keyword survey, a new Skill Catalog or a new taxonomy: the additions go into the running strategy.',
];

const EXPANSION_LABEL = { widen: 'Mở rộng nhóm kiến thức', deepen: 'Đào sâu Topic' };

/** One proposed addition checked against the evidence; null when it cannot be used. The figures line is ours, not the Agent's. */
function checkAddition(raw, direction, evidence) {
  if (!direction.content_ideas.length) return null;
  const same = (list) => (list || []).find((t) => key(t.name) === key(raw.parent_topic));
  const topic = evidence ? same(evidence.website_topics.items) : null;
  const parent = topic || (evidence ? same(evidence.master_strategy) : null);
  if (evidence && (evidence.master_strategy || []).some((d) => key(d.name) === key(direction.name))) return null;
  const kind = raw.expansion === 'deepen' && (parent || !evidence) && raw.parent_topic ? 'deepen' : 'widen';
  const groups = evidence ? evidence.knowledge_groups.filter((g) => direction.skill_node_ids.includes(g.id)) : [];
  const fmt = (v) => n(v).toLocaleString('vi-VN');
  const facts = [
    topic ? `Topic “${topic.name}” có ${fmt(topic.keywords)} từ khóa${topic.articles != null ? `, ${fmt(topic.articles)} bài` : ''}${topic.impressions ? `, ${fmt(topic.impressions)} lượt hiển thị Google` : ''}` : '',
    ...groups.slice(0, 3).map((g) => (g.in_strategy ? `nhóm “${g.name}” phủ ${fmt(g.covered)}/${fmt(g.total)} chủ đề, ${fmt(g.keywords)} từ khóa` : `nhóm “${g.name}” chưa nằm trong chiến lược`)),
  ].filter(Boolean);
  return {
    ...direction,
    focus: kind === 'deepen' ? `${EXPANSION_LABEL.deepen}: ${parent ? parent.name : String(raw.parent_topic)}` : `${EXPANSION_LABEL.widen}${groups.length ? `: ${groups.map((g) => g.name).slice(0, 2).join(', ')}` : ''}`,
    keywords_hint: (Array.isArray(raw.keywords_hint) ? raw.keywords_hint : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 12),
    reason: `${direction.reason}${facts.length ? `${direction.reason ? '\n' : ''}Số liệu hiện có: ${facts.join('; ')}.` : ''}`,
  };
}

module.exports = { buildSkillMapEvidence, checkAddition, EXPANSION_RULES };
