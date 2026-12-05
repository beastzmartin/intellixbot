# Modular Subscription & Billing

Per-module subscriptions with per-seat pricing, free trials, manual (UPI / QR / bank transfer) payments with platform verification, invoices and receipts. Extends the SaaS platform in `docs/product/SAAS_PLATFORM.md`; plan-based billing keeps working for workspaces on plans.

- Backend: `backend/src/modules/saas/modular/`
- Migration: `backend/prisma/migrations/20261211000000_modular_billing/`
- Web: `/billing` (workspace), `/super-admin/billing/*` (platform)
- Tests: `backend/test/unit/modular-pricing.spec.ts`, `backend/test/e2e/modular-billing.e2e-spec.ts`

## Concepts

| Thing | Table | Notes |
| :-- | :-- | :-- |
| Module | `billing_modules` | Code, entitlement keys it unlocks, base fee and per-seat price for monthly and yearly, standing discount, min / included / max seats, trial eligibility. DRAFT → PUBLISHED → ARCHIVED. Seeded: `TASK_MANAGEMENT`, `ATTENDANCE_MANAGEMENT` as unpriced drafts. New modules can be added from the console. |
| Bundle | `module_bundles` | A discount when every listed module is on the order. Only the single best bundle applies. |
| Subscription item | `subscription_items` | One module on a workspace subscription with the agreed price terms (snapshot), seats, seats from renewal, optional negotiated price (`custom_terms`). |
| Seat | `module_seat_assignments` | A member who may use a module. |
| Payment method | `payment_method_configs` | UPI, QR code (image), bank transfer, other. |
| Submission | `manual_payment_submissions` | A customer's UTR / reference, amount, date and proof for one order. |
| Receipt | `payment_receipts` | One per successful payment. Append-only. |
| Trial claim | `trial_claims` | Hashed owner account, verified phone, verified email and GSTIN that already used a trial. |

`workspace_subscriptions.billing_mode` is `PLAN` or `MODULAR`. A modular subscription keeps the same lifecycle columns and states as plans; its `terms` snapshot is rebuilt from the items so the one entitlement engine serves both.

## Pricing (pure functions in `pricing.ts`)

For one module and one cycle: `base + seatPrice × max(0, max(seats, minSeats) − includedSeats)`, minus the module discount. Then the best complete bundle, then a coupon (percent or fixed, may be limited to modules), then tax on the net:

- GST: CGST + SGST when the buyer's state code (from billing address, or the first two digits of the GSTIN) equals the seller's; otherwise IGST; none when the buyer's country differs (export).
- FLAT: one tax line. NONE: no tax.

Amounts are integer minor units. Prorations round charges up.

| Situation | Price |
| :-- | :-- |
| New purchase, reactivation, trial conversion | One full cycle from the moment payment is confirmed |
| Adding modules or seats while a paid period runs | Only the addition, for the time left, measured against one cycle length (an early-renewed period is charged for all of its remaining time) |
| Fewer seats, removing a module, monthly ↔ yearly | Scheduled for renewal, never charged now; cannot go below assigned seats |
| Renewal | Agreed terms (or negotiated price) with scheduled changes applied |

## Lifecycle

States: TRIAL, PENDING_PAYMENT, ACTIVE, PAST_DUE, GRACE_PERIOD, EXPIRED, SUSPENDED, CANCELLED (plus COMPLIMENTARY). Dates are evaluated on read, so access never waits for a job.

- Trial: admin sets length, member limit (also seats per module), withheld features, and which modules are eligible. One trial per owner account, verified phone, verified email and GSTIN, ever, enforced by a unique index.
- Trial or period end → grace period (full access, `saas.graceDays`) → expired.
- Expired / cancelled: read-only by default; `billing.expiredAccess = BLOCKED` blocks everything except billing. Data is never deleted.
- An order placed while expired moves the subscription to PENDING_PAYMENT until verified.

## Seats and access

For modular workspaces the authorization service checks seats for every permission that belongs to a seat-holding module (`EntitlementsService.seatDenial`). Members without a seat keep their account, core features (`billing.modular.coreKeys`, default employees, departments, clients, integrations, advanced security) and billing, but not the module; navigation hides it. Explicit checks return `403 SEAT_REQUIRED` with the module name.

Assignments lock the item row, so concurrent assignments never exceed purchased seats (`409 SEAT_LIMIT_REACHED`). Only active members can hold a seat. Seats of members who leave are released by the scheduler. When seats shrink at renewal, the newest assignments are released first. The owner gets a seat automatically when one is free.

## Manual payments

1. Checkout with provider `MANUAL` creates a `payments` row (status `PENDING`, `expires_at`) and an **OPEN invoice**. Idempotency-Key supported. Only one open order per workspace: a new one cancels unpaid older ones; an order under review blocks new ones.
2. The customer submits method, reference (UTR), exact amount, date paid, optional note and proof (PNG, JPEG, WebP or PDF ≤ 10 MB, stored privately; blocked from the generic file routes). The order moves to `UNDER_REVIEW`.
3. A platform administrator with `payments.manage` reviews it in Payment verification:
   - **Approve**: claims the submission atomically, then fulfils the order exactly once (row lock, amount and currency check). The invoice becomes PAID with the actual service period and a receipt is issued.
   - **Request correction**: the order reopens for a new submission (validity extended to at least 3 days).
   - **Reject**: the order is cancelled and its invoice voided.
   A reviewer cannot approve an order they placed or submitted. Every decision needs a reason and is written to the hash-chained platform audit log.
