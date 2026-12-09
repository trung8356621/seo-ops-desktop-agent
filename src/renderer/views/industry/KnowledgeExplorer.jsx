import React, { useMemo, useState } from 'react';
import { coreGroupCount, coreZoneCounts, arrLen } from './counts';
import {
  ChipList, ExplorerTable, KvGrid, MonthCalendar, RefItemDetail, StringListPanel,
} from './explorerShared';

export const CORE_GROUP_LABELS = {
  identity: 'Định danh ngành',
  industry_taxonomy: 'Phân loại ngành',
  business: 'Mô hình kinh doanh',
  audiences: 'Đối tượng khách hàng',
  offerings: 'Sản phẩm & dịch vụ',
  customer_needs: 'Nhu cầu khách hàng',
  demand_drivers: 'Động lực nhu cầu',
  purchase_behavior: 'Hành vi mua',
  seasonality: 'Tính mùa vụ',
  market_context: 'Bối cảnh thị trường',
  trend_sensitivity: 'Độ nhạy xu hướng',
  content_universe: 'Vũ trụ nội dung',
  search_behavior: 'Hành vi tìm kiếm',
  content_boundaries: 'Ranh giới nội dung',
};

export const CORE_ZONES = [
  {
    id: 'overview',
    label: 'Tổng quan ngành',
    groups: ['identity', 'industry_taxonomy', 'business'],
  },
  {
    id: 'customer_product',
    label: 'Khách hàng & Sản phẩm',
    groups: ['audiences', 'offerings', 'customer_needs'],
  },
  {
    id: 'market_demand',
    label: 'Thị trường & Nhu cầu',
    groups: ['demand_drivers', 'purchase_behavior', 'seasonality', 'market_context', 'trend_sensitivity'],
  },
  {
    id: 'content_strategy',
    label: 'Chiến lược nội dung',
    groups: ['content_universe', 'search_behavior', 'content_boundaries'],
  },
];

const ZONE_MAP = Object.fromEntries(CORE_ZONES.map((z) => [z.id, z.groups]));

function GroupShellCounted({ groupKey, ctx, children }) {
  const n = coreGroupCount(groupKey, ctx);
  return (
    <section className="ke-group card stack" data-core-group={groupKey}>
      <div className="row">
        <b>{CORE_GROUP_LABELS[groupKey] || groupKey}</b>
        <span className="muted small">({groupKey})</span>
        <span className="pill">{n}</span>
      </div>
      {children}
    </section>
  );
}

function IdentityView({ data }) {
  const d = data || {};
  return (
    <KvGrid rows={[
      { label: 'Tên', value: d.context_name },
      { label: 'Slug', value: d.context_slug ? <code>{d.context_slug}</code> : null },
      { label: 'Ngôn ngữ', value: d.language },
      { label: 'Thị trường', value: <ChipList items={d.market} /> },
    ]} />
  );
}

