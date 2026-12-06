'use strict';

/**
 * Synthetic CRM product adapter (test fixture, not a product). Proves the Native Manager Core works with a
 * product that has nothing to do with SEO-OPS: resource = sales pipeline, bindings = deals, a CRM write
 * contract, its own template. No SEO-OPS module is loaded.
 */

const { z } = require('zod');
const { ADAPTER_CONTRACT } = require('../../src/main/core/adapter/contract');

const PIPELINES = [
  { id: 1, name: 'Enterprise', deals: { open: 42, won: 17, lost: 9 }, value: 1250000 },
  { id: 2, name: 'SMB', deals: { open: 130, won: 61, lost: 44 }, value: 310000 },
];

function createCrmAdapter() {
  return {
    id: 'crm-demo',
    label: 'CRM (fixture)',
    contractVersion: ADAPTER_CONTRACT,
    resourceType: 'pipeline',
    async connect() {
      return { principal: { id: 1, name: 'Fixture Manager', role: 'sales_manager', manager: true }, scope: { mode: 'exclude', resources: PIPELINES.map((p) => ({ id: p.id, ref: `pipeline:${p.id}`, label: p.name })) } };
    },
    bindings() {
      return [
        { id: 'deals.open', label: 'Open deals', kind: 'scalar', scope: 'resource', availability: 'available' },
        { id: 'deals.won', label: 'Won deals', kind: 'scalar', scope: 'resource', availability: 'available' },
        { id: 'deals.lost', label: 'Lost deals', kind: 'scalar', scope: 'resource', availability: 'available' },
        { id: 'deals.by_stage', label: 'Deals by stage', kind: 'distribution', scope: 'resource', availability: 'available' },
        { id: 'deals.forecast', label: 'Forecast (needs CRM backend)', kind: 'scalar', scope: 'resource', availability: 'requires_backend' },
        { id: 'pipelines.list', label: 'Pipelines', kind: 'records', scope: 'account', availability: 'available', columns: [{ key: 'name', label: 'Pipeline' }, { key: 'value', label: 'Value' }] },
      ];
    },
    async readBinding(id, scope) {
      const p = PIPELINES.find((x) => x.id === Number(scope.resourceId));
      switch (id) {
        case 'deals.open': return { status: 'ok', value: p.deals.open };
        case 'deals.won': return { status: 'ok', value: p.deals.won };
        case 'deals.lost': return { status: 'ok', value: p.deals.lost };
        case 'deals.by_stage': return { status: 'ok', points: Object.entries(p.deals).map(([label, value]) => ({ label, value })) };
        case 'deals.forecast': return { status: 'unavailable', reason: 'CRM forecast endpoint not available' };
        case 'pipelines.list': return { status: 'ok', rows: PIPELINES.map((x) => ({ name: x.name, value: x.value })), total: PIPELINES.length };
        default: return { status: 'error', reason: 'unknown binding' };
      }
    },
    defaultTemplates() {
      return [{
        schema: 'native-manager.template.v1', id: 'deal-report', product: 'crm-demo', kind: 'report', area: 'reports', scope: 'resource', title: 'Deal Report',
        blocks: [
          { id: 'deals', type: 'metric', title: 'Deals', fields: [
            { id: 'won', label: 'Won', binding: 'deals.won' },
            { id: 'lost', label: 'Lost', binding: 'deals.lost' },
            { id: 'win_rate', label: 'Win rate', compute: { op: 'percent', args: ['won', 'closed'] }, format: 'percent', hidden: false },
          ].filter((f) => f.id !== 'win_rate').concat([
            { id: 'closed', label: 'Closed', compute: { op: 'sum', args: ['won', 'lost'] } },
            { id: 'win_rate', label: 'Win rate', compute: { op: 'percent', args: ['won', 'closed'] }, format: 'percent' },
          ]) },
          { id: 'stages', type: 'chart', title: 'By stage', chart: 'bar', binding: 'deals.by_stage' },
        ],
      }];
    },
    writeContracts() {
      return [{ module: 'crm.deals', operation: 'deal.reassign', target_type: 'deal', label: 'Reassign deal owner', payload: z.object({ owner_ref: z.string().regex(/^user:\d+$/) }).strict(), execution: 'not_enabled', rollback: 'supported' }];
    },
  };
}

module.exports = { createCrmAdapter, PIPELINES };
