# Native Manager Platform — Core contracts (V1)

The Core is product-independent. It never imports a product module; a product plugs in through a **Product Adapter**.
SEO-OPS (`src/main/adapters/seo-ops`) is the first adapter; a synthetic CRM adapter (`test/fixtures/crm-adapter.js`)
proves the contract with a second product.

```
Renderer (React, sandboxed)            Main process (Core)                         Product Adapter (SEO-OPS)
 Overview/Reports/Operations/Members ─▶ TemplateRegistry ─▶ engine.renderTemplate ─▶ readBinding(id, scope)
 Templates (editor, diff, history)   ─▶ TemplateRegistry (draft → preview → plan)      ├ seo.data_read (MCP)
 Agent (chat)  ◀─ typed blocks ◀────── extract → validate → resolve type → render      └ /manager/* (Manager API)
 Plans (preview, edit, approve)      ─▶ PlanService (validate → approve → execute*)  writeContracts(), validatePlan()
                                                         * template configuration only; business steps not_enabled
```

## 1. Product Adapter — `native-manager.adapter.v1` (`src/main/core/adapter/contract.js`)

Required: `id`, `label`, `contractVersion`, `resourceType` (e.g. `site`), `connect()`, `bindings()`, `readBinding(id, scope)`,
`defaultTemplates()`, `writeContracts()`. Optional: `validatePlan(plan, ctx)`, `validatePlanRemote(plan)`, `capabilityGaps()`,
`agentProfile`.

- `bindings()` is the data catalog: `{id, label, kind: scalar|distribution|records, scope: resource|account, columns?, availability}`.
- `readBinding()` returns `{status: ok|partial|unavailable|not_synced|error, value|points|rows, reason?}`. A missing source is
  `unavailable` with a reason — never a made-up number.
- `writeContracts()` lists `{module, operation, target_type, payload (zod), execution, rollback, terminal?}`.

## 2. Typed Output — `native-manager.output.v1` (`src/main/core/output/typed-output.js`)

Types: `text`, `metric`, `table`, `chart`, `comparison`, `report`, `timeline`, `diff`, `plan` (`native-manager.plan.v1`).
Every block has a zod schema and `version`; optional `source {kind: binding|product|agent|computed, ref}`.

Flow: **Receive → Validate → Resolve type → Render**. Agents answer with fenced ```` ```manager-output ```` JSON
(`extract.js`, 512 KB cap); prose around it becomes markdown text. Invalid JSON, unknown types or schema errors become a
safe fallback block — the renderer never receives HTML or JS from an agent, and one bad block never breaks the turn.
Legacy Output Layer blocks (heading/facts/references/warning) are normalized into the same types.

## 3. Editable Template Registry — `native-manager.template.v1` (`src/main/core/templates`)

- Definition: `{id, product, kind: dashboard|report, area, scope: resource|account, title, blocks[]}`; blocks are metric
  (fields bound to a binding **or** `compute {op: ratio|percent|difference|sum, args}`), table (binding, columns, limit),
  chart (chart type, binding), text, timeline.
- Layers: System Default (v0, from the adapter) and Organization revisions (v1…), stored per adapter/profile as JSON.
- Ops (`ops.js`): add/remove/move block, set titles, add/remove/update field, set columns, chart type, binding.
- `draft()` validates against the binding catalog and returns a structural diff + `baseHash`; `applyDraft()` refuses a stale
  base (conflict). Rollback appends a new revision; reset returns to System Default. No rebuild: the next render and the next
  agent turn read the active revision.
- Templates are data: no code execution, no permissions, and they cannot touch Write Contracts. A field whose binding does not
  exist is rejected; an unavailable binding renders as a capability gap.

## 4. Plan lifecycle — `native-manager.plan.v1` (`src/main/core/plans/lifecycle.js`)

Read → Analyze → Draft → **Preview → Edit → Validate → Approve** (→ Execute for enabled contracts only).

- Steps carry typed targets (`article:123`, `keyword:45`, `site:5`, `template:article-report`), `module`, `operation` and a
  payload validated by the contract's zod schema; `depends_on` must be acyclic. No natural-language routing of writes.
- Validation: schema, product, scope ⊆ manager scope, contract exists, target type matches, payload, dependencies, adapter
  rules (SEO: Content Project is the last step, outside rollback) and, when available, backend validation
  (`POST /manager/plans/validate`: targets exist and belong to the website; read-only).
- Approval is bound to the plan hash of the current revision; any edit returns the plan to draft.
- Plan execution: only `core.templates` steps (template update/rollback/reset). Business steps are recorded as
  `not_enabled`, their dependents as `skipped_dependency_not_executed`, and `businessMutations` is always 0.

## 5. Manager-only access and resource scope (backend, SEO-OPS)

- Desktop Manager connections (`audience=desktop_manager`) are re-checked on **every request**: Owner, or Staff of the same
  account with SEO rank `manager`. Demotion, blocking or moving the user to another account takes effect on keys already
  issued (`403 manager_required`). Staff web permissions are unchanged.
- Resource scope: `effective = account sites now ∩ connection rule`, where the rule is include (one site / all) or exclude
  (all minus a list). New account sites join exclude-mode keys automatically; removed sites leave. Existing External Agent
  keys stay `include`; a rule change that would widen a key requires explicit confirmation.
- Manager API (`/api/v1/external-agent/manager/*`, read-only): `session`, `metrics`, `operations`, `members`,
  `plans/validate`, all returning `{data, availability}`.

## 6. Invariants

Server stays model-free (no paid fallback); ACP runs in an isolated proxy with timeout/cancel/crash recovery; conversations
are isolated per website + data language + provider; Plan lifecycle steps never mutate business data (Content Project
execution and Keyword Foundation write only through their own backend APIs); private skills never ship in this repo.
A functional PASS here is not a security acceptance for customer release.
