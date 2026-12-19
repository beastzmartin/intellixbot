# 02 — Unified commerce architecture and entitlement contract

## Design choice: extend the grants that exist, don't add a parallel grant table

Two existing tables already are grant ledgers: `subscription_items` (one row per module source: status, seats, the
price snapshot agreed) and `platform_allowance_grants` (capacity, with payment and expiry). Phase 01 gives them
provenance and validity instead of copying them into a new table, so there is never a dual write:

| Added | Where | Meaning |
|---|---|---|
| `entitlement_engine` (`LEGACY`\|`UNIFIED`) | `workspace_subscriptions` | Which resolver this workspace uses. Default LEGACY; flipped per workspace after validation. |
| `base_plan_terms` | `workspace_subscriptions` | Snapshot of the base plan alone (null = none). `terms` stays the composed mirror for older readers. |
| `commerce_backfill_version` | `workspace_subscriptions` | Resumable backfill marker. |
| `source`, `anchor`, `starts_at`, `ends_at`, `removal_at`, `bundle_code`, `granted_by`, `grant_reason` | `subscription_items` | Per-source provenance and validity. |
| `price_configured` | `billing_modules` | 0 = free on purpose only when an admin saved the price. |
| `commerce_mutations` | new | One row per intent; unique idempotency key. |
| `entitlement_grant_events` | new, append-only trigger | History of every source change. |
| `commerce_migration_runs` / `_exceptions` | new | Versioned job runs and exception report. |
| `wallet_spend_delegations` | new | Explicit cross-workspace spending (doc 03). |

Code: `saas/commerce/` (pure contracts + composition + migration), `saas/core/unified-entitlements.service.ts`,
`saas/core/wallet-ledger.engine.ts`. Boundaries stay separate: composition (subscriptions), resolver
(entitlements), wallet ledger engine (money), AI ledger (usage), BillingService (orders/fulfilment).

## Composition model

A business workspace has **zero or one base plan** (`base_plan_terms` + `plan_id`), **zero or more module sources**
(`subscription_items`, each PAID_ADDON / BUNDLE / COMPLIMENTARY_GRANT / TRIAL), extra plan seats (`seats`),
module seats (`subscription_items.seats`), capacity grants (`platform_allowance_grants`, owner-scoped for workspaces,
workspace-scoped for members) and AI allowances/packs (own ledger, doc 04). All coexist.

`billing_mode` is kept as a compatibility mirror: `MODULAR` when any module source is live, else `PLAN`.

## Entitlement sources

`BASE_PLAN`, `PAID_ADDON`, `BUNDLE`, `COMPLIMENTARY_GRANT`, `TRIAL`, `ALLOWANCE_GRANT`, `PLATFORM_OVERRIDE`
(`overrides` JSON, applied last, unchanged).

## Validity of a source (`isModuleSourceValid`)

- `REMOVED` → nothing.
- `anchor = SUBSCRIPTION` → follows the subscription lifecycle exactly as before (expiry shows as READ_ONLY access, never as lost modules).
- `anchor = OWN` → valid from `starts_at` until `ends_at`; **null `ends_at` = open-ended, never lapses by date**.
  Paid OWN sources get 7 days' renewal grace; trial and complimentary sources end exactly on time (never extended,
  never turned into paid access).

## Resolver (`commerce/entitlement-resolver.ts`, `resolveEntitlements`) — aggregation policy

| Resource | Policy |
|---|---|
| Module / feature access | Union (boolean OR) of every valid source. Overlap never counts twice. |
| Seat gating | A key the base plan includes is workspace-wide. A key only modules give needs a seat in one of them. |
| Module seats | From the module's single item row; plan, bundle and module sources never sum. |
| Member limit (`seats`) | Plan `includedSeats` + extra plan seats; module-only: unlimited (trial: `billing.trial.memberLimit`); then the platform member allowance (`AllowancesService`) where unlimited, as before. |
| Workspace limit | Owner-scoped `AllowancesService.workspaces` (unchanged; capacity is not converted to module seats). |
| Storage, automation, API and other LIMIT keys | Base plan snapshot; module sources set none. Platform overrides last. |
| AI allowances | AI ledger (doc 04); not summed into wallet money. |
| Shared core keys | Come with the first valid module source (`billing.modular.coreKeys`). |

