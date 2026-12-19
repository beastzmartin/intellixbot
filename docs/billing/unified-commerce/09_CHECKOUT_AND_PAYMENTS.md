# 09 — Unified checkout, payments and order states (Master Prompt 02, DEC-497)

## One pipeline

Every customer purchase — plan, seats, modules (incl. bundles), workspace/member allowances, renewals — is priced
server-side by its existing quote function, then goes through `CheckoutService` (`saas/billing/checkout.service.ts`)
and is ordered and fulfilled by `BillingService`. No second checkout engine exists. Client input is limited to the
products, a coupon code, the payment method and three *comparison* fields; none of them can set a price.

| Request field | Meaning |
|---|---|
| `provider` | `ONLINE` (configured gateway), `MANUAL` (UPI / bank transfer), `WALLET` (the wallet must cover everything) |
| `useWallet` | Pay what the eligible wallet balance covers; the **server** decides the amount |
| `expectedTotalMinor` | Total the customer saw; a different server total → `409 QUOTE_CHANGED` (with the new quote) |
| `expectedSubscriptionVersion` | Subscription version of the quote; any change since → `409 QUOTE_CHANGED` |

Endpoints (unchanged paths, new optional fields): `POST /workspaces/:id/billing/modular/{quote,checkout}`,
`…/modular/allowances/{quote,checkout}`, `…/modular/renewal`, `POST /workspaces/:id/billing/{quote,checkout}` (plans),
`…/billing/seats/checkout`. Every quote now carries `checkout: { wallet: { eligibleMinor, contributionMinor,
payableMinor, category }, totalMinor, payableMinor, currency, pricingVersion, subscriptionVersion, expiresAt }`
(expiry 15 minutes). Paying with the wallet additionally requires the `billing.payments.make` right.

Super Admin (new): `GET /platform/billing/reconciliation` (`payments.read`) and
`POST /platform/billing/orders/:id/retry-fulfilment` (`payments.manage`, sensitive, reason required).

## Order record and the four statuses

An order is a `payments` row. `amount_minor` = what is owed externally (gateway or manual); `wallet_minor` = the
wallet part; total = both. The statuses are kept apart:

| Status | Where | Values |
|---|---|---|
| Payment | `payments.status` | CREATED, PENDING, UNDER_REVIEW, SUCCEEDED, FAILED, CANCELLED, EXPIRED, (PARTIALLY_)REFUNDED |
| Fulfilment | `payments.fulfillment_status` | PENDING, FULFILLED, RECONCILIATION_REQUIRED |
| Wallet part | `wallet_holds` (`reference = order:<paymentId>`, scope ORDER) | HELD, COMMITTED, RELEASED, EXPIRED |
| Invoice | `workspace_invoices.status` | OPEN, PAID, VOID, REFUNDED |

Order state (derived): Created → Awaiting payment (PENDING) → Manual review (UNDER_REVIEW) → Paid + Fulfilled;
or Failed / Cancelled / Expired (reservation RELEASED, invoice VOID); or **Paid, reconciliation required** (external
money received, wallet part could not be settled, nothing granted).

## Flows

**Wallet only** (`provider: WALLET` or `useWallet` covering the total): one database transaction creates the order,
debits the eligible buckets (cash for purchases), fulfils, writes the invoice and receipt and the audit entry. An
interruption rolls back all of it (tested by injecting a crash during fulfilment: no debit, no order, no grant).

**Split** (wallet + gateway or manual): the order is created and the wallet part reserved in the same transaction,
*before* the customer is sent to the gateway or shown payment instructions. The gateway is asked only for the rest.
When the provider event (or a manual approval) is verified, fulfilment locks the order row, settles the wallet part
(commits the reservation, or pays directly if the reservation lapsed and the money is still free), and only then
grants. If the money is no longer there the order becomes `RECONCILIATION_REQUIRED` and nothing is granted; support
retries after a top-up or refunds. Failed, cancelled and expired orders release the reservation.

**Zero value**: only when the *server* prices the order at 0 (a configured free module, a 100% eligible coupon).
Unpriced modules are not purchasable at all (`price_configured`); a client cannot send a total; wallet recharges can
never be zero or paid from the wallet.

## Coupons

Reserved when the order is created, under the coupon row lock: redemptions + open unexpired orders using it may not
pass the global or per-customer limit (`COUPON_EXHAUSTED`, `COUPON_LIMIT_REACHED`). Abandoned orders stop counting
when they expire (manual) or after 48 h (online); cancelling frees the coupon at once. Redemption is still recorded
at fulfilment. `moduleCodes` restrictions are unchanged.

## Webhooks

Unchanged and re-verified: signatures per the installed Razorpay/Stripe adapters, `(provider, event_id)` dedupe,
order matched by provider order/payment id, amount and currency must equal the external part (a substituted amount
is ignored and flagged `AMOUNT_MISMATCH`), fulfilment idempotent under the payment row lock. A front-end success
callback never fulfils.

## Bucket accounting with reservations

`freeBalances` (`commerce/wallet-policy.ts`): order reservations are taken from the buckets their category may use
(cash), usage holds from PROMO → PREPAID → CASH. Usage reservations (`CentralWalletService.reserve`) and purchases
(`WalletLedgerEngine`) both use it, so neither can take money the other reserved. Usage code can never commit an
order reservation.
