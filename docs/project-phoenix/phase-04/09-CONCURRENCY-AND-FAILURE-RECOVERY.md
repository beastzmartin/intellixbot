# Phase 04 · 09 — Concurrency and failure recovery

Environment: PostgreSQL 16 on 127.0.0.1:5432, throwaway `phoenix_p04_test` (migrated, emptied by the fixture), full
Nest application over HTTP (`bootPostgresApp`), synthetic people, OTP test code, no real providers. Interleavings are
forced: a transaction on the test's own connection holds row locks and the test waits until `pg_stat_activity` shows the
other side waiting, or a service call is paused at a named point (`pauseOnce`). No sleeps decide an ordering.

"HEAD" = the code before this phase's changes, same spec.

| ID | Initial state | Concurrent operations / failure | Invariant | Observed now | HEAD | Result |
|---|---|---|---|---|---|---|
| C01 governed creation retry | rule on CREATION | same draft and key, twice and six times at once (S06) | one task, one hold, one request | 1 task, `CREATION:PENDING`, request audit 1, assignment events 0 | — | PASS |
| C02 failure while writing | trigger refuses the checklist insert | create with a mandatory checklist | no task without its list; retry once | 0 tasks after failure; retry ×2 at once → 1 task with 1 list | **1 task, 0 lists** | PASS (fixed) |
| C02b hold cannot be made (S06) | approval engine throws | client request | nothing stored | 0 tasks | — | PASS |
| C03 governed copy retry (S06) | rule on CREATION | copy | one held copy, structure, empty proof | as expected | — | PASS |
| C04 approval decision race (S06) | one stage | two decisions | one resolution | second 409 `APPROVAL_ALREADY_RESOLVED` | — | PASS |
| C05 client approve vs reject (S06) | one pending request | two decisions at once | one decision, one history, one event | 1 / [decision, REQUESTED] / 1 | — | PASS |
| C06 client duplicate (S06) | one pending request | same decision twice | one transition | replay returns recorded decision | — | PASS |
| C07 stale ordinary save vs governance change | proof off | assignee's full-form save paused after its check; manager turns proof on | stale save cannot loosen | proof on; assignee 409 `TASK_VERSION_CONFLICT` | **proof off** | PASS (fixed) |
| C08a completion vs proof rejection | proof SUBMITTED, auto-validate | completion paused before its DONE write; rejection commits | never DONE with REJECTED proof | not DONE; completion 409 | **DONE + REJECTED** | PASS (fixed) |
| C08b proof rejection vs completion | same | rejection waits on proof-row lock; completion commits | same | DONE + SUBMITTED; rejection 409 `TASK_ALREADY_COMPLETED` | **DONE + REJECTED** | PASS (fixed) |
| C09 completion vs policy change | — | a policy save bumps the task version; completion's DONE write is conditional on cycle and proof state only | — | not forced. If rules may be edited on a completed task (not checked here), a completion that lands just before a tightening equals the serial order "complete, then tighten" | — | NOT_VERIFIED (valid by argument) |
| C10 checklist reassignment vs proof | item assigned to Emma | reassignment to Evan holds the item row; Emma's proof waits | proof judged against current assignee | Emma 409 `CHECKLIST_ITEM_CHANGED`, 0 submissions; Evan ×2 → 1 submission | **Emma 201, stored** | PASS (fixed) |
| C11 reviewer revocation | warm caches on two instances | revoke | next decision refuses | Phase 03 C07 (two authorization instances) | — | PASS (Phase 03) |
| C12 reopen vs earlier client approval | A approved, task done and reopened | only B asked, B approves | reopened work needs fresh sign-off | **APPROVED** (A's old answer counted) | same | OPEN (FD-P4-1) |
| C13 outbox retry | — | worker claims `PENDING → PUBLISHED` once | no duplicate transition | by construction; not forced here | — | NOT_VERIFIED |
| C14 milestone vs task completion | — | — | — | not forced in this phase | — | NOT_VERIFIED |

S06 = cases of `task-lifecycle-approvals-postgres.e2e-spec.ts` written in section 06 and re-run now.

## Failure recovery

| Failure | Committed | Rolled back | Retry |
|---|---|---|---|
| Checklist write fails during create (C02) | nothing | task, subtasks, assignments, hold, request | safe; same key creates once |
| Hold cannot be created (S06) | nothing | everything | safe |
| Client response lost after commit | task (with key) | — | same key returns it, `deduplicated: true` (S06) |
| Proof review loses to completion (C08b) | completion | the verdict | review answers 409; reopen to review new proof |
| Completion loses to a verdict (C08a) | verdict | completion | completion 409 retryable; re-evaluated against the verdict |
| Notification provider down | business state | — | outbox retries; provider delivery not exactly-once |
| Object storage, location provider, worker restart | — | — | not exercised in this phase |

## Addendum 2026-12-15 — remaining scenarios

| Scenario | Forced how | Before | Now |
|---|---|---|---|
| Reopen vs client answer (both orders) | advisory lock held by the test | answer of cycle 1 signed off cycle 2 | answer recorded then set aside, or refused 409 |
| Reopen vs completion | task row held | — | completion during reopen changes nothing; next one needs new sign-off |
| Completion vs rule tightened / sign-off withdrawn | completion paused at its write | completed under old rules | 409 `COMPLETION_CYCLE_CHANGED` |
| Milestone completed twice at once | milestone row held | 2 activities, 2 events | 1 and 1 |
| Milestone completion vs new client request | milestone row held, request first | completed while awaiting | 400 `MILESTONE_CLIENT_APPROVAL_REQUIRED` |
| Repeat rule / reminder write fails | trigger | task kept without them | nothing kept; retry creates once |
| Checklist reassignment vs review | item row held | (review not possible on old code) | 409 `CHECKLIST_ITEM_CHANGED` |
| Two outbox / reminder workers; restart after stop | second worker instance, stale lease | delivered once | delivered once (unchanged) |

Milestone completion now runs in one transaction that locks the milestone (`FOR UPDATE`) and its tasks (`FOR SHARE`),
re-checks status, client sign-off and open tasks, and writes. A task reopened during it waits; a task *created* into the
milestone during it is not blocked (accepted limitation).
