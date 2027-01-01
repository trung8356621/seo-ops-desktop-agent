'use strict';

/**
 * The fields of each tool's answer a model may be told, and nothing else: a field SEO-OPS adds later stays on this
 * machine until it is written here. `keys` counts at any depth; `maps` names the fields whose own keys are values
 * (a website, a kind of article). A tool that is not listed sends its summary only.
 *
 * Left out on purpose: internal numbers of people and projects (`writers.id`, `project_id`, `object_id`), titles of
 * plans by other people, and who approved or wrote something.
 */

const SITE = ['site_id', 'domain', 'order', 'state', 'status', 'error'];
const PAGE = ['total', 'page', 'per_page', 'last_page', 'items', 'ordinal', 'id'];
const IMPACT = [
  ...SITE, 'sessions', 'plans', 'items', 'tasks', 'totals', 'blocks_handoff', 'will_block', 'suggestions', 'read_errors', 'source', 'message', 'label', 'code', 'certainty', 'why', 'title', 'text', 'kind', 'phase', 'period_start', 'period_end', 'site_ids',
  'built_on', 'waiting', 'matched_items', 'standalone', 'session_ref', 'plan_ref', 'item_id', 'ref', 'task_id', 'article_id', 'stage', 'layer', 'view', 'step', 'screen',
];

const SENDS = {
  'ui.open': { keys: ['target', 'view', 'module', 'tab', 'screen', 'params', 'site_ids', 'highlight_ids', 'reason'], maps: ['params'] },
  'prepare.audit': { keys: [...SITE, 'checked_at', 'sites', 'layers', 'ref', 'approved_at', 'issues', 'issue_count', 'layer', 'code', 'severity', 'message', 'fix', 'label', 'open', 'view', 'module', 'screen', 'site_ids'], maps: ['layers'] },
  'prepare.readiness.read': { keys: [...SITE, 'checked_at', 'whole_group_ready', 'sites', 'issues', 'step', 'message'] },
  'prepare.impact': { keys: IMPACT },
  'planning.simulate': {
    keys: [
      ...SITE, 'version', 'simulated', 'month', 'prepare', 'ready', 'blocking', 'step', 'capacity', 'articles_per_writer', 'source', 'team_capacity', 'already_assigned', 'total', 'writers', 'name', 'used', 'remaining',
      'mix', 'new', 'rewrite', 'new_percent', 'rewrite_percent', 'weights', 'sites', 'weight', 'target', 'planned', 'available', 'shortage', 'reasons', 'code', 'message', 'severity', 'read_errors', 'basis_ref', 'samples', 'by_kind', 'left_out', 'count', 'label', 'held_by_plans', 'held_duplicate',
      'plan_ref', 'title', 'text', 'kind', 'score', 'items', 'ref', 'duplicates', 'duplicate_count', 'unplaced', 'notes', 'ready_site_count', 'site_count',
    ],
    maps: ['weights', 'by_kind'],
  },
  'planning.ideas.read': { keys: [...SITE, 'total', 'by_site', 'count', 'items', 'ordinal', 'id', 'text', 'source', 'complete'] },
  'planning.ideas.basis': {
    keys: [
      ...SITE, 'basis_ref', 'layers', 'missing', 'unreadable', 'website_direction', 'master_strategy', 'market_research', 'business_facts', 'keyword_foundation', 'ref', 'version', 'approved_at', 'reason', 'direction', 'strategy', 'topics', 'topics_total', 'name', 'goal', 'goals', 'audience', 'audiences',
      'focus', 'content_scope', 'restrictions', 'period_priorities', 'products_services', 'keywords_hint', 'findings', 'findings_total', 'section', 'statement', 'classification', 'confidence', 'facts', 'facts_total', 'value', 'only_when', 'label', 'title', 'about', 'tags',
    ],
  },
  'planning.ideas.propose': { keys: ['saved', 'site', 'store_before', 'store_after', 'left_out', 'name', 'why'] },
  'planning.capacity.read': { keys: ['month', 'usage_available', 'total', 'used', 'remaining', 'writers', 'name', 'capacity'] },
  'planning.session.read': { keys: [...SITE, 'phase', 'session', 'session_ref', 'title', 'period', 'revision', 'approved_at', 'target', 'new', 'rewrite', 'steps', 'label', 'message', 'sites', 'weight', 'planned', 'reason', 'open_sessions', 'prepare', 'ready'] },
  'keywords.overview.read': {
    keys: [
      ...SITE, 'sites', 'lack', 'incomplete', 'total', 'usable', 'unwritten', 'selectable', 'distinct', 'priority', 'waiting_decision', 'to_survey', 'not_for_new_articles', 'reason', 'count', 'later', 'filter', 'evaluation', 'label', 'topics', 'id', 'name', 'open', 'article', 'strategy_version', 'computed_at', 'fewest_first', 'words',
    ],
    maps: ['filter', 'words'],
  },
  'keywords.list.read': { keys: [...SITE, ...PAGE, 'filter', 'keyword', 'stage', 'why', 'evaluation', 'topic', 'article', 'open', 'view', 'module', 'screen', 'params'], maps: ['filter', 'params'] },
  'strategy.topics.read': { keys: [...SITE, 'sites', 'version', 'approved', 'audiences', 'goals', 'focus', 'content_scope', 'restrictions', 'topics', 'id', 'name', 'objective', 'audience', 'goal', 'total'] },
  'strategy.move.impact': { keys: [...IMPACT, 'topic', 'id', 'name', 'to', 'topic_count', 'same_topic', 'objective', 'audience', 'goal', 'impact', 'published_articles', 'count', 'keyword', 'complete', 'notes'] },
  'seo_audit.drafts.read': { keys: [...SITE, ...PAGE, 'counts', 'title', 'keyword', 'type', 'reviewed'], maps: ['counts'] },
  'writing.queue.read': { keys: [...SITE, 'month', 'total', 'complete', 'counts', 'items', 'ordinal', 'id', 'article_id', 'title', 'keyword', 'type', 'staff', 'review_status'], maps: ['counts'] },
};

const ready = new Map(Object.entries(SENDS).map(([id, s]) => [id, { keys: new Set(s.keys), maps: new Set(s.maps || []) }]));

module.exports = { SENDS, fieldsOf: (tool) => ready.get(tool) || null };
