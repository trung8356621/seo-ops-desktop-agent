'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
const mappingV5 = require('../src/main/adapters/seo-ops/foundation-mapping-context');

function memStore() {
  const m = new Map();
  return { load: (k) => m.get(k) || null, save: (k, v) => m.set(k, v) };
}

function makePendingCases(n = 29) {
  return Array.from({ length: n }, (_, i) => {
    const id = 200 + i;
    const candId = 100 + i;
    return {
      id,
      label: i % 2 === 0 ? `May balo anh văn ${i}` : `May túi xách không dệt ${i}`,
      topics: [`site:2:topic:${i + 1}`],
      near_duplicates: [
        { tag_id: candId, label: i % 2 === 0 ? `May balo anh ngữ ${i}` : `May túi xách nhựa dẻo ${i}`, score: 0.91 },
      ],
    };
  });
}

describe('KF-02: Automated Canonical Tag Review', () => {
  it('parseAndValidateTagReviewRecords validates KEEP/MERGE, rejects foreign tag_id and non-candidate into_tag_id', () => {
    const items = [
      { id: 10, label: 'May balo anh văn', near_duplicates: [{ tag_id: 1, label: 'May balo anh ngữ', score: 0.95 }] },
      { id: 11, label: 'May túi xách không dệt', near_duplicates: [{ tag_id: 2, label: 'May túi xách nhựa dẻo', score: 0.89 }] },
    ];
    const okOut = mappingV5.parseAndValidateTagReviewRecords(
      '```manager-task\n' +
      '{"tag_id":10,"decision":"MERGE","into_tag_id":1,"reason":"Cùng khái niệm"}\n' +
      '{"tag_id":11,"decision":"KEEP","reason":"Khác chất liệu"}\n' +
      '```',
      items,
    );
    assert.equal(okOut.invalid.length, 0);
    assert.equal(okOut.missing.length, 0);
    assert.equal(okOut.decisions.length, 2);
    assert.equal(okOut.decisions[0].decision, 'MERGE');
    assert.equal(okOut.decisions[0].into_tag_id, 1);
    assert.equal(okOut.decisions[1].decision, 'KEEP');

    // Reject fabricated into_tag_id (999 not in candidates) and unknown tag_id (888)
    const badOut = mappingV5.parseAndValidateTagReviewRecords(
      '```manager-task\n' +
      '{"tag_id":10,"decision":"MERGE","into_tag_id":999,"reason":"bad target"}\n' +
      '{"tag_id":888,"decision":"KEEP","reason":"foreign"}\n' +
      '```',
      items,
    );
    assert.equal(badOut.invalid.length, 2);
    assert.deepEqual(badOut.missing, [10, 11]);
  });

  it('reviewTags batches all 29 pending cases in 1 Provider call without regenerating Tags', async () => {
    const store = memStore();
    const cases = makePendingCases(29);
    const providerCalls = [];
    const apiCalls = [];
    const f = new Foundation({
      store: () => store,
      call: async (_wf, action, _method, data) => {
        apiCalls.push({ action, data });
        if (action === 'tags-review') return { tags: cases, status: { active_tags: 84, review_required: 29 } };
        if (action === 'overview') return { site_context: { company: 'Hợp Phát', website_type: 'production', industry_context: { industry_context_key: 'bags', name: 'Balo Túi xách' } } };
        if (action === 'tags-resolve-batch') {
          const kept = data.decisions.filter((d) => d.decision === 'keep').length;
          const merged = data.decisions.filter((d) => d.decision === 'merge').length;
          return { kept, merged, failed: [], semantic_scan: [], status: { active_tags: 84 + kept, review_required: 0, ready: true } };
        }
        return {};
      },
      runTask: async (req) => {
        providerCalls.push(req);
        const lines = cases.map((c, idx) => (
          idx % 2 === 0
            ? JSON.stringify({ tag_id: c.id, decision: 'MERGE', into_tag_id: c.near_duplicates[0].tag_id, reason: 'Cùng khái niệm' })
            : JSON.stringify({ tag_id: c.id, decision: 'KEEP', reason: 'Khác chất liệu' })
        ));
        return { conversationId: 'conv-rev-29', text: '```manager-task\n' + lines.join('\n') + '\n```' };
      },
    });

    const report = await f.reviewTags({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(providerCalls.length, 1);
    assert.equal(providerCalls[0].workspaceScope, 'kf-tags-review');
    assert.equal(apiCalls.some((c) => c.action === 'tags-plan' || c.action === 'tags-save'), false);
    assert.equal(report.total, 29);
    assert.equal(report.merged, 15);
    assert.equal(report.kept, 14);
    assert.equal(report.failed, 0);
    assert.equal(report.details.length, 29);
  });

  it('generateTags preserves saved Tags on Agent Review failure and allows separate retry via reviewTags', async () => {
    const store = memStore();
    let pendingCases = [
      { id: 301, label: 'May balo anh văn', topics: ['site:2:topic:1'], near_duplicates: [{ tag_id: 1, label: 'May balo anh ngữ', score: 0.94 }] },
    ];
    let failReview = true;
    let planCalls = 0;
    let saveCalls = 0;
    const f = new Foundation({
      store: () => store,
      call: async (_wf, action, _method, data) => {
        if (action === 'status') return { run_ref: 'fnd_run_1' };
        if (action === 'tags-scan') return { quality: { processed: 10, total: 10 }, case_study: { matched: 0, proposed: 0 } };
        if (action === 'tags-plan') {
          planCalls += 1;
          return { mode: 'missing', catalog_topics: [{ id: 'ct1', name: 'Balo anh văn' }], website_topics: [], status: { active_tags: 19 } };
        }
        if (action === 'tags-save') {
          saveCalls += 1;
          return { created: 65, reused_exact: 10, reused: 9, review: 1, relations: 84, rejected: [], semantic_scan: [], status: { active_tags: 84, review_required: 1 } };
        }
        if (action === 'tags-review') return { tags: pendingCases, status: { active_tags: 84, review_required: pendingCases.length } };
        if (action === 'overview') return { site_context: { company: 'HP', industry_context: { industry_context_key: 'bags' } } };
        if (action === 'tags-resolve-batch') {
          pendingCases = [];
          return { kept: 0, merged: data.decisions.length, failed: [], semantic_scan: [], status: { active_tags: 84, review_required: 0, ready: true } };
        }
        return {};
      },
      runTask: async (req) => {
        if (req.kind === 'foundation.tags.generate') {
          return { conversationId: 'conv-gen', text: '```manager-task\n{"label":"May balo anh văn","topics":["ct1"]}\n```' };
        }
        if (failReview) throw new Error('Provider timeout during review');
        return { conversationId: 'conv-rev', text: '```manager-task\n{"tag_id":301,"decision":"MERGE","into_tag_id":1,"reason":"Đồng nghĩa"}\n```' };
      },
    });

    const genRes = await f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(saveCalls, 1);
    assert.equal(genRes.saved.created, 65);
    assert.equal(genRes.review_report, null);
    assert.match(genRes.review_error, /Provider timeout during review/);
    assert.equal(pendingCases.length, 1);

    // Retry Review separately: must NOT call tags-plan or tags-save again
    failReview = false;
    const retryRes = await f.reviewTags({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(planCalls, 1);
    assert.equal(saveCalls, 1);
    assert.equal(retryRes.merged, 1);
    assert.equal(pendingCases.length, 0);
  });

  it('site isolation: tags-review task states are isolated per siteId', async () => {
    const store = memStore();
    const f = new Foundation({
      store: () => store,
      call: async (_wf, action) => (action === 'tags-review' ? { tags: [], status: {} } : {}),
      runTask: async () => ({ text: '' }),
    });
    f.setTaskState('tags-review', 2, { status: 'failed', error: 'Site 2 review error' });
    await f.reviewTags({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(f.taskStatus({ siteId: 2, kind: 'tags-review' }).status, 'failed');
    assert.equal(f.taskStatus({ siteId: 3, kind: 'tags-review' }).status, 'done');
  });

  it('CanonicalTags UI exposes one unified primary action button orchestrating all 5 states', () => {
    const fndView = fs.readFileSync(path.join(__dirname, '../src/renderer/views/FoundationView.jsx'), 'utf8');
    assert.match(fndView, /data-act="fnd-tags-action"/);
    assert.doesNotMatch(fndView, /data-act="fnd-tags-generate"/);
    assert.doesNotMatch(fndView, /data-act="fnd-tags-regenerate"/);
    assert.doesNotMatch(fndView, /data-act="fnd-tags-review-run"/);
    assert.doesNotMatch(fndView, /data-act="fnd-tags-review-retry"/);
    assert.match(fndView, /Generate Tags & Review/);
    assert.match(fndView, /Chạy Agent Review/);
    assert.match(fndView, /Retry Agent Review/);
    assert.match(fndView, /Retry Generate Tags/);
    assert.match(fndView, /Rà soát lại Canonical Tags/);
  });
});
