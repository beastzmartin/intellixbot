# 05 — Test evidence

Working folder `backend/`, PostgreSQL 16 on 127.0.0.1, throwaway databases `phoenix_p02_test`, `phoenix_p02_whatsapp_test` and `phoenix_p02_retention_test`. Synthetic records only.

## Main test

```bash
TEST_DATABASE_URL=<…/phoenix_p02_test> npx jest --config ./test/jest-e2e.json --runInBand phoenix-tenant-isolation
```

| Code | Result |
|---|---|
| Original (`47d2774`), same test file | 22 failed, 4 passed |
| With the changes | 26 passed |

Three of the 22 are the map allowance tests, which need the new table and service.

**Synthetic data:** two organizations, three workspaces, 13 people, a public, a restricted and a private project, projectless work, a private task with three levels below it, and one employee who works on open and hidden tasks.

**No side effects:** rejected copies and reference writes compare the counts of tasks, assignments, outgoing events, approvals, notifications and activity before and after. Refused document changes assert that storage was not called.

**Parallel requests:**

- A list archived while a copy waits on its lock: the copy is refused and nothing is written. The test waits until PostgreSQL reports the lock, not for a fixed time.
- 12 parallel map calls with 3 places left: 3 provider calls. A new platform day does not refill a workspace's week; a new week does.
- Approval against edit of a time entry, five rounds: always a valid order (`phoenix-scope-postgres`).

## Other suites

| Suite | Result |
|---|---|
| Backend unit and integration (`npx jest --testPathPattern='test/(unit\|integration)'`) | 1299 passed, 116 files |
| Nine most affected end-to-end files, run again on the final code | 190 passed |
| All 65 end-to-end files, run once during the work | all pass except the five below |
| Web (`npm test`) | 330 passed |
| Mobile (`npx jest`) | 1383 passed, 72 skipped |
| `tsc --noEmit`: backend and mobile; `src/` of web | no errors |
| Backend build, Prisma validation, migration on fresh databases | pass |

**Failing, and failing in the same way on the original code:** `app` (expects the text "Phase 1"), `ai-control-center` (1 of 51, choice of an AI model), `part08a-http`, `part08b-http`, `whatsapp-drafting` (1 of 36).

Five files first failed for reasons outside the code (a loaded computer, or their own outdated database) and passed when run again: `tasks-postgres`, `data-retention`, `hrms-attendance-v2-deep-integration`, and `location-intelligence` with `member-lifecycle` on an up-to-date database.

**Lint:** the repository already reports thousands of formatting errors. In the changed source files this work adds no other kind of error. `eslint` could not be run on the web files (no configuration for the installed version).

Existing tests changed: four unit files, where a stand-in lacked a permission, scope or field the code now asks for.
