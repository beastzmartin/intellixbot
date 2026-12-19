# Unified Commerce — Phase 01 (Master Prompt 01/02)

Foundation for one billing ecosystem: base plan + modules + capacity + wallets + AI credits under one set of
contracts. Status on 2026-12-19: **implemented and verified on PostgreSQL 16; uncommitted, not pushed, not
deployed.** No production workspace changes behaviour until it is switched (per workspace) with the migration jobs.

| # | Document | Covers |
|---|----------|--------|
| 01 | [Billing dependency inventory](01_BILLING_DEPENDENCY_INVENTORY.md) | Every billing service, table, job, consumer and entitlement check found |
| 02 | [Architecture and entitlement contract](02_ARCHITECTURE_AND_ENTITLEMENTS.md) | Composition model, sources, aggregation policy, delta intents, lifecycle, catalog contract |
| 03 | [Wallet ledger and ownership](03_WALLET_LEDGER_AND_OWNERSHIP.md) | Buckets, eligibility, holds, idempotency, delegation, reconciliation |
| 04 | [AI precision and migration](04_AI_PRECISION_AND_MIGRATION.md) | Money representations, AI bucket meaning, settlement flow, the precision fix |
| 05 | [Migration runbook](05_MIGRATION_RUNBOOK.md) | Expand → backfill → validate → switch → rollback, step by step |
| 06 | [Verification report](06_VERIFICATION_REPORT.md) | Test results, concurrency evidence, reconciliation, security regressions |
| 07 | [API transition and compatibility matrix](07_API_COMPATIBILITY_MATRIX.md) | What changed for each endpoint and reader |
| 08 | [Phase 02 handoff](08_PHASE_02_HANDOFF.md) | Remaining work with precise blockers (Phase 01 view) |
| 09 | [Checkout and payments](09_CHECKOUT_AND_PAYMENTS.md) | Master Prompt 02: one pipeline, wallet/split payments, order states, coupons, webhooks |
| 10 | [Phase 02 report](10_PHASE_02_REPORT.md) | Implemented vs not, security audit, test results, rollout runbook |
| 11 | [Billing Console](11_BILLING_CONSOLE.md) | Super Admin console structure, metric definitions, reconciliation, workspace commerce panel |

Decisions: DEC-491 (composition + per-workspace engine), DEC-492 (delta intents), DEC-493 (wallet ledger engine),
DEC-494 (catalog contract), DEC-495 (exact money), DEC-496 (suspended owner keeps billing access) in `.ai/DECISIONS.md`.