4. A transaction reference can back only one live or approved submission platform-wide (partial unique index).

Unpaid orders lapse after `billing.manual.orderValidityDays`; their invoices are voided. Renewal invoices are issued `billing.renewalNoticeDays` before the period ends, once per period.

Online gateways (Razorpay, Stripe) use the same orders and intents through the existing provider interface; `provider: ONLINE` at checkout routes there.

## Invoices and receipts

Numbers come from yearly counters (`billing.invoicePrefix`, `billing.receiptPrefix`). A database trigger makes invoices immutable: amounts, lines, tax, parties and number never change; only an OPEN invoice may change status, payment date and service period; VOID and REFUNDED are final; PAID invoices cannot be deleted. Receipts are append-only. Both are downloadable as PDF.

## Notifications

Sent through the central notification engine (in-app, email, WhatsApp as configured per event): `billing.invoice_issued`, `billing.payment_submitted`, `billing.payment_confirmed`, `billing.payment_rejected`, `billing.payment_correction`, `billing.order_expired`, `billing.subscription_changed`, plus the existing `subscription.expiring` reminders.

## Background jobs (`SaasSchedulerService`, leased, every minute)

Lifecycle sweep, ending reminders, renewal invoices, lapsing unpaid orders, releasing seats of people who left.

## APIs

Workspace (`billing.view` to read, `billing.manage` to change), under `/api/v1/workspaces/:workspaceId/billing/modular`:
`GET /`, `POST /quote`, `POST /checkout`, `POST /renewal/quote`, `POST /renewal`, `POST /trial`, `POST /schedule`, `GET|POST /seats`, `POST /orders/:id/cancel`, `POST /orders/:id/submissions` (multipart), `GET /submissions/:id/proof`, `GET /methods/:id/qr`, `GET /receipts/:id/pdf`.

Platform, under `/api/v1/platform/billing` (platform MFA guard; sensitive actions need a fresh credential):
`GET analytics`; `GET|POST modules`, `PUT modules/:id`, `POST modules/:id/status`; same for `bundles`; `GET|PUT settings`; `GET|POST methods`, `PUT methods/:id`, `POST|GET methods/:id/qr`; `GET verifications`, `GET verifications/:id`, `GET verifications/:id/proof`, `POST verifications/:id/decide`; `GET workspaces/:id`, `POST workspaces/:id/complimentary`, `POST workspaces/:id/extend`, `PUT workspaces/:id/pricing`, `PUT workspaces/:id/seats`. Refunds and credit adjustments use the existing `payments/:id/refund` and `workspaces/:id/wallet/adjust`.

## Analytics

MRR from agreed terms of paying subscriptions (yearly ÷ 12, bundles applied; trials and complimentary excluded), ARR = MRR × 12, paying workspaces, seats bought and assigned, outstanding orders, verification queue, trial conversion (90 days), churn (30 days), collected revenue per month net of refunds, MRR by module.

## Settings (`/super-admin/billing/settings`)

Trial on/off, length, member limit, withheld features; grace days; access after expiry; manual payments on/off, days to pay, renewal notice; currencies; tax mode and rate; seller name, address, GSTIN, state, country, SAC; invoice and receipt prefixes.

## Unified Billing section and permissions (2026-12-05)

### Where billing lives

- **Web `/billing`** is the one billing page. Tabs: Overview, Plans (plan-based subscriptions only), Modules, Seats, Usage and limits, AI credits, Wallet, Payments and invoices, Billing details. Tabs are linkable (`/billing?tab=ai`). Settings → "AI usage & billing" and AI notification links now redirect to `/billing?tab=ai`; Settings → "Billing & Plan" links here.
- **Personal workspaces** see a free-plan page: limits and usage, included features and AI credits from the hidden system `PERSONAL` plan (edit it in Super Admin → Subscription Plans), plus "Create a business workspace". Every purchase endpoint answers `400 NO_SUBSCRIPTION` for a personal workspace, and no subscription row is ever created for one.
- **Mobile Account → Billing** is read-only (store billing rules; see Part 22 in `mobile-frontend/docs/NEXT_PARTS_MASTER_PROMPTS.md`): subscription status, open orders, modules and seats, limits, wallet, AI credits and invoices. Buying, paying, seats and details are done on the web.

### Permissions

`billing.view` reads billing and never allows a financial change. `billing.manage` still allows everything. Granular keys let an owner hand out one action:

| Action | Permission | Endpoints |
| :-- | :-- | :-- |
| Subscription | `billing.subscription.manage` | plan quote/checkout/change/trial/cancel/resume; modular quote/checkout/renewal/trial/schedule |
| Seats | `billing.seats.manage` | seats quote/checkout/reduce; modular seat assignment |
| Payments | `billing.payments.make` | wallet recharge; modular order cancel and payment submission |
| Invoices | `billing.invoices.download` | invoice and receipt PDFs (workspace and AI) |
| Details | `billing.details.update` | `PATCH /billing/details` |
| AI requests | `billing.ai.request` | AI credit / limit requests (also `ai.manage`) |

Both billing overviews return `permissions` (`view`, `manage` and the six actions) so screens hide what the person cannot do; the server enforces every action (`403 BILLING_ACTION_FORBIDDEN`). Helper: `backend/src/modules/saas/core/billing-rights.ts`.

Migration `20261221000000_billing_granular_permissions` (data only) gives `billing.invoices.download` to every role that already had `billing.view`, including custom roles, so nobody loses invoice downloads. The system Admin role gets it by default.
