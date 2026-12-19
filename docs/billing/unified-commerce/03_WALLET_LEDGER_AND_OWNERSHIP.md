# 03 — Wallet ledger and ownership specification

## Ledger

- **Single writer:** `WalletsService.apply` writes one `wallet_transactions` row and one balance update per change,
  under a row lock. The table is append-only (trigger `wallet_transactions_append_only`); `wallets.balance_minor`
  has `CHECK >= 0`; amounts are positive integers of minor units. A balance is never written without its ledger row.
- **Signed by direction:** CREDIT/DEBIT rows with `balance_after_minor`; reconciliation proves
  `balance = Σcredit − Σdebit` and `balance = last balance_after` per wallet.
- **New metadata (nullable, DEC-493):** `currency`, `operation_type` (TOP_UP, SPEND, HOLD_COMMIT, REFUND, REVERSAL,
  ADJUSTMENT, PROMOTION), `spend_category`, `correlation_id`, `related_type`/`related_id`, `billing_owner_id`
  (BillingCustomer), `attributed_workspace_id`. Existing rows keep nulls; nothing is rewritten.
- **Idempotency:** every row has a unique `reference`. Engine spends use `spend:<key>:<bucket>`; holds use
  `hold:<ref>:<bucket>`; refunds `refund:<key>:<bucket>`.

## Buckets (`BUCKET_POLICY`)

| Bucket | Funded by | Pays for | Refundable as money |
|---|---|---|---|
| PROMO | Coupons, platform promotions | Notification usage only | No |
| PREPAID | Purchased usage credit | Notification usage only | No |
| CASH | Verified recharges | Notification usage, subscriptions, modules, allowances, AI packs | Yes (via payment refund) |

Priority `PROMO → PREPAID → CASH`, applied **only across buckets eligible for the category** (`planSpend`).
Promotional credit therefore can never become cash or pay for a subscription. No negative spendable balance; no
postpaid credit facility exists for wallets (AI postpaid is a separate, invoiced liability — doc 04).

## Holds (unchanged contract, re-verified)

`CentralWalletService.reserve` → `commit` (debits PROMO→PREPAID→CASH, never more than held) → `release` / `expireHolds`
→ `refund` (newest money first, per-key idempotent). All take `lockAll` on the workspace's three wallets in a fixed
order, so they serialize without deadlocks. An expired hold only changes its status; it never credits anything, so it
cannot create funds. `WalletLedgerEngine.spend` and admin debits respect active holds (`respectHolds`).

## Ownership and tenant isolation

- **Default and only automatic rule:** a wallet belongs to its workspace. Existing funds stay in their workspace.
- **Billing owner:** the workspace's `BillingCustomer` (`workspace_subscriptions.customer_id`), recorded on each engine spend.
- **Delegation** (`wallet_spend_delegations`): one workspace may spend another's wallet only with an ACTIVE row naming
  both, the same billing customer on both subscriptions, an allowed category, and within a monthly limit (checked
  under the owner's wallet locks). One active row per pair (partial unique index); revoked rows stay for history.
  Shared members or a shared owner alone grant nothing.
- **Personal workspaces** have no business wallet (`PERSONAL_WALLET_INELIGIBLE`) and no paid business subscription.
- **Ownership changes** never move money: nothing in Phase 01 transfers balances between workspaces.
- **Transfers between workspaces** (moving a balance) are **not implemented**: they need a product decision on
  refundability and tax of moved cash (Phase 02 blocker, doc 08).
- Ordinary members cannot reach any of this: the engine has no HTTP endpoint in Phase 01; existing endpoints keep
  their `billing.manage` / platform permission checks.

## Reconciliation (`WalletLedgerEngine.reconcile`)

Central checks (balance vs ledger, hold debits/refunds, stale holds) plus: last running balance, legacy
`wallet_balance_cents` mirror vs CASH, active holds vs the money behind them. Results feed the VALIDATE report.
