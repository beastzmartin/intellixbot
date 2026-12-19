# 11 — Super Admin Billing Console (Master Prompt 02 §18–21, DEC-498)

## Structure

The former "Billing" and "Monetization" menu groups and the AI "Credits & Billing" page are one **Billing Console**
menu group. Every page keeps its existing URL (`/super-admin/<path>`), so bookmarks keep working; a section bar on
top of each console page groups them:

| Section | Pages (path) |
|---|---|
| Overview | Billing overview (`billing`, new) · Revenue (`billing/revenue`) |
| Catalog | Subscription plans (`plans`) · Modules & pricing (`billing/modules`) |
| Subscriptions | `subscriptions` |
| Wallets & usage | Wallets & credits (`wallets`) · Usage & limits (`usage`) · AI credits (`ai/billing`, moved, not duplicated) |
| Orders & invoices | Orders & payments (`payments`) · Invoices (`invoices`) |
| Verifications | Payment verification (`billing/verifications`) |
| Coupons | Coupons (`coupons`) · Affiliates (`affiliates`) |
| Reconciliation | Reconciliation & audit (`billing/reconciliation`, new) |
| Configuration | Payment methods (`billing/methods`) · Billing settings (`billing/settings`) |

AI model configuration, providers, limits and safety stay in the AI Control Center. The Customer Directory stays
under Customers (billing customers are linked from the drawers). Data: `web-frontend/src/lib/admin/billing-console.ts`;
a test fails if a page is listed twice or an old URL stops resolving.

## Overview — metric definitions (`GET /platform/billing/overview`, `analytics.read`)

Every metric is returned with its definition and shown beside it. None is fabricated; there are no growth percentages.

| Metric | Definition |
|---|---|
| Active paid subscriptions | ACTIVE / PAST_DUE / GRACE_PERIOD with a recurring price above zero; complimentary and trials excluded |
| Trials / Complimentary | Effective TRIAL; COMPLIMENTARY subscriptions + live complimentary module grants (never revenue) |
| Recurring revenue (estimate) | Monthly equivalent of agreed terms of paying subscriptions; labelled an estimate, not cash |
| Collected, last 30 days | Fulfilled orders: external part + wallet part; **wallet top-ups excluded** (a liability) |
| Payment success | Paid ÷ (paid + failed + cancelled + expired) over orders created in 30 days |
| Pending verifications / Outstanding / Pending refunds | Manual submissions to review; unpaid orders; provider refunds not confirmed |
| Wallet liabilities | Balances per bucket (CASH = owed money; PREPAID/PROMO = usage credit, not cash) and reservations |
| AI, last 30 days | Charged credits vs provider cost, USD nanos, not converted |
| Failed fulfilment / Reconciliation exceptions | `RECONCILIATION_REQUIRED` orders; exceptions in the latest VALIDATE run |
| Upcoming renewals | Paying periods and paid OWN-anchored modules ending within 14 days |

Fix included: the existing Revenue analytics summed every succeeded payment, so **wallet top-ups were counted as
revenue** and wallet-paid purchases were missed. Both the Revenue page and trial-conversion now use external + wallet
part and exclude `WALLET` purchases.

## Reconciliation & audit (`billing/reconciliation`)

- Orders needing reconciliation + **Retry** (`payments.manage`, reason, step-up): the idempotent fulfilment runs
  again; while the wallet is still short nothing changes.
- Wallet ledger check (`wallets.read`): `WalletLedgerEngine.reconcile` issues.
- Migration/validation runs with their exceptions; **Run validation** (read-only, `payments.manage`, reason, step-up).

## Workspace drawer → "Plan, modules & wallet" (`subscriptions.read`)

Engine, base plan, status, cycle, period or "no end date", every module with its source (paid / bundle /
complimentary / trial), validity and scheduled removal; wallet buckets, reservations and what is spendable for
purchases vs usage; AI buckets; open and unsettled orders (link to verification); recent invoices; the append-only
entitlement history.

Quick actions (`subscriptions.manage`, `@Sensitive` step-up, mandatory reason, audit entry, idempotency key):
assign/change base plan as **Complimentary, Trial, Pending payment or Direct active grant** (draft plans allowed),
grant module (optional end date), add seats, schedule/cancel removal, switch to the unified engine (only on proven
parity) or roll back. Plan and module changes require the unified engine so other modules are never removed. A
direct grant creates no payment, invoice, or revenue. Wallet credit/debit and user-targeted plan/wallet actions
are the existing drawer actions (unchanged; the user drawer already requires choosing the target workspace).

Endpoints: `GET /platform/billing/workspaces/:id/commerce`, `POST …/intents` (Idempotency-Key required),
`POST …/engine`, `GET /platform/billing/migration-runs[/:id]`, `POST /platform/billing/validate`,
`GET /platform/billing/wallet-reconciliation`.

## Found and fixed during live verification

The first VALIDATE run from the console on the dev-DB copy reported a workspace whose module trial had ended a few
hours earlier: legacy kept the 5-member trial cap, the unified resolver lifted it. A workspace switched during its
trial would therefore have gained unlimited members at trial end without paying. The resolver now keeps module-trial
rules until something is paid (all valid module sources TRIAL); unit-tested, and the copy validates clean again.

## Verification (2026-12-19, local PostgreSQL 16)

Backend `tsc` 0 errors, ESLint 0 on new files; PostgreSQL: `billing-console-postgres` 5/5, `unified-checkout-postgres`
20/20, `unified-commerce-postgres` 29/29, `modular-billing` 32/32, `billing-permissions-postgres` 6/6,
`wallet-holds-postgres` 3/3, `saas-platform` 57/57; backend unit 1510/1510; web type-check 0, tests 398/398, production
build OK (131 routes). Signed-in Super Admin walkthrough on the dev-DB copy: console menu and section bar, overview
cards with definitions, Run validation (step-up re-verification required, run + exceptions drawer), drawer commerce
tab, complimentary module grant (no payment or invoice created).
