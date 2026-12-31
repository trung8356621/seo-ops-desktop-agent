'use strict';

/**
 * Product Adapter Contract (`native-manager.adapter.v1`).
 *
 * The Core (src/main/core) never imports a product module. A product (SEO-OPS, RPA, ZYZAZU, CRM, ...)
 * integrates by registering one adapter object with the members below. Everything business-specific —
 * backend connection, authentication/RBAC mapping, resource scopes, data types, bindings, capabilities,
 * skills, default templates, write contracts, validators — lives in the adapter.
 *
 * Required members
 *   id, label                      product identity ('seo-ops')
 *   contractVersion                'native-manager.adapter.v1'
 *   resourceType                   the scope resource of this product ('site' for SEO-OPS, 'pipeline' for a CRM)
 *   connect(ctx)                   -> {principal:{id,name,role,manager:boolean}, scope:{mode,resources:[{id,ref,label,languages?,primaryLanguage?}]}, capabilities:[...]}
 *                                    must reject (kind 'permission_denied') when the principal is not Manager-or-above
 *   bindings()                     -> [{id,label,kind:'scalar'|'distribution'|'records',scope:'resource'|'account',unit?,columns?,availability,source}]
 *   readBinding(id, scope)         -> {status:'ok'|'unavailable'|'not_synced'|'error', value?|points?|rows?, total?, reason?, gap?}
 *   defaultTemplates()             -> [template definitions] (System Default layer)
 *   writeContracts()               -> [{module, operation, target_type, label, payload: zodSchema, rollback:'supported'|'none', terminal?, execution:'enabled'|'not_enabled'}]
 *
 * Optional members
 *   validatePlan(plan, scope)      -> {issues:[...], warnings:[...]} product rules beyond the contracts (e.g. ordering)
 *   operations(scope)              -> [{id,label,status,...}] for the Operations area
 *   members(scope)                 -> [{...}] for the Members area
 *   businessTools()                -> [{id, title, description, input: zodSchema (strict), inputDoc, scope, risk, effects:[...], mode:'sync'|'job', views:[...],
 *                                      handler(input, ctx), preview?(input, ctx), idempotency?, reconcile?(input, ctx)}] what the Agent may do.
 *                                    Words of scope, risk and effects: src/shared/agent-run-contract.js. A tool above risk 'control'
 *                                    needs `preview`; one with undeclared effects never runs under a prohibition
 *   agentProfile                   {skillDoc, refetchTools, dataToolPattern} for the routed native-agent turn
 *   capabilityGaps()               -> [{id, area, reason}] things the backend cannot provide yet
 */

const ADAPTER_CONTRACT = 'native-manager.adapter.v1';
const REQUIRED = ['id', 'label', 'contractVersion', 'resourceType', 'connect', 'bindings', 'readBinding', 'defaultTemplates', 'writeContracts'];
const FUNCTIONS = ['connect', 'bindings', 'readBinding', 'defaultTemplates', 'writeContracts'];

function assertAdapter(adapter) {
  const missing = REQUIRED.filter((k) => adapter == null || adapter[k] === undefined || adapter[k] === null);
  if (missing.length) throw new TypeError(`Product adapter is missing: ${missing.join(', ')}`);
  for (const fn of FUNCTIONS) if (typeof adapter[fn] !== 'function') throw new TypeError(`Product adapter member ${fn} must be a function`);
  if (adapter.contractVersion !== ADAPTER_CONTRACT) throw new TypeError(`Unsupported adapter contract ${adapter.contractVersion} (expected ${ADAPTER_CONTRACT})`);
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(adapter.id)) throw new TypeError('Adapter id must be a lowercase slug');
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(adapter.resourceType)) throw new TypeError('Adapter resourceType must be a lowercase identifier');
  return adapter;
}

module.exports = { ADAPTER_CONTRACT, assertAdapter };
