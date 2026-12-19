# 10 — Master Prompt 02 report (2026-12-19)

**Status: partially implemented. Not production-ready.** (Update: the Super Admin Billing Console was built afterwards — see doc 11.) Uncommitted, not pushed, not deployed. The money paths
(wallet and split payments, reservations, coupons, reconciliation) are implemented and verified on PostgreSQL; large
parts of the prompt (Super Admin Billing Console, AI/notification wallet integration, unified invoice history,
billing-owner wallets) are **not** built. Each gap has its reason below.

## Implemented and verified

| Area | What | Evidence |
|---|---|---|
| Phase 01 consumption | Resolver, composition, ledger engine, precision re-verified | `unified-commerce-postgres` 29/29 |
| Suspension contract | Part 6 unit test aligned to DEC-496 (owner: 4 billing/read permissions; others: none) | `saas-platform` 57/57; Part 6 9/9 |
| Unified checkout | `CheckoutService`: server wallet contribution, quote expiry, pricing + subscription versions, stale-quote refusal; all portals route through it | checkout suite |
| Wallet-only payment | Order + debit + fulfil + invoice + receipt in one transaction; crash rolls everything back | checkout suite |
| Split payment | Reservation at order time; gateway/manual charged only the rest; settle on verified event; release on fail/cancel/expire; late success pays directly or flags `RECONCILIATION_REQUIRED` | checkout suite |
| Manual payments | Same order contract; amount check against the external part; concurrent approvals fulfil once | checkout suite |
| Coupons | Transaction-safe reservation fixes the "exhausted but honoured" abuse; cancel frees it | 3 concurrent → 1 |
| Zero value | Only server-priced zero; unpriced modules not purchasable | checkout suite |
| Restricted funds | Promo/prepaid never pay purchases; UI and API show eligible balance | checkout suite + UI |
| Reservations vs usage | Bucket-aware `freeBalances` used by usage holds and purchases | race test |
| Renewals | Two workers → one renewal order; renewals never debit the wallet without the customer choosing it | checkout suite |
| Reconciliation | Admin queue + idempotent retry endpoint | checkout suite |
| Customer `/billing` | Three primary tabs (Subscription & add-ons · Wallet & usage · Invoices & payments) with existing sections as sub-tabs; old `?tab=` links resolve; checkout wallet option with total / from wallet / still due; wallet panel with total, reserved, available-for-usage, available-for-purchases; orders show the wallet part and the reconciliation state; dead "Automation Studio" spend scope removed (backend has only NOTIFICATION) | signed-in browser walkthrough on a dev-DB copy |

## Test and build results (final run)

See the end of this file (filled from the last run). Required scenario coverage: 1 (plan via wallet), 2, 3, 4, 5–6
(Phase 01), 7, 8 (synthetic gateway), 9, 10, 11, 12, 13, 14, 15, 16, 19, 20 (one invoice per order under retries),
21–23 (Phase 01 + checkout), 24, 25 (Phase 01 migration suite + legacy suites), 26, 27 (`saas-platform`).
Not covered: 17/18 with AI (AI usage is not on the wallet — see below), 28 (frontend states verified manually for
loading/empty/order/wallet; no automated UI tests added).

## Security audit summary

- Cross-workspace: wallet spend, reservations and orders are per workspace; delegation is explicit (Phase 01).
- IDOR: every new path goes through the existing workspace-scoped portals and `assertBillingAction`; wallet use also needs `payments`.
- Price tampering: totals are always recomputed; client amounts are comparison-only.
- Coupon abuse: fixed (reservation under lock).
- Duplicate processing: event dedupe + payment row lock + order hold reference unique + idempotency keys.
- Webhook authenticity: unchanged adapters; amount/currency verified against the external part.
- Manual evidence: unchanged secure private storage, type/size validation, approval needs a reason.
- Precision: integer minor units everywhere; AI invoice fix from Phase 01.
- Admin boundaries: new admin endpoints use `payments.read` / `payments.manage` + `@Sensitive` + reason + audit.
- OTP provider status untouched.

