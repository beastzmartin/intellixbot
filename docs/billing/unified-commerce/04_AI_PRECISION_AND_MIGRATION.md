# 04 — AI monetary precision and migration specification

## Representations (DEC-495)

| Quantity | Representation |
|---|---|
| Customer billing currency (wallets, orders, invoices) | Integer minor units (paise/cents), `Int` columns |
| Provider cost | USD nanos (1e-9 USD), `BigInt` (`ai_requests.cost_nanos`) |
| Raw usage | tokens / audio seconds / speech chars on `ai_requests` (never priced in place) |
| Exact internal cost and customer charge | USD nanos (`cost_nanos`, `charged_nanos`, `ai_credit_entries.amount_nanos`) |
| FX rate | `ai_fx_rates.rate` `Decimal(14,6)`, effective-dated; snapshot = the rate in force at the entry time |
| Pricing version | `ai_price_snapshots` per model + `markup_bps`/`fixed_fee_nanos`/`rate_bps` on each entry |
| Rounding | Once, at settlement of an aggregate (monthly invoice), always up, exact integer arithmetic |

Never: JavaScript floating point in a money path; rounding each AI event into paise; repricing a completed entry
(entries are never rewritten; corrections are new ADJUSTMENT/REFUND entries).

## Fix shipped in Phase 01

`ai/management/ai-billing.service.ts usageInvoice` summed `amount_nanos * rate` as `float8`, divided in JS and applied
`Math.ceil(amount * 100)`. Ceil turns float noise into an extra paisa (0.1 + 0.2 USD at 100 INR/USD → 3001 paise
instead of 3000; reproduced in `test/unit/unified-commerce.spec.ts`). Now: PostgreSQL `NUMERIC` sum as text →
`rateScaledNanosToMinorCeil` (BigInt) for INR, `usdNanosToCentsCeil` for USD (`saas/commerce/money.ts`).

## What each AI bucket really is (`AI_BUCKET_CLASSIFICATION`)

| Bucket | Kind | Money? | Expires | Refundable |
|---|---|---|---|---|
| INCLUDED | Plan allowance | No | Monthly (`included_period`) | No |
| TRIAL | Expiring trial credit | No | `trial_expires_at` | No |
| PURCHASED | Prepaid usage credit (bought via approved add-on/request) | Yes, but usage-only | Never | No |
| POSTPAID | Outstanding liability, invoiced monthly | Yes (owed) | Invoiced | n/a |

Decision: AI balances are **not** moved into wallets. They are not economically interchangeable with wallet cash or
with each other, so merging would either create refundable money out of allowances or destroy restrictions.
Pending AI add-on orders, billing requests, approved invoices and postpaid liabilities are untouched; VALIDATE reports
their counts and totals and checks every account against its ledger (`AI_BALANCE_LEDGER_MISMATCH`,
`AI_NEGATIVE_BUCKET`).

## Unified AI usage authorization and settlement (existing flow, mapped and re-verified)

| Step | Where |
|---|---|
| 1 Workspace, entitlement, AI permission | `AiOpsService` preflight + `EntitlementsService` + RBAC |
| 2 Allowance and eligibility | `AiCreditsService.mode` / `refreshAccount` (included, trial, purchased; CREDITS/BUDGET/USAGE/FREE) |
| 3 Estimate maximum cost | `estimated_cost_nanos` on the PENDING request |
| 4 Reserve | `checkBeforeRequest`: balance − Σ(PENDING estimates at feature rates) must cover the estimate, inside the reservation transaction (workspace lock) |
| 5 Execute | provider call (OpenRouter/Groq) |
| 6 Record usage | `ai_requests` tokens/audio, `cost_nanos` |
| 7 Exact billable cost | `customerCharge` (cost + markup + fee) × feature rate, nanos |
| 8 Commit | `debitRequest`: one USAGE entry per request (`request_id` UNIQUE) |
| 9 Release unused | implicit: the PENDING estimate stops counting once the request leaves PENDING |
| 10 Failures and compensation | failed requests charged per rule; `resettle` (one adjustment per final cost); `refund` (`refund_of` UNIQUE) |

Retries, stream cancellation and timeouts cannot double charge: the unique `request_id` makes a second debit a
DUPLICATE (5 concurrent settlements → exactly one entry, tested on PostgreSQL). Voice, Voice-to-Task and the
Assistant use the same path; their confirmation contracts are unchanged (no code touched there).

Phase 02: optionally let PURCHASED AI packs be paid from CASH via `WalletLedgerEngine.spend(category='AI_PACK')`
(eligibility already defined) instead of manual approval.
