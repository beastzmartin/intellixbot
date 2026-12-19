# 01 — Existing billing dependency inventory (as found on 2026-12-19)

Paths are under `backend/src/modules/` unless stated. Counts are call sites outside the defining file.

## The five subsystems before Phase 01

| Subsystem | Tables | Writer(s) | Unit |
|---|---|---|---|
| Base plans | `subscription_plans`, `plan_entitlements`, `workspace_subscriptions` (`plan_id`, `terms`, `seats`, `billing_mode='PLAN'`) | `saas/core/subscriptions.service.ts` (`applyPlan`, `change`, `ensure`) | INR minor (Int) |
| Modular subscriptions | `billing_modules`, `module_bundles`, `subscription_items`, `module_seat_assignments` (`billing_mode='MODULAR'`) | `saas/modular/modular-subscription.service.ts` (`apply`, `sync`, seats), `modular-billing.service.ts` (quote, trial, renewals), `modular-admin.service.ts` (catalog, complimentary, seats) | INR minor |
| Capacity allowances | `platform_allowance_grants` | `saas/core/allowances.service.ts`, `billing.service.ts` (ALLOWANCE fulfilment), `modular-admin.service.ts` | count; INR minor for purchases |
| Workspace wallets | `wallets` (PROMO/PREPAID/CASH), `wallet_transactions` (append-only trigger), `wallet_holds`, `wallet_spend_controls`, `wallet_alert_configs` | `saas/core/wallets.service.ts` (single writer), `central-wallet.service.ts` (reserve/commit/release/expire/refund/reconcile), `metering.service.ts` | INR minor |
| AI credits | `ai_credit_accounts` (INCLUDED/TRIAL/PURCHASED), `ai_credit_entries` (+POSTPAID), `ai_addon_plans`, `ai_addon_orders`, `ai_billing_requests`, `ai_price_snapshots`, `ai_fx_rates`, `ai_requests` | `ai/management/ai-credits.service.ts`, `ai-billing.service.ts`, `ai-ops.service.ts` | USD nanos (BigInt) |

The defect class: `subscriptions.service.ts applyPlan()` marked every module `REMOVED`; `modular-subscription.service.ts
sync()` set `planId = null`. Each side destroyed the other, so plan + modules could not coexist.

## Payments and orders

- `saas/billing/billing.service.ts` — quotes, `checkout`, `fulfil` (row lock on `payments`, `fulfilledAt` guard), webhooks (`payment_events` unique `(provider, event_id)`), refunds, invoices/receipts, `recordOffline`.
- `saas/billing/gateways.ts` — Razorpay, Stripe. `saas/modular/manual-payments.service.ts` — UPI/bank submissions and review.
- `saas/billing/coupons.service.ts` — coupons incl. `module_codes` (preserved). `saas/billing/affiliates.service.ts`.
- Super Admin: `saas/platform/commerce.service.ts` (`assignPlan`, `assignUserPlan`, `adjustUserWallet`, coupon CRUD), `platform.controller.ts`, `directory.service.ts`.

## Scheduled jobs touching money or entitlements

`saas/platform/saas-scheduler.service.ts` (renewals, allowance renewals, order expiry, hold expiry, seat release),
`ModularBillingService.issueRenewals/expireOrders/issueAllowanceRenewals`, `CentralWalletService.expireHolds`,
`ModularSubscriptionService.releaseInactive`, AI monthly included refresh (`AiCreditsService.refreshAccount`, lazy).

## Entitlement checks (direct and indirect)

`EntitlementsService` (`saas/core/entitlements.service.ts`) is the only resolver; `AuthorizationService`
(`rbac/services/authorization.service.ts`) combines it with membership, RBAC and suspension.

| Call | Sites |
|---|---|
| `forWorkspace` | 41 |
| `assertCapacity` | 25 |
| `assertFeature` | 13 |
| `remaining` | 6 |
| `assertStorage` | 5 |
| `hasSeatFor` | 4 |
| `hasFeature` | 2 |

Readers of the legacy columns: `billingMode` in `hrms/services/hrms-access.service.ts`, `automations/services/automation-rules.service.ts`,
`saas/platform/attendance-governance.service.ts`, `directory.service.ts`, `modular-portal.service.ts`; `features`/`memberLimit`
mirrors in older readers. All keep working: the unified engine mirrors composed terms into those columns.

## Wallet consumers

`notifications/services/notification-delivery.service.ts` and `notification-command-center.service.ts` (holds for
NOTIFICATION scope), `saas/customer/portal.service.ts`, `wallet-alert.service.ts`, `billing.service.ts` (WALLET recharge/refund),
`saas/platform/commerce.service.ts` (admin adjustments).

## AI consumers

`ai/management/ai-ops.service.ts` (preflight → `checkBeforeRequest` → provider → `debitRequest`), `ai-billing.service.ts`
(add-ons, requests, usage invoices), `ai-control-*` (admin), voice/Voice-to-Task/Assistant use the same ops path.

## Frontend dependencies (unchanged in Phase 01)

`web-frontend/src/components/billing/ModularBilling.tsx`, `PersonalBilling.tsx`, `src/lib/api/billing.api.ts`,
`ai-billing.api.ts`, Super Admin pages `components/admin/pages/{commerce,accounts,workspace-drawer}.tsx`; mobile
`features/billing` reads the same endpoints.