## Not implemented — with the precise reason

| Item | Reason |
|---|---|
| Mixed carts (e.g. plan + modules + AI pack in one order) | Orders stay single-purpose; a combined intent needs a new fulfilment contract. Contradictory combinations are therefore impossible. |
| AI and notification usage paid from the unified wallet with AI spend controls (§15) | AI credits remain their own USD-nano ledger by decision (DEC-495); moving AI charges onto wallet holds changes AI billing semantics and needs an owner decision on currency and allowances. Notification usage already uses wallet holds. |
| Wallet auto-renewal with consent | No consent model exists; renewals never touch the wallet unless the customer chooses it at checkout. |
| Combined renewal for base plan + OWN-anchored modules | Carried over from Phase 01 (doc 08). |
| Refund of the wallet part of a split order | Refunds still cover the external part only; the wallet part would be refunded via the hold refund contract — not wired. |
| Unified order/financial document history across AI add-ons and wallet top-ups; billing profile changes | Existing invoice/receipt lists unchanged. |
| Mobile billing screens | Not updated; they keep using the same endpoints (new fields are optional), so they keep working without wallet payment. |
| OpenAPI export | Must be regenerated with `npm run openapi:export` at commit time (the working tree also holds other sessions' endpoints). |
| Live rehearsal / deployment | Needs owner authorization (AGENTS.md §4). |

## Deployment and rollback runbook (Phase 02 additions)

1. Deploy backend with migrations `20270208000000_unified_commerce_foundation` then `20270209000000_unified_checkout`
   (additive; `deploy-backend.sh` backs up first). Existing orders get `fulfillment_status = FULFILLED` when already fulfilled.
2. `commerce:migrate -- backfill --dry-run`, `backfill`, `validate` (doc 05). Wallet checkout works for LEGACY and
   UNIFIED workspaces alike; composition rules apply only to UNIFIED ones.
3. Configure gateways in sandbox mode; place a wallet-only, a split and a manual order on an internal workspace.
4. Switch internal workspaces (`switch --workspace`), then selected ones, then `--all`; re-run `validate` after each.
5. Push `web-frontend/` to its repository only after the backend is live (it sends the new optional fields).
6. Rollback: the new columns are additive and ignored by older code; `switch` rollback per workspace (doc 05).
   An order with a live reservation keeps it until it expires (48 h online, order validity for manual).

## Known limitations noticed in passing

- A cancelled manual order shows "Cancelled by customer &lt;user id&gt;" to the customer (pre-existing text in `closeOpen`).
- Jest prints "did not exit one second after" for suites that boot the app: `--detectOpenHandles` finds no open
  handle and the process exits shortly after; the delay is the Redis reconnect backoff with no local Redis.

## Final run (2026-12-19, local PostgreSQL 16, no `--forceExit`)

| Check | Result |
|---|---|
| Prisma validate / `migrate deploy` (test and dev-copy DBs) | OK |
| Backend `tsc -p tsconfig.build.json` | 0 errors |
| ESLint on new files | 0 problems |
| `unified-checkout-postgres` | 20/20 |
| `unified-commerce-postgres` | 29/29 |
| `modular-billing` · `billing-permissions-postgres` · `wallet-holds-postgres` | 32/32 · 6/6 · 3/3 |
| `saas-platform` | 57/57 |
| Backend unit tree (in band) | 1509/1509 (136 suites) |
| Web `tsc --noEmit` · `npm test` · `npm run build` | 0 errors · 394/394 · OK (131 routes) |
| Browser walkthrough (dev-DB copy, port 4321/3456) | Three tabs; checkout offered ₹250 cash (₹50 promo excluded); split order ₹3,006.40 = ₹250 reserved + ₹2,756.40 due; wallet panel total ₹300 / reserved ₹250 / usage ₹50 / purchases ₹0; cancel released the reservation |
