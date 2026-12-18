# Master Prompt 04 — Deliverable 01: Prerequisite Verification

> Date: 2026-12-17. Prompts 01–03 are implemented as tested checkpoints, all uncommitted and undeployed (`docs/product/inventory/`, `docs/product/connected-operations/`).

## Previous phases

| Prerequisite | Status | Evidence / consequence for Prompt 04 |
|---|---|---|
| Module registry, feature dependencies, entitlements, quotas | **Verified** | `resources.constants.ts`, `ResourceConfigService`, `EntitlementsService.remaining/assertCapacity`; PG 5/5. Note: `assertCapacity` is check-then-create (P01 limitation); the template installer serialises installs per workspace and checks the whole batch first. |
| Record types, custom fields, categories, units, conversions, items, locations | **Verified** | `ResourceTypesService.createRecordType/createFieldDefinition`, `InventoryCategoriesService.createCategory`, `InventoryUomsService.createUom/upsertConversion`, `InventoryCatalogService.createItem`, `ResourceLocationsService.createLocation` — each enforces permission, feature and quota. Reused by the template installer. |
| Inventory posting engine, reservations, transfers, valuation, reconciliation | **Verified** | PG 19/19. |
| Batch, serial, expiry/FEFO, stock counts, FIFO | **Missing** | Templates cannot enable batch/serial tracking on items (such items would be unpostable). Expiry-aware replenishment and count-based anomalies are blocked. |
| Task material requests, custody, reconciliation | **Verified (checkpoint)** | PG 10/10. Approved request lines are a valid deterministic demand source. |
| Service recipes, project plans, budgets, maintenance, assets | **Missing** | Template components for recipes, maintenance plans, asset categories and project planning have no service to install into; demand planning cannot use them. |
| Procurement (suppliers, requisitions, POs, receipts, invoice matching) | **Missing** | Replenishment cannot create purchase requisition drafts; invoice/delivery extraction has no matching service to feed; incoming PO supply is unavailable to planning. |
| Material domain events (`material.*`) | **Missing** | Automation triggers for material requests would have to be built on generic events. |
| Web UI for Prompts 01–03 inventory features | **Partial** | Prompt 01 has inventory/resources pages; Prompts 02–03 have none. |

## Existing platform (discovery only, not modified in this checkpoint)

| Capability | Status | Evidence |
|---|---|---|
| AI providers, routing, usage ledger, billing, tool framework | **Present** | `modules/ai/` (`core/ai-tools.ts`, `core/pricing.ts`, `services/ai-ledger.service.ts`, `management/ai-billing.service.ts`, OpenRouter + Groq). Not re-verified here. |
| Automation Studio (triggers, conditions, actions, runtime, webhooks) | **Present** | `modules/automations/domain/{catalog,registry,definition}.ts`, `services/automation-runtime.service.ts`. Not extended in this checkpoint. |
| WhatsApp assistant (channel router, conversation, drafting, quota, sends, Cloud API) | **Present** | `modules/integrations-hub/messaging/`. Not extended in this checkpoint. |
| Integration hub / external API | **Present** | `modules/integrations-hub/` (catalog, MCP, platform). Not extended. |

## Decision for this phase

Build what the verified foundations support without inventing missing domains:

1. **Industry template marketplace** (Part A): code-defined, versioned, hash-pinned manifests for 30 industries using only installable component types (units, unit conversions, categories, locations, items, record types, record fields); preview with conflict detection and quota impact; selective, dependency-aware, idempotent, per-workspace-serialised installation through the Prompt 01 services; provenance mapping; no stock, no feature activation. Recipes, maintenance plans, routines and automations appear only as labelled guidance.
2. **Deterministic replenishment** (Part B, layers 1–2 and 4) from verified data: usable stock, reservations, approved material-request demand, in-transit transfers, reorder points; explainable formula; no AI.

Not started this phase: predictive forecasting, AI tools/drafts/billing, document extraction, anomaly detection, NL reports, automation triggers/actions, WhatsApp/voice flows, external API/webhooks, template upgrades/uninstall/private templates, UI.
