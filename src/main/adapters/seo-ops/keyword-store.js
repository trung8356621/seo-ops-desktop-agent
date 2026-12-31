'use strict';

/**
 * Kho từ khóa: the numbers and keywords Planning sees, for every website of the cluster or one of them.
 * Plain calls without a screen, so an Agent can use the same functions later. The counting is done by SEO-OPS
 * (KeywordStoreService), with the rules Planning chooses keywords by; nothing is counted again here.
 *
 * @param {(workflow: string, action: string, method: string, input: object) => Promise<object>} call
 */
const BUCKETS = ['priority', 'open', 'article', 'held', 'duplicate', 'review'];
const PER_PAGE = 50;

class KeywordStore {
  constructor(call) { this.callWf = call; }

  /** Numbers of all websites. `pending` names the websites whose numbers must be worked out with site(). */
  overview() { return this.callWf('keyword-store', 'overview', 'GET', {}); }
  /** Numbers of one website, worked out now when something changed (seconds). */
  site(siteId) { return this.callWf('keyword-store', 'site', 'GET', { site_id: siteId }); }

  /** One page of keywords; `total` counts every match. siteId null = all websites. */
  search({ siteId = null, topic = null, bucket = null, stage = null, reason = null, state = null, q = null, page = 1, perPage = PER_PAGE } = {}) {
    if (bucket && !BUCKETS.includes(bucket)) throw Object.assign(new Error('Nhóm từ khóa không hợp lệ.'), { kind: 'rejected' });
    const given = Object.entries({ site_id: siteId, topic, bucket, stage, reason, state, q }).filter(([, v]) => v !== null && v !== '');
    return this.callWf('keyword-store', 'search', 'GET', { ...Object.fromEntries(given), page: Math.max(1, page), per_page: Math.min(100, Math.max(1, perPage)) });
  }

  show(siteId, keywordId) { return this.callWf('keyword-store', 'show', 'GET', { site_id: siteId, keyword_id: keywordId }); }
  /** The Manager forbids a keyword for a website; it stays so until reopen(). */
  block(siteId, keywordId, note = null) { return this.callWf('quarantine', 'add', 'POST', { site_id: siteId, object_type: 'keyword', ids: [keywordId], block: true, ...(note ? { reason: note } : {}) }); }
  reopen(siteId, keywordId) { return this.callWf('quarantine', 'restore', 'POST', { site_id: siteId, object_type: 'keyword', ids: [keywordId] }); }
}

module.exports = { KeywordStore, BUCKETS };
