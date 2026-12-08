'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderRoute, renderTypedData, renderEvidence, toMarkdown } = require('../src/main/core/output');
const { formatValue, cell } = require('../src/main/core/output/format');
const { SEO_OPS_OUTPUT_LABELS } = require('../src/main/seoops/output-labels');

test('formatValue: objects, arrays and scalars never render as [object Object]', () => {
  assert.equal(formatValue({ text: 'túi vải' }), 'túi vải');
  assert.equal(formatValue({ vi: 'Màng bopp', en: 'BOPP film' }), 'vi: Màng bopp, en: BOPP film');
  assert.equal(formatValue({ topic_ref: 'topic:3' }), 'topic:3');
  assert.equal(formatValue([{ name: 'a' }, { name: 'b' }]), 'a, b');
  assert.equal(formatValue([1, 2, 3, 4, 5, 6, 7, 8], { maxItems: 3 }), '1, 2, 3 (+5)');
  assert.equal(formatValue(null), '—');
  assert.equal(formatValue(true, { yes: 'có' }), 'có');
  assert.equal(formatValue(16.6667), '16.67');
  assert.equal(cell('a|b\nc'), 'a\\|b c');
  for (const v of [{}, { nested: { deep: { deeper: 1 } } }, [{}], [[1, 2]]]) assert.ok(!formatValue(v).includes('[object Object]'));
});

test('typed data: heading, facts, table with refs last, pagination and incomplete warning', () => {
  const { blocks, refs } = renderTypedData({
    schema: 'agent.typed-data.v1', capability: 'biz.keyword.clusters', state: 'ok',
    summary: { group_count: 74, unassigned_keywords: 176, links: { a: 'http://x' } },
    datasets: [{ type: 'keyword_group', total: 74, truncated: true, pagination: { complete: false, next_offset: 10 },
      items: [{ ref: 'keyword_group:1', name: { label: 'túi vải' }, member_count: 4, ui_href: 'http://x/1' }] }],
  }, SEO_OPS_OUTPUT_LABELS);
  assert.deepEqual(blocks.map((b) => b.type), ['heading', 'facts', 'table', 'text', 'warning', 'text']);
  assert.equal(blocks[0].text, 'Nhóm từ khóa');
  assert.deepEqual(blocks[1].items.map((f) => f.label), ['Số nhóm', 'Từ khóa chưa thuộc nhóm']);
  const table = blocks[2];
  assert.deepEqual(table.columns.map((c) => c.key), ['name', 'member_count', 'ref'], 'links skipped, ref last');
  assert.deepEqual(table.rows[0], ['túi vải', '4', 'keyword_group:1']);
  assert.equal(table.complete, false);
  assert.match(blocks[3].text, /1\/74/);
  assert.deepEqual(refs, [{ ref: 'keyword_group:1', label: 'túi vải' }]);
});

test('typed data: non-ok states explain themselves (empty is not silent, not_synced is not zero)', () => {
  const empty = renderTypedData({ capability: 'content_projects.read', state: 'empty', datasets: [{ type: 'content_project', items: [], total: 0 }] }, SEO_OPS_OUTPUT_LABELS);
  assert.ok(toMarkdown(empty.blocks).includes('Không có bản ghi phù hợp'));
  const ns = renderTypedData({ capability: 'biz.link.broken', state: 'not_synced', datasets: [] }, SEO_OPS_OUTPUT_LABELS);
  assert.equal(ns.blocks[1].type, 'warning');
  assert.match(ns.blocks[1].text, /không phải bằng 0/);
  const why = renderTypedData({ capability: 'content_projects.read', state: 'empty', explanations: ['Website chưa có Content Project nào.'], datasets: [] }, SEO_OPS_OUTPUT_LABELS);
  assert.ok(toMarkdown(why.blocks).includes('Website chưa có Content Project nào.'));
});

test('evidence sources: summary facts and every record list become tables with their own totals', () => {
  const { blocks } = renderEvidence({ sources: [{ name: 'articles', status: 'ok', data: {
    schema: 'seo.access.articles.v2', site_ref: 'site:5', total: 255,
    summary: { status_counts: { published: 250, draft: 5 } },
    pagination: { total: 255, limit: 10, offset: 0, complete: false, next_offset: 10 },
    articles: [{ article_ref: 'article:1', title: 'A', status: 'published', seo_score: 17 }],
  } }], warnings: ['partial'] }, SEO_OPS_OUTPUT_LABELS);
  const md = toMarkdown(blocks);
  assert.ok(md.includes('Theo trạng thái · Published: 250'), md);
  assert.ok(md.includes('Tổng: 255'));
  assert.ok(md.includes('| A | published | 17 | article:1 |'), md);
  assert.ok(md.includes('Hiển thị 1/255'));
  assert.ok(md.includes('⚠ partial'));
});

test('renderRoute: typed payload first; evidence only when typed data has no datasets; limitations as warnings', () => {
  const typed = { context: { direct_response: { message: 'prose', data: { capability: 'biz.topic.gaps', state: 'ok', datasets: [{ type: 'topic', items: [{ name: 't' }], total: 1 }] } }, evidence: { sources: [{ name: 'keywords', data: { topics: [{ name: 'x' }] } }] }, limitations: ['note'] } };
  const r = renderRoute(typed, SEO_OPS_OUTPUT_LABELS);
  assert.ok(!r.markdown.includes('prose'));
  assert.ok(!r.markdown.includes('| x |'), 'evidence not duplicated when typed datasets exist');
  assert.ok(r.markdown.includes('⚠ note'));
  assert.equal(r.hasData, true);
  const ev = renderRoute({ context: { direct_response: { message: 'prose' }, evidence: typed.context.evidence } }, SEO_OPS_OUTPUT_LABELS);
  assert.ok(ev.markdown.includes('| x |'));
});

test('site totals (biz.site.counts): every requested aggregate as facts — no list, no pagination warning', () => {
  const { blocks } = renderTypedData({
    schema: 'agent.typed-data.v1', capability: 'biz.site.counts', state: 'ok', datasets: [],
    summary: { website_articles: 8213, website_category_pages: 170, unpublished_articles: 153, unpublished_in_content_projects: 105, keywords: 1200, topics: 40, keywords_with_topic: 900, keywords_without_topic: 300 },
  }, SEO_OPS_OUTPUT_LABELS);
  assert.equal(blocks[0].text, 'Tổng quan số lượng website');
  assert.ok(!blocks.some((b) => b.type === 'table' || b.type === 'warning'));
  const labels = blocks.find((b) => b.type === 'facts').items.map((f) => f.label);
  for (const l of ['Bài viết đang đăng trên website', 'Từ khóa', 'Chủ đề', 'Bản nháp (chưa lên website, không tính vào tổng)']) assert.ok(labels.includes(l), l);
});
