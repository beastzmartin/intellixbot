# Phase 03 · 08 — Concurrency and security test evidence

Environment: macOS, Node from `~/.hermes/node`, PostgreSQL 16 (embedded, 127.0.0.1:5432), throwaway databases
`task_management_phx05_test` and `phoenix_p02_test` (`prisma migrate deploy`, all migrations applied). No Redis server
(shared in-memory double where Redis matters). No real WhatsApp, email or Google calls. Git: `fix/bugs-and-misc-improvements`,
HEAD `091cdaf` at start (`e701af6` by another session during the run, web only), this phase's changes uncommitted.

"HEAD" runs below used `git archive HEAD backend` in a scratch folder with the same new spec copied in.

## Concurrency scenarios

| ID | Shared resources | Instances / paths | Synchronization | Initial state | Invariant | Observed (now) | HEAD | Result |
|---|---|---|---|---|---|---|---|---|
| C01 last seat | workspace row, memberships | 6 service calls at once, 25 rounds | `Promise.all` + PostgreSQL SERIALIZABLE / row write | one free seat | ≤ limit | 1 winner per round | (S05 before: 6 held for limit 2) | PASS |
| C02 duplicate resend | otp_challenges row | 10 resends at once | conditional UPDATE | one SENT code | 1 replacement, 1 delivery | 1 sent, 9 `OTP_REPLACED`, 1 usable | (S05 before: 10 messages) | PASS |
| C03 resend vs verify | otp_challenges row | verify ∥ resend, 25 rounds | conditional UPDATEs | one SENT code | exactly one wins; never sign-in + live replacement | 25 × resend won, verifier told `OTP_REPLACED` | FAIL (verifier told `OTP_ALREADY_USED`; invariant itself held) | PASS |
| C04 native nonce | auth_tickets row | 8 `nativeLogin` at once, one token + challenge | `UPDATE … WHERE consumed_at IS NULL` | fresh challenge | one sign-in | 1 OK, 7 `GOOGLE_CHALLENGE_INVALID`, 1 session | PASS | PASS |
| C05 grant vs demotion | actor membership + role rows | held demotion tx ∥ `createWorkspaceRole` | held transaction + wait for `pg_stat_activity.wait_event_type='Lock'` | delegated admin | no grant after the demotion commits | `PERMISSION_DENIED`, role count unchanged | FAIL ×4 (grant never waited; role written) | PASS |
| C05 grant vs own-role edit | actor role row | held role edit ∥ create | same | same | same | `PERMISSION_DENIED` | FAIL | PASS |
| C05 rolled-back demotion | — | held then rolled back | same | same | legitimate grant proceeds | OK | FAIL (no wait) | PASS |
| C05 bulk assign vs suspension | actor membership | held suspension ∥ `assignRoleToMembers` | same | same | target role unchanged | refused, target still VIEWER | FAIL | PASS |
| C06 suspend vs remove | membership row | held removal ∥ `suspendMember` | same | ACTIVE | removed stays REMOVED | `MEMBERSHIP_CHANGED`, REMOVED | FAIL (`OK`, overwritten to SUSPENDED) | PASS |
| C06 control | membership row | 2 suspensions | `Promise.all` | ACTIVE | SUSPENDED | SUSPENDED | PASS | PASS |
| C07 warm caches, revocation | permission rows | 2 `AuthorizationService` objects | sequential after commit | warm on both | both enforce committed state | (S05) both refuse, others kept | — | PASS |
| C08 stale read after commit | matrix cache | B's DB read held after returning old rows; A commits downgrade | promise gate inside a Prisma proxy | warm | stale result never used later | B refuses, `task.read` kept (Redis double and Redis down) | PASS | PASS |
| C09 forced rollback | role_permissions | trigger raises inside `updateWorkspaceRole` | — | 2 grants | nothing stored or advertised | 2 grants, revision unchanged, A and B unchanged | PASS | PASS |
| C10 restricted project grant removal | project_members | S05 PHX-019 | sequential | creator member | list/detail/batch agree | all refuse after removal | — | PASS |

Synchronisation never uses sleeps to create an ordering; the only polling loop (20 ms) waits for PostgreSQL to report
a lock waiter. The C03 race is not forced: all 25 rounds were won by resend, so the "verify wins" branch is covered by
section 05's sequential tests and by the conditional-update guarantee, not by this race.

## Commands and results

| Command (from `backend/`) | Database | Result |
|---|---|---|
| `npx jest --config ./test/jest-e2e.json --runInBand --forceExit auth-membership-permissions` (before changes) | phx05 | 20/22, 2 Jest 5 s timeouts; both pass with `--testTimeout=120000` |
| same + `phoenix-phase03-concurrency` (after changes) | phx05 | **2 suites, 35/35 passed** |
| `TEST_DATABASE_URL=…phoenix_p02_test npx jest … phoenix-tenant-isolation-postgres phoenix-scope-postgres` | p02 | **2 suites, 31/31 passed** |
| `npx jest --runInBand test/unit test/integration` | — | **117 suites, 1307/1307 passed**, 0 skipped |
| `phoenix-phase03-concurrency` on HEAD copy | phx05 | 7/13 passed, 6 failed (C05 ×4, C06, C03) |
| `node docs/project-phoenix/phase-03/evidence/phx018-startup-run-cases.js <db>` | phx05 | 8/8 PASS (see 07) |
| `NODE_OPTIONS=--max-old-space-size=3584 npx tsc --noEmit` | — | exit 0, no errors |
| `npx eslint` on changed files | — | no new problems against HEAD (authorization 191=191, roles 20=20, challenge 1=1, R2 script 0=0); new spec files only `no-explicit-any` in test doubles, like the existing specs |

## Security regression matrix (summary)

Allowed controls exist for every refused case: delegated admin creates a narrower role (C05 control), rolled-back
demotion does not block (C05), active member suspended (C06 control), unrelated `task.read` kept (C07/C08/C09), the
right token still works after failed attempts (C04), shared deliverable usable by the client (S05 PHX-014), owner may
reset ADMIN (S05). Section 05's 22 cases cover owner/admin/custom/manager/employee/guest/collaborator/client/
suspended/removed/non-member actors against grants, denials, narrow/broad/incomparable scopes, protected roles,
pending/reusable/expired/revoked invitations, suspended organizations, seat capacity, and OTP/nonce states.

## Missing prerequisites

Real Redis; separate OS processes for the two authorization instances; several API containers; physical Android and
iOS devices; Google provider environment; WhatsApp/email provider sandbox.
