# Phase 04 · 08 — Cross-phase security regression

All runs on 2026-12-15 after this phase's changes, PostgreSQL 16, synthetic data.

| Finding | Protection | Result | Evidence |
|---|---|---|---|
| PHX-001 | copy destination must be authorized | PASS | `phoenix-scope-postgres` |
| PHX-002 | private parent project covers its subtasks | PASS | `phoenix-tenant-isolation-postgres`, `phoenix-scope-postgres` |
| PHX-006 | task references and approval-rule references stay in their workspace | PASS | lifecycle `PHX-006, PHX-009…`, `phoenix-scope-postgres` |
| PHX-009 | time entries within the reader's time scope; approved time unchanged by copy/reopen | PASS | lifecycle `PHX-006, PHX-009…` (time is never copied) |
| PHX-010 | personal templates stay their owner's | PASS | `phoenix-scope-postgres` |
| PHX-019 | restricted-project list/detail agree | PASS | `auth-membership-permissions-postgres` PHX-019 |
| PHX-013 | delegation ceiling, grants fenced | PASS | `auth-membership-permissions-postgres`, `phoenix-phase03-concurrency-postgres` |
| PHX-014 | clients see only what is shared | PASS | lifecycle client cases; Phase 03 suite |
| PHX-016 | revoked members lose access on the next decision | PASS | Phase 03 suites |
| Derived counts | hidden work does not change review counts, workload, department or project totals | PASS | `phoenix-tenant-isolation-postgres` (hidden-data invariance) |

| Command (from `backend/`) | Database | Result |
|---|---|---|
| `TEST_DATABASE_URL=…phoenix_p04_test npx jest --config ./test/jest-e2e.json --runInBand --forceExit test/e2e/task-lifecycle test/e2e/completion-engine-2` | p04 | 2 suites, **34/34** |
| `… test/e2e/approvals test/e2e/prompt6-teams-roles-approvals-postgres` | p04 | 2 suites, **56/56** |
| `TEST_DATABASE_URL=…phoenix_p02_test … phoenix-tenant-isolation-postgres phoenix-scope-postgres` | p02 | 2 suites, **31/31** |
| `… auth-membership-permissions phoenix-phase03-concurrency` | phx05 | 2 suites, **35/35** |
| `npx jest --runInBand test/unit test/integration` | — | first 1306/1307 (a mock lacked the two new reads, `task-security-hardening.spec.ts`; mock extended, assertions unchanged); re-run **117 suites, 1307/1307** |
