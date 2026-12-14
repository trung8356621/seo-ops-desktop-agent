'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');

function memStore() {
  const m = new Map();
  return { load: (k) => m.get(k) || null, save: (k, v) => m.set(k, v) };
}

describe('Master Strategy compiled prompts include confirmed Website Strategy', () => {
  const confirmedStrategy = {
    direction: 'maytuicanvas.com chuyên sâu túi canvas doanh nghiệp.',
    criteria: [
      { id: 'core', direction: 'Sản phẩm túi canvas may theo yêu cầu.', weight: 35 },
      { id: 'geo', direction: 'Chuyên môn chất liệu canvas và kỹ thuật in.', weight: 25 },
      { id: 'traffic', direction: 'Từ khóa túi vải canvas sỉ và quà tặng.', weight: 20 },
      { id: 'engagement', direction: 'Hướng dẫn chọn định lượng vải và bảo quản.', weight: 10 },
      { id: 'expansion', direction: 'Túi canvas thân thiện môi trường cho sự kiện.', weight: 10 },
    ],
    confirmed_at: '2026-12-14T04:00:00Z',
  };

  function makeFoundation(captured) {
    const store = memStore();
    const siteContext = {
      company: 'Hợp Phát',
      industry_context: {
        available: true,
        industry_context_key: 'bags',
        confirmed_group_direction: confirmedStrategy.direction,
        confirmed_website_strategy: confirmedStrategy,
        skill_catalog: {
          active: {
            catalog_revision: 1,
            synthesis_mode: 'semantic',
            nodes: [{ id: 'n1', name: 'Chất liệu & In ấn', description: 'Canvas', topics: [{ id: 't1', name: 'Vải canvas' }] }],
          },
        },
      },
    };
    return new Foundation({
      store: () => store,
      call: async (_wf, action) => {
        if (action === 'status') {
          return {
            state: 'industry_confirmed',
            industry_init: { step0_ready: true, ready: true, catalog_ready: true, skill_catalog: siteContext.industry_context.skill_catalog },
            strategy_init: { state: 'draft', skill_catalog: siteContext.industry_context.skill_catalog },
          };
        }
        if (action === 'overview') return { inventory_total: 10, inventory_roles: {}, topics_total: 1, topics: [{ id: 1, name: 'Túi canvas' }], site_context: siteContext };
        if (action === 'site-context') return siteContext;
        if (action === 'strategy') {
          return {
            active: {
              version: 1,
              body: {
                business_profile: 'Hợp Phát',
                goals: 'SEO',
                audiences: 'B2B',
                restrictions: '',
                core_topics: ['Túi canvas'],
                directions: [{ id: 'd1', name: 'Túi canvas B2B', goal: 'Lead', status: 'active' }],
              },
            },
          };
        }
        if (action === 'scope') return { total: 10 };
        if (action === 'orientation-save') return { ok: true };
        return {};
      },
      runTask: async (req) => {
        captured.push(req);
        if (req.kind === 'foundation.orientations') {
          return {
            conversationId: 'conv-1',
            text: '```manager-task\n' + JSON.stringify({
              directions: [1, 2, 3, 4, 5].map((i) => ({
                name: `Chủ đề ${i}`,
                goal: 'Mục tiêu',
                objective: 'GEO',
                audience: 'B2B',
                content_scope: 'Canvas',
                reason: 'Fit',
                content_ideas: ['a', 'b', 'c', 'd', 'e'],
                skill_node_ids: ['n1'],
                skill_node_reasons: [{ node_id: 'n1', reason: 'Fit' }],
              })),
              skill_node_ids: ['n1'],
              skill_node_reasons: [{ node_id: 'n1', reason: 'Fit' }],
            }) + '\n```',
          };
        }
        return {
          conversationId: 'conv-2',
          text: '```manager-task\n' + JSON.stringify({ proposals: [] }) + '\n```',
        };
      },
    });
  }

  it('proposeOrientations (Generate 5 chủ đề) compiled prompt includes overall direction, 5 criteria and weights', async () => {
    const captured = [];
    const f = makeFoundation(captured);
    await f.proposeOrientations({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp', providerKind: 'api' });
    assert.equal(captured.length, 1);
    assert.equal(captured[0].workspaceScope, 'ms-orientations');
    const prompt = captured[0].prompt;
    assert.match(prompt, /supports_product/);
    assert.match(prompt, /confirmed_group_direction/);
    assert.match(prompt, /confirmed_website_strategy/);
    assert.match(prompt, /maytuicanvas\.com chuyên sâu túi canvas doanh nghiệp\./);
    for (const c of confirmedStrategy.criteria) {
      assert.ok(prompt.includes(`"id":"${c.id}"`), `prompt includes criterion ${c.id}`);
      assert.ok(prompt.includes(c.direction), `prompt includes direction for ${c.id}`);
      assert.ok(prompt.includes(`"weight":${c.weight}`), `prompt includes weight ${c.weight} for ${c.id}`);
    }
  });

  it('proposeDirections (Generate chủ đề mới) compiled prompt includes overall direction, 5 criteria and weights', async () => {
    const captured = [];
    const f = makeFoundation(captured);
    await f.proposeDirections({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp', goal: 'Mở rộng GEO' });
    assert.equal(captured.length, 1);
    assert.equal(captured[0].workspaceScope, 'ms-directions');
    const prompt = captured[0].prompt;
    assert.match(prompt, /supports_product/);
    assert.match(prompt, /confirmed_group_direction/);
    assert.match(prompt, /confirmed_website_strategy/);
    assert.match(prompt, /maytuicanvas\.com chuyên sâu túi canvas doanh nghiệp\./);
    for (const c of confirmedStrategy.criteria) {
      assert.ok(prompt.includes(`"id":"${c.id}"`), `prompt includes criterion ${c.id}`);
      assert.ok(prompt.includes(c.direction), `prompt includes direction for ${c.id}`);
      assert.ok(prompt.includes(`"weight":${c.weight}`), `prompt includes weight ${c.weight} for ${c.id}`);
    }
  });

  it('both proposeOrientations and proposeDirections use file-backed workspaceFiles + workspaceScope on large ACP context and reject empty provider', async () => {
    const captured = [];
    const f = makeFoundation(captured);
    await assert.rejects(() => f.proposeDirections({ siteId: 3, dataLanguage: 'vi', provider: '' }), /Chưa chọn Agent Provider/);

    // Inflate topics so inline prompt > 120KB for both flows
    const origOverview = f.overview.bind(f);
    f.overview = async (sid) => {
      const r = await origOverview(sid);
      r.topics = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, name: `Chủ đề dài ${i} ` + 'x'.repeat(1800) }));
      return r;
    };

    await f.proposeOrientations({ siteId: 3, dataLanguage: 'vi', provider: 'google-antigravity', providerKind: 'acp' });
    await f.proposeDirections({ siteId: 3, dataLanguage: 'vi', provider: 'google-antigravity', providerKind: 'acp' });
    assert.equal(captured.length, 2);
    assert.equal(captured[0].workspaceScope, 'ms-orientations');
    assert.equal(captured[0].workspaceFiles[0].path, 'foundation-orientations-input.json');
    assert.ok(captured[0].prompt.includes('foundation-orientations-input.json'));
    assert.equal(captured[1].workspaceScope, 'ms-directions');
    assert.equal(captured[1].workspaceFiles[0].path, 'foundation-directions-input.json');
    assert.ok(captured[1].prompt.includes('foundation-directions-input.json'));

    // normalizeOrientationDraft preserves explicit boolean and keeps omitted as null (never defaults to true)
    const draft = f.normalizeOrientationDraft({
      directions: [
        { name: 'OEM B2B', supports_product: false, content_ideas: ['a', 'b', 'c', 'd', 'e'] },
        { name: 'Balo học đường', supports_product: true, content_ideas: ['a', 'b', 'c', 'd', 'e'] },
        { name: 'Legacy hướng', content_ideas: ['a', 'b', 'c', 'd', 'e'] },
      ],
    }, { skill_catalog: null }, { want: 5, provider: 'mock', conversationId: 'c1' });
    assert.deepEqual(draft.directions.map((d) => d.supports_product), [false, true, null]);
  });
});
