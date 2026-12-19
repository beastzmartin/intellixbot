# 05 — Database migration runbook (expand → backfill → validate → switch)

Owner rule (AGENTS.md §4): **existing data is never reset**. Every step below is additive or a per-row flag flip.
Never `docker compose down -v`, `prisma migrate reset`, `db push --force-reset`, `DROP`/`TRUNCATE` on live data.
Ask the owner in chat before anything that could delete data.

## Phase A — Expand (migration `20270208000000_unified_commerce_foundation`)

- Adds columns with defaults (`entitlement_engine='LEGACY'`, `source='PAID_ADDON'`, `anchor='SUBSCRIPTION'`, nulls
  elsewhere), five tables, checks, the append-only trigger on `entitlement_grant_events`, and one data statement:
  `billing_modules.price_configured = true` for modules already PUBLISHED or priced (keeps today's catalog on sale).
- Deployed code reads none of the new columns until a workspace is switched, so the expand step is backward
  compatible with the currently deployed backend.
- Order: it runs after `20270207000000_task_resources` (another session's uncommitted Stage 03 migration). Both must
  ship together or Stage 03 first.
- `deploy-backend.sh` backs up the database before `prisma migrate deploy` and stops if the backup fails.
- Rollback file `prisma/rollbacks/20270208000000_unified_commerce_foundation.down.sql` is **only** for before any
  workspace is switched and before rows exist in the new tables. After that, use the ROLLBACK job below.

## Phase B — Backfill (`npm run commerce:migrate -- backfill [--dry-run]`)

- Versioned (`COMMERCE_BACKFILL_VERSION = 1`), resumable (rows below the version, keyset by id), safe to re-run
  concurrently (row `FOR UPDATE` + version check; tested with two parallel runs).
- Per subscription: `base_plan_terms` = current `terms` for PLAN rows, null for MODULAR; item `starts_at` = `added_at`;
  item `source` = TRIAL for trials, COMPLIMENTARY_GRANT for complimentary subscriptions without paid module history,
  else PAID_ADDON. Scheduled removals, seats, terms, custom terms and allowance grants are untouched.
  Each change writes a `BACKFILLED` grant event. Ambiguous provenance is reported as a WARNING, not guessed silently.

## Phase C — Validate (`npm run commerce:migrate -- validate [--workspace <id>]`)

Read-only. Writes one `commerce_migration_runs` row and its `commerce_migration_exceptions`:

| Check | Severity |
|---|---|
| `ENTITLEMENT_MISMATCH` — legacy view vs unified resolver (plan code, modules, every limit, seat gating) | ERROR, blocks switch |
| `ORPHANED_SEAT_ASSIGNMENT`, `SEATS_OVER_ASSIGNED` | WARNING |
| `WALLET_BALANCE_LEDGER_MISMATCH`, `WALLET_LAST_BALANCE_MISMATCH`, `WALLET_LEGACY_CASH_MIRROR_MISMATCH`, `WALLET_HOLDS_EXCEED_BALANCE`, hold debit/refund mismatches | ERROR |
| `WALLET_STALE_HOLD` (expired, not yet swept) | WARNING |
| `AI_NEGATIVE_BUCKET`, `AI_BALANCE_LEDGER_MISMATCH` | ERROR |
| `UNFULFILLED_PAYMENT` (SUCCEEDED, not fulfilled) | ERROR |
| `COMPOSED_RENEWAL_PENDING` (base plan + paid OWN modules) | WARNING |

Summary: workspaces, parity count, engines, wallet totals per currency and bucket, open holds, AI totals per bucket,
postpaid ledger total, pending AI add-ons/requests, open and unfulfilled orders.

## Phase D — Switch (`npm run commerce:migrate -- switch --workspace <id> … | --all [--dry-run]`)

- Per workspace, under the row lock: refresh `base_plan_terms` from the live legacy row, recompute parity, flip
  `entitlement_engine` to UNIFIED only if identical; otherwise report and leave LEGACY. Grant event `ENGINE_SWITCHED`.
- One authoritative writer per operation after the switch: composition for subscription changes (legacy paths are
  routed into it), `WalletsService` for money, `AiCreditsService` for AI. No shadow writes, so no double charging.
- Synchronization is in-transaction (mirror written in the same transaction as the change); no outbox event is
  needed because no second store is updated.
- Recommended order: `--dry-run`, then a few internal workspaces, then `--all`; re-run VALIDATE after each batch.

## Rollback / forward recovery (`npm run commerce:migrate -- rollback --workspace <id> --reason "…"`)

Flips the workspace back to LEGACY. Every item, grant event and ledger row stays. The legacy engine reads the composed
mirror, so every module stays; a workspace that became composed (plan + modules) may then need module seats for keys a
module also covers (reported as `ROLLBACK_COMPOSED`).

## Rehearsal done (2026-12-19, local)

On `task_management_reconcile_test` (a `TEMPLATE` copy of the local dev database): migrate deploy OK; backfill dry-run 4,
backfill 4, validate 4/4 parity, 0 errors; switch dry-run 4, switch 4; rollback 1; validate again 0 errors. The dev
data has no wallets or AI balances, so **a rehearsal on a copy of the live database is still required** before any
production switch (needs the owner's go-ahead to take a dump; doc 08).
