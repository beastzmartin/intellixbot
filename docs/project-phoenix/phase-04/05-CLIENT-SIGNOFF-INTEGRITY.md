# Phase 04 · 05 — Client sign-off integrity (PHX-022)

## What holds (section 06, re-run passing)

`ClientPortalService.decideApproval`: advisory lock per deliverable, then `UPDATE … WHERE status = AWAITING AND
submission_count = <read>`; history row, sign-off aggregation (`refreshSignOff`) and the `client.approval.decided`
outbox event in the same transaction.

| Scenario | Result |
|---|---|
| C05 approve vs reject at once | one decision, history `[decision, REQUESTED]`, one outbox event |
| C06 same approval twice | one transition; retry answers with the recorded decision (original actor and time) |
| Other client / revoked client | 403 |
| Answer to an earlier version | 409 `CLIENT_APPROVAL_STALE` |
| Asking twice at once | one request (`CLIENT_APPROVAL_PENDING` for the second resubmit) |
| Several clients | all asked must approve; one "no" stands until that client approves (owner decision 2026-12-14) |

## Open (C12): earlier approvals count again after a reopen

Observed (`P04 C12`, passes by recording the current behaviour): client A approves, the task is completed and reopened
(sign-off reset to `NOT_REQUESTED`), then only client B is asked about the reopened work and approves. The task is
signed off: A's approval of the **earlier** delivery is counted with B's new one.

Why it is not fixed here: `client_approvals` has no completion cycle, so the aggregation cannot tell which answers
belong to which cycle. Telling them apart needs either a `completion_cycle` column on client approvals (migration) or
using the reopen activity as the cycle start (two reopen paths, one of them an edit). Which answers should survive a
reopen is also a product choice: the owner decided that a *resubmission* keeps the other clients' approvals.

Recommendation: a nullable `completion_cycle` on `client_approvals`, filled at request time; `refreshSignOff` for tasks
counts only answers of the current cycle. Existing rows stay `NULL` and count as before (no data rewrite). Founder
decision FD-P4-1 in 12.

## Addendum 2026-12-15 — completion-cycle-aware sign-off (owner decision FD-P4-1, PHX-022 closed)

Decided: approvals of an earlier completion cycle do not count for a reopened task.

- Column `client_approvals.completion_cycle INT NULL` (migration `20270126000000_phx022_client_approval_cycle`).
- Every new request (`requestClientApproval`), workflow seat (`approval-engine seat`) and resubmission records the task's
  current cycle, read under the sign-off advisory lock (`currentCycle`).
- `refreshSignOff` counts only rows of the task's current cycle (`inCycle`). Milestones have no cycles and are unchanged.
- Reopening (`reopenTask` and a status edit that leaves DONE) takes the same advisory lock, starts the next cycle and
  recomputes the sign-off in one transaction. A client answer in flight either commits first (and is then set aside) or
  waits and is refused with 409 `CLIENT_APPROVAL_STALE` (`reason: TASK_REOPENED`). Nothing is deleted: earlier answers
  and their history stay as they were given.
- Requests of an earlier cycle cannot be answered (409 `CLIENT_APPROVAL_STALE`); asking again in the new cycle creates
  a new request. Resubmitting an earlier request moves it to the current cycle and asks again (history keeps every step).
- Within one cycle a resubmission keeps the other clients' answers (decision of 14 Dec, unchanged).
- Repeating the same answer returns the recorded answer and changes nothing (unchanged).
- Rows from before the column (`NULL`) count as cycle 1 only. Deliberately not "as before": on a task that was reopened
  before deploy they would otherwise keep authorising the new cycle. Fail-closed: such a task needs a new client answer.
- The completion write also requires `clientApprovalStatus` to be what readiness saw, so a sign-off withdrawn during a
  completion refuses it (409 `COMPLETION_CYCLE_CHANGED`, retryable).

Evidence, all on PostgreSQL in `task-lifecycle-approvals-postgres`: reopen vs answer in both orders, reopen vs
completion, replay and resubmission of an earlier-cycle request, two clients at once in cycle 2, same-cycle
resubmission, legacy rows, and the former C12 (only client asked in cycle 2 leaves → the earlier approval signed the work
off on the old code, `NOT_REQUESTED` now). With the previous behaviour switched back in, five of these fail on the
defect itself (reopened work shows `APPROVED`); two fail only because the cycle column is empty there, so they are
regression guards rather than defect proofs.
