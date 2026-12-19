# 08 — Phase 02 implementation handoff

## State at the end of Phase 01 (2026-12-19)

Uncommitted on branch `fix/bugs-and-misc-improvements` (the same folder holds other sessions' uncommitted Stage 03
and Android work — commit Phase 01 files separately). Not pushed, not deployed. No workspace anywhere is on the
UNIFIED engine. OTP provider documentation remains `STATUS: BLOCKED` (untouched).

Files: `backend/prisma/migrations/20270208000000_unified_commerce_foundation/`, rollback file, `schema.prisma`
(additive), `src/modules/saas/commerce/*`, `src/modules/saas/core/{unified-entitlements.service,wallet-ledger.engine}.ts`,
hooks in `core/{entitlements,subscriptions,wallets}.service.ts`, `modular/{modular-subscription,modular-admin,modular-billing}.service.ts`,
`rbac/services/authorization.service.ts` (suspended owner), `ai/management/ai-billing.service.ts` (exact settlement),
`src/scripts/commerce-migrate.ts`, tests `test/unit/unified-commerce.spec.ts`, `test/e2e/unified-commerce-postgres.e2e-spec.ts`.

## Not done in Phase 01 — each with its precise blocker

| Item | Blocker |
|---|---|
| Rehearsal on a copy of the **live** database and the production switch | Needs the owner's explicit go-ahead to take a dump of the live DB and to deploy (AGENTS.md §4). Dev-copy rehearsal passed. |
| Combined renewal invoice for composed workspaces (base plan + paid modules); today OWN-anchored paid modules lapse 7 days after `ends_at` unless renewed | Needs a renewal quote that prices plan + modules together — part of the Phase 02 customer billing redesign (Master Prompt 02). VALIDATE flags these as `COMPOSED_RENEWAL_PENDING`. |
| Customer checkout of a base plan while modules are owned | Guard `MODULAR_SUBSCRIPTION_ACTIVE` in `billing.service.ts quote` still blocks it; lifting it needs the Phase 02 checkout redesign (no second checkout engine was built). |
| Per-source access mode (plan expired but an independently paid module still FULL) | `access` is workspace-wide in `EntitlementsService`/`AuthorizationService`; needs a per-module access-mode contract in authorization (Phase 02). Today expiry → READ_ONLY for the whole workspace, as before. |
| Quarterly plan + module purchase in a running period | Modular quote only knows MONTHLY/YEARLY and refuses a cycle change mid-period; needs Phase 02 cycle alignment rules. |
| Cross-workspace balance transfers | Product decision needed: refundability and tax treatment of moved cash. Delegated spending (no money moves) is implemented. |
| HTTP/admin UI for composition intents, delegations, migration runs | Phase 02 (needs OpenAPI contract updates in `contracts/api/` and web/mobile clients). Phase 01 exposes the CLI only. |
| Paying AI packs / modules from wallet CASH | Eligibility rules exist (`AI_PACK`, `MODULE`); wiring into checkout belongs to the Phase 02 checkout. |
| Removing legacy fields (`billing_mode`, single `terms`) | Only after every reader in doc 07 is migrated. |
| Pre-existing web test `phx024-payroll-payslips.test.ts:49` | Unrelated to billing; untouched. |

## Phase 02 starting points

1. Rehearse on a live copy (`commerce:migrate -- backfill`, `validate`, `switch --dry-run --all`) and review the report with the owner.
2. Build the composed renewal quote on top of `RENEW_ENTITLEMENT` (it already accepts `moduleCodes` + `periodEnd` for OWN items and applies scheduled removals).
3. Customer-facing billing redesign (Master Prompt 02) calls `SubscriptionCompositionService.apply` with explicit intents and idempotency keys; do not write `subscription_items` directly.
4. Expose `WalletLedgerEngine.spend` for CASH-paid purchases behind `billing.manage` with a server-computed amount.