function TaxonomyView({ data }) {
  const hierarchy = Array.isArray(data?.hierarchy) ? data.hierarchy : [];
  const keywords = Array.isArray(data?.industry_keywords) ? data.industry_keywords : [];
  return (
    <div className="stack">
      <div>
        <div className="muted small">Hierarchy</div>
        {hierarchy.length === 0 ? <div className="muted">Trống</div> : (
          <ul className="ke-tree">
            {hierarchy.map((node, i) => (
              <li key={node.id || i} style={{ marginLeft: Math.max(0, (Number(String(node.level).replace(/\D/g, '')) || (i + 1)) - 1) * 12 }}>
                <span className="muted small">{node.level || `L${i + 1}`}</span>{' '}
                <b>{node.name}</b>
                {node.id && <span className="muted"> · {node.id}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <StringListPanel title="Industry keywords" items={keywords} searchPlaceholder="Tìm keyword…" />
    </div>
  );
}

function BusinessView({ data }) {
  const d = data || {};
  return (
    <KvGrid rows={[
      { label: 'Business models', value: <ChipList items={d.business_models} /> },
      { label: 'Sales models', value: <ChipList items={d.sales_models} /> },
      { label: 'Customer relationships', value: <ChipList items={d.customer_relationships} /> },
      { label: 'Revenue sources', value: <ChipList items={d.primary_revenue_sources} /> },
      { label: 'Typical order value', value: d.typical_order_value },
      { label: 'Sales cycle', value: d.sales_cycle },
      { label: 'Purchase frequency', value: d.purchase_frequency },
    ]} />
  );
}

function AudiencesView({ data }) {
  const list = Array.isArray(data) ? data : [];
  const rows = list.map((a) => ({
    id: a.id || a.name,
    searchText: [a.name, a.type, a.priority, ...(a.needs || []), ...(a.pain_points || [])].join(' '),
    cells: [
      <b key="n">{a.name}</b>,
      a.type || '—',
      a.priority || '—',
      String(arrLen(a.needs)),
      String(arrLen(a.content_interests)),
    ],
    detail: (
      <KvGrid rows={[
        { label: 'ID', value: a.id },
        { label: 'Tên', value: a.name },
        { label: 'Loại', value: a.type },
        { label: 'Ưu tiên', value: a.priority },
        { label: 'Decision roles', value: <ChipList items={a.decision_roles} /> },
        { label: 'Needs', value: <ChipList items={a.needs} /> },
        { label: 'Pain points', value: <ChipList items={a.pain_points} /> },
        { label: 'Purchase triggers', value: <ChipList items={a.purchase_triggers} /> },
        { label: 'Content interests', value: <ChipList items={a.content_interests} /> },
      ]} />
    ),
  }));
  return (
    <ExplorerTable
      columns={[
        { key: 'name', label: 'Audience' },
        { key: 'type', label: 'Type' },
        { key: 'pri', label: 'Priority' },
        { key: 'needs', label: 'Needs' },
        { key: 'ci', label: 'Interests' },
      ]}
      rows={rows}
      searchPlaceholder="Tìm audience…"
      empty="Chưa có audience."
    />
  );
}

function OfferingsView({ data }) {
  const families = Array.isArray(data?.product_families) ? data.product_families : [];
  const adjacent = Array.isArray(data?.adjacent_products) ? data.adjacent_products : [];
  const substitutes = Array.isArray(data?.substitutes) ? data.substitutes : [];
  const rows = [
    ...families.map((o) => ({
      id: `pf-${o.id || o.name}`,
      searchText: [o.name, o.importance, ...(o.audiences || [])].join(' '),
      cells: [<span key="t" className="pill">Family</span>, <b key="n">{o.name}</b>, o.importance || '—', <ChipList key="a" items={o.audiences} />],
      detail: <KvGrid rows={[
        { label: 'ID', value: o.id }, { label: 'Tên', value: o.name }, { label: 'Importance', value: o.importance },
        { label: 'Audiences', value: <ChipList items={o.audiences} /> },
      ]} />,
    })),
    ...adjacent.map((o, i) => ({
      id: `adj-${o.id || i}`,
      searchText: [o.name, o.description].join(' '),
      cells: [<span key="t" className="pill">Adjacent</span>, <b key="n">{o.name}</b>, '—', <span key="d" className="muted small">{o.description || ''}</span>],
      detail: <RefItemDetail item={o} />,
    })),
    ...substitutes.map((o, i) => ({
      id: `sub-${o.id || i}`,
      searchText: [o.name, o.description].join(' '),
      cells: [<span key="t" className="pill">Substitute</span>, <b key="n">{o.name}</b>, '—', <span key="d" className="muted small">{o.description || ''}</span>],
      detail: <RefItemDetail item={o} />,
    })),
  ];
  return (
    <ExplorerTable
      columns={[
        { key: 'kind', label: 'Loại' },
        { key: 'name', label: 'Tên' },
        { key: 'imp', label: 'Importance' },
        { key: 'extra', label: 'Audiences / mô tả' },
      ]}
      rows={rows}
      searchPlaceholder="Tìm product family / adjacent / substitute…"
    />
  );
}

function CustomerNeedsView({ data }) {
  const blocks = [
    { key: 'jobs_to_be_done', label: 'JTBD' },
    { key: 'pain_points', label: 'Pain points' },
    { key: 'questions', label: 'Questions' },
    { key: 'decision_factors', label: 'Decision factors' },
  ];
  const [tab, setTab] = useState('jobs_to_be_done');
  const items = Array.isArray(data?.[tab]) ? data[tab] : [];
  const rows = items.map((it, i) => ({
    id: it.id || `${tab}-${i}`,
    searchText: [it.name, it.description].join(' '),
    cells: [<code key="id">{it.id || '—'}</code>, <b key="n">{it.name}</b>],
    detail: <RefItemDetail item={it} />,
  }));
  return (
    <div className="stack">
      <div className="row">
        {blocks.map((b) => (
          <button
            key={b.key}
            type="button"
            className={tab === b.key ? 'primary' : ''}
            onClick={() => setTab(b.key)}
          >
            {b.label} <span className="muted">{arrLen(data?.[b.key])}</span>
          </button>
        ))}
      </div>
      <ExplorerTable
        columns={[{ key: 'id', label: 'ID' }, { key: 'name', label: 'Tên' }]}
        rows={rows}
        searchPlaceholder={`Tìm trong ${blocks.find((b) => b.key === tab)?.label || tab}…`}
      />
    </div>
  );
}

function DemandDriversView({ data }) {
  const list = Array.isArray(data) ? data : [];
  const [typeFilter, setTypeFilter] = useState('');
  const types = useMemo(() => [...new Set(list.map((d) => d.type).filter(Boolean))].sort(), [list]);
  const filtered = typeFilter ? list.filter((d) => d.type === typeFilter) : list;
  const rows = filtered.map((d) => ({
    id: d.id || d.name,
    searchText: [d.name, d.type, d.importance, d.confidence, ...(d.audiences || []), ...(d.related_needs || [])].join(' '),
    cells: [<b key="n">{d.name}</b>, d.type || '—', d.importance || '—', d.confidence || '—', d.source_type || '—'],
    detail: (
      <KvGrid rows={[
        { label: 'ID', value: d.id },
        { label: 'Tên', value: d.name },
        { label: 'Type', value: d.type },
        { label: 'Importance', value: d.importance },
        { label: 'Confidence', value: d.confidence },
        { label: 'Source', value: d.source_type },
        { label: 'Audiences', value: <ChipList items={d.audiences} /> },
        { label: 'Related needs', value: <ChipList items={d.related_needs} /> },
      ]} />
    ),
  }));
  return (
    <ExplorerTable
      columns={[
        { key: 'name', label: 'Driver' },
        { key: 'type', label: 'Type' },
        { key: 'imp', label: 'Importance' },
        { key: 'conf', label: 'Confidence' },
        { key: 'src', label: 'Source' },
      ]}
      rows={rows}
      searchPlaceholder="Tìm demand driver…"
      filterExtra={(
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="">Tất cả type</option>
          {types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      )}
    />
  );
}

function PurchaseBehaviorView({ data }) {
  const d = data || {};
  const keys = [
    'research_depth', 'price_sensitivity', 'brand_sensitivity',
    'comparison_frequency', 'offline_influence', 'online_purchase_likelihood',
  ];
  return (
    <KvGrid rows={keys.map((k) => ({
      label: k.replace(/_/g, ' '),
      value: d[k] == null ? '—' : String(d[k]),
    }))} />
  );
}

function SeasonalityView({ data }) {
  const events = Array.isArray(data?.events) ? data.events : [];
  const rows = events.map((e) => ({
    id: e.id || e.name,
    searchText: [e.name, e.type, e.date_rule, ...(e.audiences || []), ...(e.opportunities || [])].join(' '),
    cells: [
      <b key="n">{e.name}</b>,
      e.type || '—',
      (e.months || []).join(', ') || '—',
      e.importance || '—',
      e.confidence || '—',
    ],
    detail: (
      <KvGrid rows={[
        { label: 'ID', value: e.id },
        { label: 'Tên', value: e.name },
        { label: 'Type', value: e.type },
        { label: 'Months', value: <ChipList items={e.months} /> },
        { label: 'Date rule', value: e.date_rule },
        { label: 'Lead time (days)', value: e.lead_time_days },
        { label: 'Importance', value: e.importance },
        { label: 'Confidence', value: e.confidence },
        { label: 'Source', value: e.source_type },
        { label: 'Audiences', value: <ChipList items={e.audiences} /> },
        { label: 'Opportunities', value: <ChipList items={e.opportunities} /> },
      ]} />
    ),
  }));
  return (
    <div className="stack">
      <div className="row">
        <b>Lịch 12 tháng</b>
        <span className="muted small">Peak quarters: {(data?.peak_quarters || []).join(', ') || '—'}</span>
      </div>
      <MonthCalendar annual={data?.annual_pattern} />
      <div className="row"><b>Sự kiện mùa vụ</b><span className="pill">{events.length}</span></div>
      <ExplorerTable
        columns={[
          { key: 'name', label: 'Event' },
          { key: 'type', label: 'Type' },
          { key: 'months', label: 'Months' },
          { key: 'imp', label: 'Importance' },
          { key: 'conf', label: 'Confidence' },
        ]}
        rows={rows}
        searchPlaceholder="Tìm sự kiện…"
      />
    </div>
  );
}

function MarketContextView({ data }) {
  const d = data || {};
  return (
    <div className="stack">
      <KvGrid rows={[
        { label: 'Geographies', value: <ChipList items={d.geographies} /> },
        { label: 'Climate factors', value: <ChipList items={d.climate_factors} /> },
        { label: 'Cultural factors', value: <ChipList items={d.cultural_factors} /> },
      ]} />
    </div>
  );
}

function TrendSensitivityView({ data }) {
  const d = data || {};
  return (
    <KvGrid rows={[
      { label: 'Level', value: d.level },
      { label: 'Trend sources', value: <ChipList items={d.trend_sources} /> },
    ]} />
  );
}

function ContentUniverseView({ data }) {
  const buckets = [
    { key: 'core_topics', label: 'Core' },
    { key: 'adjacent_topics', label: 'Adjacent' },
    { key: 'lifestyle_topics', label: 'Lifestyle' },
    { key: 'educational_topics', label: 'Educational' },
    { key: 'commercial_topics', label: 'Commercial' },
    { key: 'business_topics', label: 'Business' },
  ];
  const [tab, setTab] = useState('core_topics');
  const items = Array.isArray(data?.[tab]) ? data[tab] : [];
  const rows = items.map((it, i) => ({
    id: it.id || `${tab}-${i}`,
    searchText: [it.name, it.description].join(' '),
    cells: [<code key="id">{it.id || '—'}</code>, <b key="n">{it.name}</b>],
    detail: <RefItemDetail item={it} />,
  }));
  return (
    <div className="stack">
      <div className="row ke-bucket-counts">
        {buckets.map((b) => (
          <button key={b.key} type="button" className={tab === b.key ? 'primary' : ''} onClick={() => setTab(b.key)}>
            {b.label} <span className="muted">{arrLen(data?.[b.key])}</span>
          </button>
        ))}
      </div>
      <ExplorerTable
        columns={[{ key: 'id', label: 'ID' }, { key: 'name', label: 'Chủ đề' }]}
        rows={rows}
        searchPlaceholder="Tìm topic territory…"
      />
    </div>
  );
}

function SearchBehaviorView({ data }) {
  const d = data || {};
  const mods = d.modifier_groups || {};
  return (
    <div className="stack">
      <div>
        <b>Common intents</b>
        <ChipList items={d.common_intents} />
      </div>
      <StringListPanel title="Query patterns" items={d.query_patterns} searchPlaceholder="Tìm query pattern…" />
      <div className="stack">
        <b>Modifier groups</b>
        <KvGrid rows={[
          { label: 'Audience', value: <ChipList items={mods.audience} /> },
          { label: 'Use case', value: <ChipList items={mods.use_case} /> },
          { label: 'Attributes', value: <ChipList items={mods.attributes} /> },
          { label: 'Price', value: <ChipList items={mods.price} /> },
        ]} />
      </div>
    </div>
  );
}

function ContentBoundariesView({ data }) {
  const d = data || {};
  const dist = d.allowed_distance || {};
  const distRows = Object.entries(dist).map(([k, v]) => ({
    id: k,
    searchText: k,
    cells: [<code key="k">{k}</code>, v ? <span className="pill pill-ok">allowed</span> : <span className="pill pill-error">blocked</span>],
    detail: <div className="small">{k}: {String(v)}</div>,
  }));
  return (
    <div className="stack">
      <KvGrid rows={[
        { label: 'Require business relevance', value: d.require_business_relevance == null ? '—' : String(d.require_business_relevance) },
        { label: 'Relevance rule', value: d.relevance_rule },
      ]} />
      <div className="row"><b>Allowed distance</b></div>
      <ExplorerTable
        columns={[{ key: 'k', label: 'Phạm vi' }, { key: 'v', label: 'Trạng thái' }]}
        rows={distRows}
        searchPlaceholder="Tìm phạm vi…"
        pageSize={10}
      />
      <StringListPanel title="Excluded topics" items={d.excluded_topics} searchPlaceholder="Tìm excluded…" />
    </div>
  );
}

const GROUP_RENDERERS = {
  identity: IdentityView,
  industry_taxonomy: TaxonomyView,
  business: BusinessView,
  audiences: AudiencesView,
  offerings: OfferingsView,
  customer_needs: CustomerNeedsView,
  demand_drivers: DemandDriversView,
  purchase_behavior: PurchaseBehaviorView,
  seasonality: SeasonalityView,
  market_context: MarketContextView,
  trend_sensitivity: TrendSensitivityView,
  content_universe: ContentUniverseView,
  search_behavior: SearchBehaviorView,
  content_boundaries: ContentBoundariesView,
};

export function CoreKnowledgeExplorer({ ctx }) {
  const [zoneId, setZoneId] = useState('overview');
  const zoneCounts = useMemo(() => coreZoneCounts(ctx, ZONE_MAP), [ctx]);
  const zone = CORE_ZONES.find((z) => z.id === zoneId) || CORE_ZONES[0];

  if (!ctx) return <div className="banner small">Chưa có Core context.</div>;

  return (
    <div className="ke-core stack" data-explorer="core">
      <div className="row ke-zone-nav" role="tablist" aria-label="Core knowledge zones">
        {CORE_ZONES.map((z) => (
          <button
            key={z.id}
            type="button"
            role="tab"
            aria-selected={zoneId === z.id}
            className={zoneId === z.id ? 'primary' : ''}
            onClick={() => setZoneId(z.id)}
            data-zone={z.id}
          >
            {z.label}
            <span className="muted small"> · {zoneCounts[z.id] || 0}</span>
          </button>
        ))}
      </div>
      <div className="muted small">
        Đang xem khu vực <b>{zone.label}</b> · {zone.groups.length} nhóm · tổng mục tính từ JSON: {zoneCounts[zone.id] || 0}
      </div>
      <div className="ke-zone-body stack" data-zone-body={zone.id}>
        {zone.groups.map((g) => {
          const Comp = GROUP_RENDERERS[g];
          return (
            <GroupShellCounted key={g} groupKey={g} ctx={ctx}>
              {Comp ? <Comp data={ctx[g]} /> : <div className="muted">Chưa có presenter.</div>}
            </GroupShellCounted>
          );
        })}
      </div>
    </div>
  );
}

export function DiscoveryBreakoutExplorer({ type, ctx }) {
  const items = Array.isArray(ctx?.items) ? ctx.items : [];
  const isDiscovery = type === 'discovery';
  const rows = items.map((item, i) => ({
    id: item.id || `item-${i}`,
    searchText: [
      item.topic, item.attention_reason, item.attention_angle,
      ...(item.keywords || []), ...(item.query_examples || []),
      ...(item.possible_bridges || []),
      item.bridge?.type, ...(item.bridge?.refs || []),
    ].join(' '),
    cells: isDiscovery
      ? [
        <b key="t">{item.topic}</b>,
        <span key="r" className="small">{item.attention_reason || '—'}</span>,
        <ChipList key="k" items={(item.keywords || []).slice(0, 4)} />,
        item.bridge?.type || '—',
      ]
      : [
        <b key="t">{item.topic}</b>,
        <span key="a" className="small">{item.attention_angle || '—'}</span>,
        <ChipList key="k" items={(item.keywords || []).slice(0, 4)} />,
        String(arrLen(item.possible_bridges)),
      ],
    detail: isDiscovery ? (
      <KvGrid rows={[
        { label: 'ID', value: item.id },
        { label: 'Topic', value: item.topic },
        { label: 'Attention reason', value: item.attention_reason },
        { label: 'Keywords', value: <ChipList items={item.keywords} /> },
        { label: 'Query examples', value: <ChipList items={item.query_examples || item.example_queries} /> },
        { label: 'Bridge type', value: item.bridge?.type },
        { label: 'Bridge refs', value: <ChipList items={item.bridge?.refs} /> },
      ]} />
    ) : (
      <KvGrid rows={[
        { label: 'ID', value: item.id },
        { label: 'Topic', value: item.topic },
        { label: 'Attention angle', value: item.attention_angle },
        { label: 'Keywords', value: <ChipList items={item.keywords} /> },
        { label: 'Possible bridges', value: <ChipList items={item.possible_bridges} /> },
      ]} />
    ),
  }));

  return (
    <div className="stack" data-explorer={type}>
      {type === 'breakout' && (
        <div className="muted small">Breakout = góc mở rộng có cầu nối về Core — không phải danh sách bài ngoài ngành cần loại.</div>
      )}
      <div className="row"><b>{isDiscovery ? 'Discovery items' : 'Breakout items'}</b><span className="pill">{items.length}</span></div>
      <ExplorerTable
        columns={isDiscovery
          ? [
            { key: 'topic', label: 'Topic' },
            { key: 'reason', label: 'Attention' },
            { key: 'kw', label: 'Keywords' },
            { key: 'bridge', label: 'Bridge' },
          ]
          : [
            { key: 'topic', label: 'Topic' },
            { key: 'angle', label: 'Attention angle' },
            { key: 'kw', label: 'Keywords' },
            { key: 'bridges', label: 'Bridges' },
          ]}
        rows={rows}
        searchPlaceholder={`Tìm trong ${type}…`}
        empty={`Chưa có item ${type}.`}
      />
    </div>
  );
}

function normalizeMatchRows(ctx, matchResearch) {
  const sections = [];
  if (ctx?.taxonomy && typeof ctx.taxonomy === 'object') {
    for (const [g, rows] of Object.entries(ctx.taxonomy)) {
      sections.push({ id: g, label: g, rows: Array.isArray(rows) ? rows : [] });
    }
  }
  if (ctx?.topic_rules && typeof ctx.topic_rules === 'object') {
    for (const [g, rows] of Object.entries(ctx.topic_rules)) {
      sections.push({ id: g, label: g, rows: Array.isArray(rows) ? rows : [] });
    }
  }
  if (Array.isArray(ctx?.aliases)) {
    sections.push({ id: 'aliases', label: 'aliases', rows: ctx.aliases });
  }
  if (Array.isArray(ctx?.ambiguities)) {
    sections.push({
      id: 'ambiguities',
      label: 'ambiguities',
      rows: ctx.ambiguities.map((a) => ({
        canonical: a.term || a.canonical,
        aliases: a.aliases || [],
        match_mode: a.match_mode,
        do_not_confuse_with: a.do_not_confuse_with || [],
      })),
    });
  }
  if (sections.length) return sections;

  const groups = { ...(matchResearch?.groups || {}), ...(matchResearch?.secondary || {}) };
  return Object.entries(groups).map(([g, rows]) => ({ id: g, label: g, rows: Array.isArray(rows) ? rows : [] }));
}

const MATCH_LABELS = {
  products: 'Sản phẩm',
  product_families: 'Nhóm sản phẩm',
  materials: 'Chất liệu',
  services: 'Dịch vụ',
  audiences: 'Đối tượng',
  use_cases: 'Tình huống sử dụng',
  features: 'Tính năng',
  adjacent_products: 'Sản phẩm liên kề',
  generic_cores: 'Chủ đề lõi chung',
  service_intent_terms: 'Thuật ngữ ý định dịch vụ',
  aliases: 'Đồng nghĩa / alias',
  ambiguities: 'Ambiguity (dễ nhầm)',
};

export function MatchExplorer({ ctx, matchResearch }) {
  const sections = useMemo(() => normalizeMatchRows(ctx, matchResearch), [ctx, matchResearch]);
  const [sec, setSec] = useState(sections[0]?.id || 'products');
  const active = sections.find((s) => s.id === sec) || sections[0];
  const rows = (active?.rows || []).map((row, i) => {
    const name = row.canonical || row.term || row.name || `row-${i}`;
    return {
      id: `${active.id}-${name}-${i}`,
      searchText: [name, ...(row.aliases || []), ...(row.do_not_confuse_with || []), row.match_mode].join(' '),
      cells: [
        <b key="n">{name}</b>,
        <ChipList key="a" items={(row.aliases || []).slice(0, 5)} />,
        row.match_mode || '—',
        String(arrLen(row.do_not_confuse_with)),
      ],
      detail: (
        <KvGrid rows={[
          { label: 'Canonical / term', value: name },
          { label: 'Match mode', value: row.match_mode },
          { label: 'Aliases', value: <ChipList items={row.aliases} /> },
          { label: 'Không nhầm với', value: <ChipList items={row.do_not_confuse_with} /> },
        ]} />
      ),
    };
  });

  if (!sections.length) {
    return <div className="muted">Chưa có Match data — xem Raw JSON (chế độ kỹ thuật).</div>;
  }

  return (
    <div className="stack" data-explorer="match">
      <div className="row ke-bucket-counts">
        {sections.map((s) => (
          <button key={s.id} type="button" className={sec === s.id ? 'primary' : ''} onClick={() => setSec(s.id)}>
            {MATCH_LABELS[s.id] || s.label} <span className="muted">{s.rows.length}</span>
          </button>
        ))}
      </div>
      <ExplorerTable
        columns={[
          { key: 'c', label: 'Canonical' },
          { key: 'a', label: 'Aliases' },
          { key: 'm', label: 'Match mode' },
          { key: 'x', label: 'Ambiguity refs' },
        ]}
        rows={rows}
        searchPlaceholder="Tìm entity / alias…"
      />
    </div>
  );
}
