# 06 — Verification report (2026-12-19)

Environment: local PostgreSQL 16 (`127.0.0.1:5432`), databases `task_management_commerce_test` (fresh `migrate deploy`)
and `task_management_reconcile_test` (TEMPLATE copy of the local dev DB). Never the development or live database.
PG suites run with ts-jest diagnostics off and a 4 GB heap, in band (parallel Jest workers are killed by the OS on
this 8 GB machine); type safety is proven separately by `tsc`.

**Not production-ready by this report alone:** nothing is deployed, no workspace is switched, and the live-copy
rehearsal is still owed (doc 08).

## Baseline (before any change)

| Suite | Result |
|---|---|
| `modular-billing.e2e-spec.ts` | 32/32 |
| `billing-permissions-postgres.e2e-spec.ts` | 6/6 |
| `wallet-holds-postgres.e2e-spec.ts` | 3/3 |
| `saas-platform.e2e-spec.ts` | 48/57 (the 9 known suspension failures) |
| `test/unit/billing-preservation.spec.ts` | 6/6 |

The preserved fixes (active/complimentary item preservation, open-ended periods, SCHEDULED_REMOVAL handling,
zero-total checkout, coupon `moduleCodes`, user-targeted wallet/plan admin, direct grants, wallet holds) are covered
by those suites and still pass after Phase 01.

## After Phase 01

| Check | Result |
|---|---|
| `tsc -p tsconfig.build.json --noEmit` | 0 errors |
| ESLint on all new files | 0 problems |
| `test/unit/unified-commerce.spec.ts` (resolver, lifecycle, money, buckets, catalog) | 23/23 |
| Full unit tree, one process | 1508/1509 (135/136 suites) — the 1 failure is the policy conflict below |
| `unified-commerce-postgres.e2e-spec.ts` | 29/29, four separate runs |
| `modular-billing` / `billing-permissions-postgres` / `wallet-holds-postgres` | 32/32, 6/6, 3/3 |
| `saas-platform.e2e-spec.ts` | **57/57** (was 48/57) |

## Required demonstration (PostgreSQL, real fulfilment path)

Workspace on PRO (Tasks + Attendance keys) + paid HRMS buys INVENTORY_MASTER: `ModularBillingService.quote` →
`BillingService.recordOffline` (verified payment) → `fulfil` → composition. Afterwards every PRO, Tasks, Attendance and
HRMS key is still granted, Inventory keys are added, `plan_id`/`base_plan_terms` stay PRO, items HRMS + INVENTORY_MASTER
are ACTIVE, Inventory carries its paid window (`anchor = OWN`, `ends_at` = the quoted period end), plan-included keys
need no module seat, and the owner received a seat in each module bought.

A second workspace of the same owner starts on its own plan with none of those modules or items, and spending the
first workspace's wallet from it is refused (`WALLET_SPEND_NOT_AUTHORIZED`); the balance is unchanged.

"Before" evidence in the same suite: the identical purchase on a LEGACY workspace sets `plan_id = null` and
`plan_code = MODULAR` — the destructive behaviour the switch removes.

## PostgreSQL concurrency evidence (each in `unified-commerce-postgres.e2e-spec.ts`)

| Race | Outcome verified |
|---|---|
| Two simultaneous module purchases | both items present, both in the mirror |
| Plan change ‖ module purchase | plan changed and module kept |
| Admin grant ‖ paid checkout, same module (×3) | one item, source PAID_ADDON |
| Five identical intents, one key | one mutation row, one ADDED event, same result for all |
| Renewal ‖ cancel scheduled removal (×3) | either ACTIVE (cancel first) or REMOVED + 409 on cancel; never both |
| Two spends of the same balance | one SPENT, one INSUFFICIENT; balance 30; reconciliation clean |
| One spend retried ×5 at once | 1 SPENT, 4 DUPLICATE; single ledger row with metadata |
| Five holds of 30 against 100 | 3 HELD, 2 INSUFFICIENT_FUNDS; a purchase can then use only the unreserved 10 |
| Hold release ‖ commit (×3) | exactly one outcome; ledger reconciles |
| Hold expiry swept twice | EXPIRED once, no money created, commit afterwards refused |
| Admin credit ×5 with one reference | credited once |
| Webhook delivered ×3 at once | one payment event, one ADD_MODULE, one PAID invoice, plan kept |
| AI settlement of one request ×5 | one USAGE entry; account equals the ledger |
| Two backfill runs together, then a third | each row changed once; third run changes 0 |

Mechanisms that carry the guarantees: `FOR UPDATE` on the subscription row (composition), fixed-order `FOR UPDATE` on
the three wallets (money), unique `commerce_mutations.idempotency_key`, `wallet_transactions.reference`,
`payment_events (provider, event_id)`, `ai_credit_entries.request_id`, `payments` row lock + `fulfilled_at`.

## Reconciliation results

Dev-DB copy: 4 business workspaces; backfill 4 (dry run 4); VALIDATE 4/4 entitlement parity, 0 errors, 0 warnings;
no wallets, holds, AI balances or open orders in that data; SWITCH 4; ROLLBACK 1; VALIDATE again 0 errors.
The money checks themselves are proven by the PG suite (`validates money …` finds a seeded AI ledger mismatch and an
unfulfilled paid order, and reports wallet totals per currency and bucket).

## Security regression results

- Tenant isolation: cross-workspace spending refused without an explicit delegation; delegation limited by billing
  customer, category and monthly amount; personal workspaces refused; composition refuses LEGACY and personal workspaces.
- Ledgers stay append-only (`wallet_transactions`, new `entitlement_grant_events`); a negative balance is rejected by the DB.
- No new HTTP surface; no client-supplied price, owner or amount is trusted (payments still priced by server quotes).
- Suspension cascade (P8REL-PREEXISTING-SAAS-SUSPENSION-E2E): reproduced on the baseline. Cause:
  `authorization.service.ts` (added in 8aa61e3) returned no permissions at all for a SUSPENDED workspace, while
  `EntitlementsService.BLOCKED_ALLOWED` keeps billing reachable. The first test failed at "can still see billing",
  left the workspace suspended, and 8 later tests cascaded. Fail-closed, so no financial-integrity risk, but it
  blocked a suspended owner from paying. Fixed narrowly (DEC-496): the owner only gets `billing.view`,
  `billing.manage`, `workspace.read`, `settings.security`.
- **Open policy conflict:** `test/unit/part6-rbac-navigation-security.spec.ts` ("returns empty permission matrix for
  SUSPENDED workspaces", same commit 8aa61e3) asserts the opposite contract and now fails. The two tests cannot both
  hold; the owner must choose. Neither test was edited.
- OTP provider documentation status unchanged (`STATUS: BLOCKED`).
