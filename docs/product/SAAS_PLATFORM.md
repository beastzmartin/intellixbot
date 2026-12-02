# SaaS Platform & Super Admin

Panel: `/super-admin` (web), `/api/v1/platform/*` (API). Customer side: `/billing`, `/support`, `/affiliate`, public pages `/`, `/features`, `/pricing`, ...

## Access
- Platform administrators are rows in `platform_admins`, unrelated to workspace roles. No registration, no default password.
- Every request needs: active session, active administrator, two-factor proven in the session (default 12 h), the route's permission. Sensitive actions also need a credential proven in the last 10 minutes. Optional `PLATFORM_ADMIN_ALLOWED_IPS`.
- Local development only: `PLATFORM_ADMIN_MFA_OPTIONAL=true` lets administrators without two-factor in. An account with two-factor on must still prove it.
- First owner: `cd backend && npm run platform:grant-owner` (server access required; one primary owner enforced by the database).
- Nobody can grant or keep more than they hold, change their own access or role, or touch the primary owner.
- Roles: Platform Owner, Super Admin, Support, Billing, Technical, Sales, Read-Only Auditor, plus custom roles.

## Effective access
Platform availability (feature flag) + subscription entitlement + workspace modules + user permission. `EntitlementsService` owns the first two; `AuthorizationService` combines all four for permissions, navigation, dashboards, and search. `JwtAuthGuard` also gates requests by workspace, task, or project. A flag can only narrow access.

| Subscription state | Access |
| :-- | :-- |
| TRIAL, ACTIVE, COMPLIMENTARY | Full |
| PAST_DUE, GRACE_PERIOD | Full until the grace period ends (`saas.graceDays`, default 7) |
| PENDING_PAYMENT, EXPIRED, CANCELLED | Read-only: view, export, pay, remove people, revoke, archive |
| SUSPENDED (subscription or workspace) | Blocked, except billing and support |

Limits stop new records only. Nothing is ever deleted by a downgrade, expiry, flag, or suspension. Dates are evaluated on read, so access never depends on the scheduler.

## Plans
- Terms are copied to the subscription when bought. Editing a plan changes existing subscribers only with "migrate" (features and limits; prices stay).
- Seeded: FREE (published), STARTER/PROFESSIONAL/BUSINESS/ENTERPRISE (drafts without prices), PERSONAL and GRANDFATHERED (system).
- Migration policy: workspaces created before `saas.migratedAt` become GRANDFATHERED / COMPLIMENTARY with every feature and their previous seat limit. New business workspaces get `saas.defaultPlanCode`. Personal workspaces have no subscription.

## Payments
- Hosted checkout: Razorpay Payment Links or Stripe Checkout. Card data never reaches the server.
- Fulfilment happens only from a signed webhook, a server-side provider lookup, or an audited offline record; amount and currency must match; once per payment.
- Renewals are paid by the customer (7- and 1-day reminders). Automatic recurring charges are not implemented.
- Upgrades credit the unused part of the paid period. Downgrades and seat reductions start at renewal. Refunds do not change the subscription.

## Wallet
CASH, PREPAID, PROMO. Append-only ledger (database trigger), non-negative balance (CHECK), unique reference per change. Usage spends PROMO, then PREPAID, then CASH.

## Privacy
Administrators see account metadata only. Personal workspace names and content are never returned. Support access is requested, customer-approved, scoped, time-limited, read-only, and audited. Message logs hold no content and masked recipients.

## Audit
`platform_audit_logs`: append-only trigger plus SHA-256 chain; "Verify integrity" recomputes it.

## Modular billing
Per-module subscriptions, seats, trials, manual payments and the billing console are described in `docs/product/MODULAR_BILLING.md`. Workspaces with `billing_mode = MODULAR` use module items instead of a plan; everything above about access, limits and payments still applies.
