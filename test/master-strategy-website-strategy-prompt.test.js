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
    const clusterDirections = [
      {
        site_id: 3,
        domain: 'maytuicanvas.com',
        is_primary_domain: false,
        is_current_site: true,
        confirmed: true,
        direction: confirmedStrategy.direction,
        criteria: confirmedStrategy.criteria,
        confirmed_at: confirmedStrategy.confirmed_at,
        existing_strategic_topics: [],
      },
      {
        site_id: 5,
        domain: 'mayhopphat.com',
        is_primary_domain: true,
        is_current_site: false,
        confirmed: true,
        direction: 'mayhopphat.com là thương hiệu mẹ OEM/ODM năng lực sản xuất quy mô lớn.',
        criteria: [
          { id: 'core', direction: 'Gia công OEM/ODM', weight: 40 },
          { id: 'geo', direction: 'Hồ sơ nhà máy', weight: 20 },
          { id: 'traffic', direction: 'Xưởng may balo', weight: 20 },
          { id: 'engagement', direction: 'Năng lực sản xuất', weight: 10 },
          { id: 'expansion', direction: 'Xuất khẩu', weight: 10 },
        ],
        confirmed_at: '2026-12-14T04:00:00Z',
        existing_strategic_topics: [{ id: 'dir_1', name: 'Năng lực nhà máy OEM/ODM', goal: 'B2B', objective: 'GEO' }],
      },
    ];
    const siteContext = {
      company: 'Hợp Phát',
      industry_context: {
        available: true,
        industry_context_key: 'bags',
        confirmed_group_direction: confirmedStrategy.direction,
        confirmed_website_strategy: confirmedStrategy,
        cluster_website_directions: clusterDirections,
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
      call: async (wf, action) => {
        if (wf === 'market-research') throw Object.assign(new Error('none approved'), { code: 'market_research_snapshot_not_found', status: 404 });
        if (action === 'status') {
          return {
            state: 'industry_confirmed',
            industry_init: { step0_ready: true, ready: true, catalog_ready: true, cluster_direction_ready: true, can_start_strategy: true, skill_catalog: siteContext.industry_context.skill_catalog },
            strategy_init: { state: 'draft', can_start_orientations: true, cluster_direction_ready: true, skill_catalog: siteContext.industry_context.skill_catalog },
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
    f.assertExpansionAllowed = async () => null; // prompt test; the expansion gate has its own tests (prepare-v2-model)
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
    f.assertExpansionAllowed = async () => null; // prompt test; the expansion gate has its own tests (prepare-v2-model)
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

  it('proposeOrientations blocks when step0_ready is true but cluster_direction_ready is false', async () => {
    const store = memStore();
    const f = new Foundation({
      store: () => store,
      call: async (wf, action) => {
        if (wf === 'market-research') throw Object.assign(new Error('none approved'), { code: 'market_research_snapshot_not_found', status: 404 });
        if (action === 'status') {
          return {
            state: 'industry_confirmed',
            industry_init: {
              step0_ready: true,
              ready: true,
              catalog_ready: true,
              cluster_direction_ready: false,
              can_start_strategy: false,
              cluster_direction_pending_sites: [{ site_id: 2, domain: 'congtybalo.com' }],
              reasons: ['cluster_website_direction_required'],
            },
            strategy_init: { state: 'not_started', can_start_orientations: false, cluster_direction_ready: false },
          };
        }
        return {};
      },
      runTask: async () => {
        throw new Error('runTask must not be called when cluster direction is pending');
      },
    });
    await assert.rejects(
      () => f.proposeOrientations({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp', providerKind: 'api' }),
      /congtybalo\.com/,
    );
  });

  it('proposeOrientations, proposeDirections and draftStrategy include cluster_website_directions and Search Intent differentiation', async () => {
    const captured = [];
    const f = makeFoundation(captured);
    await f.proposeOrientations({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp', providerKind: 'api' });
    f.assertExpansionAllowed = async () => null; // prompt test; the expansion gate has its own tests (prepare-v2-model)
    await f.proposeDirections({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp', goal: 'Mở rộng' });
    await f.draftStrategy({
      siteId: 3,
      dataLanguage: 'vi',
      provider: 'mock-acp',
      overview: { inventory_total: 10, keywords_in_topic: 5, topics_total: 1, topics: [] },
      siteContext: {
        company: 'Hợp Phát',
        industry_context: {
          confirmed_group_direction: confirmedStrategy.direction,
          confirmed_website_strategy: confirmedStrategy,
          cluster_website_directions: [{ site_id: 5, domain: 'mayhopphat.com', direction: 'OEM/ODM', existing_strategic_topics: [{ name: 'Năng lực nhà máy OEM/ODM' }] }],
        },
      },
    });
    assert.equal(captured.length, 3);
    for (const req of captured) {
      assert.ok(req.prompt.includes('cluster_website_directions'), `${req.kind} includes cluster_website_directions`);
      assert.ok(req.prompt.includes('mayhopphat.com'), `${req.kind} includes sibling domain`);
      assert.ok(req.prompt.includes('Năng lực nhà máy OEM/ODM'), `${req.kind} includes sibling strategic topic`);
      assert.ok(req.prompt.includes('Search Intent'), `${req.kind} includes Search Intent differentiation rule`);
      assert.ok(req.prompt.includes(confirmedStrategy.direction), `${req.kind} includes site confirmed direction`);
    }
  });

  // The backend and MasterStrategyView read these sources as the pre-two-stage method (active_legacy locks Planning).
  it('a redraft is saved with a source that stays current after approval', async () => {
    const f = makeFoundation([]);
    const saved = [];
    f.strategySave = async (siteId, req) => { saved.push(req); return { draft: { version: 2 } }; };
    await f.draftStrategy({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp', overview: { inventory_total: 1, keywords_in_topic: 0, topics_total: 0, topics: [] }, siteContext: { company: 'Hợp Phát' } });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].provenance.source, 'agent_strategy_redraft');
    assert.ok(!['agent_initialization', 'agent_post_survey_rc2', 'reopen_review'].includes(saved[0].provenance.source));
  });

  // 2026-12-31: a redraft replaced the topics of two websites without groups, objective or reason, because nobody asked for them.
  it('a redraft offers the knowledge groups and keeps only group ids that exist', async () => {
    const captured = [];
    const f = makeFoundation(captured);
    const saved = [];
    f.strategySave = async (siteId, req) => { saved.push(req); return { draft: { version: 2 } }; };
    const groups = await f.knowledgeGroups(3);
    assert.ok(groups.length > 0);
    const run = f.runTask;
    f.runTask = async (req) => {
      await run(req);
      return { conversationId: 'c1', text: `\`\`\`manager-task\n${JSON.stringify({ directions: [{ name: 'Balo', goal: 'g', objective: 'GEO', reason: 'r', skill_node_ids: [groups[0].id, 'made-up', groups[0].id] }, { name: 'Túi', goal: 'g' }] })}\n\`\`\`` };
    };
    await f.draftStrategy({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp', overview: { inventory_total: 1, keywords_in_topic: 0, topics_total: 0, topics: [] }, siteContext: { company: 'Hợp Phát' } });
    const { prompt } = captured[0];
    for (const needed of [groups[0].id, 'skill_node_ids', 'GEO|Traffic|Conversion|Other', 'its reason', 'content_ideas', 'supports_product']) assert.ok(prompt.includes(needed), needed);
    assert.deepEqual(saved[0].body.directions.map((d) => d.skill_node_ids), [[groups[0].id], []]);
    assert.deepEqual([saved[0].body.directions[0].objective, saved[0].body.directions[0].reason], ['GEO', 'r']);
  });
});
