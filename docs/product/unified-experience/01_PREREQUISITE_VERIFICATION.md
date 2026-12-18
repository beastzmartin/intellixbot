# Master Prompt 05 — Prerequisite verification (Prompts 01–04)

Date: 2026-12-17. Branch `fix/bugs-and-misc-improvements`, all inventory work uncommitted and not deployed.
Evidence = source read in this repository and tests executed on local PostgreSQL 16 (`*_test` databases only).

Status words: **Verified** (source + executed test), **Verified with limitations**, **Partial**, **Missing**, **Defective → fixed** (found and corrected in Prompt 05).

## Prompt 01 — foundation

| Capability | Status | Evidence | Limitation |
|---|---|---|---|
| Module registry, activation, feature dependencies | Verified | `resources/services/resource-config.service.ts`; `resources-inventory-foundation-postgres` 5/5 | — |
| Entitlements and quotas | Verified with limitations | `saas/core/entitlements.service.ts`; template quota tests | Parallel manual creation can race template quota (KNOWN_ISSUES) |
| Records, custom fields, relationships, import/export | Verified with limitations | `resources/services/resource-records.service.ts`; web `/records` | No mobile screens |
| Item catalog, variants, categories, units | Verified | `inventory/services/*`; web `/inventory`, `/inventory/categories`, `/inventory/units` | — |
| SKU/barcode/QR identities | **Defective → fixed** | `inventory-catalog.service.ts` `lookupByIdentifier` returned the first of several matches | Now refuses with `AMBIGUOUS_IDENTIFIER` (409); the new scanner lists all matches |
| Location hierarchy and access | Verified | `stock-posting.engine.ts` `accessibleLocationIds` | Role-key based only |
| Terminology | Verified | `user-context.service.ts` renames nav labels | — |

## Prompt 02 — inventory engine

| Capability | Status | Evidence | Limitation |
|---|---|---|---|
| Posting engine, immutable ledger, balances, idempotency, locking | Verified | `inventory-core-engine-postgres` 19/19 (races, forced rollback, reconciliation) | — |
| Opening, receipt, issue, return, adjustment, condition change, reversal | Verified (API) | same suite | **No web or mobile forms** for posting |
| Reservations, transfers | Verified (API) | same suite | No web screens (list/receive) yet |
| Weighted-average valuation, historical balances | Verified | same suite | FIFO and specific identification **Missing** |
| Batch, serial, expiry, FEFO, quality inspection, stock counts, blind counts | **Missing** | not built | Scanner refuses nothing it cannot find; count context hides quantities |

## Prompt 03 — connected operations

| Capability | Status | Evidence | Limitation |
|---|---|---|---|
| Material requests, approvals, reservation, issue, handover, consumption, returns, task completion gate | Verified | `task-materials-postgres` 10/10 | Cancel/reopen task hooks missing |
| Assets, custody of serialised equipment, tool lending, maintenance, meters | **Missing** | blocked on serial tracking | — |
| Suppliers, requisitions, RFQs, quotations, purchase orders, receiving, returns, invoice matching | **Missing** | not built | — |
| Recipes, project material plans, budgets | **Missing** | not built | — |

## Prompt 04 — intelligence

| Capability | Status | Evidence | Limitation |
|---|---|---|---|
| 30 industry templates, preview, idempotent install, provenance | Verified | `template-marketplace-postgres` 11/11, unit 4/4; installed through the new web page on 2026-12-17 | Upgrades, uninstall, private templates **Missing** |
| Deterministic replenishment | Verified with limitations | `replenishment-postgres` 1/1; web page checked | Item/location pairs that never had stock are not listed (found in browser check) |
| Forecasting, AI tools/drafts, document extraction, anomalies, NL reports, automation triggers, WhatsApp/voice flows, external API and webhooks | **Missing** | not built | — |

## Platform facts that shape Prompt 05

- **Web**: Next 16, React 19, Tailwind, no data-fetching library; premium kit `components/premium/kit.tsx`; server-driven navigation (`backend/src/modules/user-context/constants/navigation-registry.constant.ts`) with a client fallback.
- **Mobile**: React Native 0.76 / Expo 52 app exists (`mobile-frontend`). Installed: AsyncStorage (not encrypted), react-native-keychain, NetInfo, haptics. **No camera/barcode library and no local database** — see `03_MOBILE_DEPENDENCY_PROPOSAL.md`. AGENTS.md still says mobile coding waits for the mobile master prompt; no mobile code was written.
- **Realtime**: Socket.IO gateway exists; no inventory events published yet.
- **Phoenix**: the remediation reports under `audits/` were not re-mapped issue by issue in this pass (see the readiness report).