When one source lapses, any other valid source keeps the key (tested).

## Effective access (unchanged layering)

Effective access = workspace membership (TenantSecurity) **and** commercial entitlement (resolver) **and** workspace
module activation **and** RBAC permission **and** suspension/read-only rules **and** approval/Phoenix checks.
Buying a module never grants an administrative permission: the resolver only produces entitlement keys.

## Delta intents (`SubscriptionCompositionService`)

`ADD_MODULE`, `INCREASE_SEATS`, `ASSIGN_BASE_PLAN`, `CHANGE_BASE_PLAN`, `GRANT_MODULE`, `SCHEDULE_MODULE_REMOVAL`,
`CANCEL_SCHEDULED_REMOVAL`, `RENEW_ENTITLEMENT`.

- Every intent takes `FOR UPDATE` on the workspace's subscription row, then checks `commerce_mutations` for its key:
  same key + same request → the stored result (`REPLAYED`); same key + different request → 409 `IDEMPOTENCY_KEY_REUSED`.
- A module missing from a payload is never removed. Removal only through `SCHEDULE_MODULE_REMOVAL` (or a renewal applying a removal scheduled earlier).
- Plan changes touch only the base plan; items are untouched.
- Seats only grow outside renewal; reductions apply at renewal and release the most recent seat assignments first.
- After each intent the composed terms are mirrored into `terms`, `features`, `plan_code`, `plan_name`,
  `member_limit`, `storage_limit_mb`, `billing_mode` with a `subscription_events` row and a version bump.
- Legacy write paths on UNIFIED workspaces are routed through composition: `SubscriptionsService.applyPlan`
  (plan checkout, admin assignment, downgrades, trials) and `ModularSubscriptionService.apply/sync` (module checkout,
  renewals, admin seat changes, trials). Admin complimentary module grants use `GRANT_MODULE`. A whole-subscription
  status change is refused (409 `COMPOSED_SUBSCRIPTION`) while a base plan exists.

## Lifecycle (`commerce.constants.ts LIFECYCLE`)

| Status | Modules | Access | Note |
|---|---|---|---|
| TRIAL | yes | FULL | Until `trial_ends_at`, then GRACE_PERIOD; never becomes paid on its own |
| ACTIVE | yes | FULL | After `current_period_end` reads PAST_DUE |
| COMPLIMENTARY | yes | FULL | Open-ended when `current_period_end` is null |
| PAST_DUE / GRACE_PERIOD | yes | FULL | Until `grace_ends_at`, then EXPIRED |
| PENDING_PAYMENT / EXPIRED / CANCELLED | yes | READ_ONLY | Data kept; EXPIRED BLOCKED if `billing.expiredAccess = BLOCKED` |
| SUSPENDED (commercial) | yes | BLOCKED | Billing reachable |

Platform suspension is `workspaces.status = SUSPENDED`, separate from the commercial status (doc 06, DEC-496).

**Renewal alignment policy (Phase 01):** without a base plan, modules are co-terminus with the subscription period
(as before). With a base plan, a paid module carries its own paid window (`anchor = OWN`, `ends_at` = the period
paid for) and the plan's period is never moved by a module purchase. **Proration:** unchanged — mid-period additions
are prorated to the running period end by `ModularBillingService.quote`. **Expiry:** see validity above.

## Catalog and pricing contract (`commerce/catalog-contract.ts`)

Offers: base plans, modules, bundles, seats, capacity, AI packs, wallet top-ups; statuses DRAFT / PUBLISHED / ARCHIVED.
Purchasable by a customer = PUBLISHED, PUBLIC (plans) and a deliberately configured price (`price_configured` for
modules; a non-null cycle price for plans). A Super Admin may grant a DRAFT plan or module (`GRANT_MODULE`,
`CHANGE_BASE_PLAN`) without publishing it. Historical purchases keep their snapshot (`subscription_items.terms`,
`base_plan_terms`), so a later catalog change or archive never changes them. Pricing snapshots for future
fulfilment: the payment `intent` already stores the full quote; composition writes the quoted `terms` per module.
