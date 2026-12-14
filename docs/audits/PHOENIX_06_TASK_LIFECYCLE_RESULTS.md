# Phoenix section 06 — tasks, evidence and approvals: results (2026-12-14)

Base commit `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`, branch `fix/bugs-and-misc-improvements`, changes uncommitted.
No migration, no new dependency. Synthetic data only.

Main test: `backend/test/e2e/task-lifecycle-approvals-postgres.e2e-spec.ts` (16 cases over HTTP on PostgreSQL 16).
The same file on the original commit, without the two new request fields: 15 failed, 1 passed.

## Transitions

"Rule" is a published approval workflow whose trigger is that checkpoint. Without a matching rule the action simply
happens. All answers below were observed in the test above unless marked (source).

| Actor | Action | Stored on the task | Linked request | What the person sees |
|---|---|---|---|---|
| Manager | Create, rule on CREATION | `approvalHold = CREATION`, status as chosen | CREATION, `PENDING` | 201, the task with `approvalHold` |
| Manager | The same create again (same `idempotencyKey`) | unchanged | the same one | 200/201, same ID, `deduplicated: true` |
| Manager | Copy a task, rule on CREATION | as create; structure and rules copied, proof empty | CREATION, `PENDING`, one for the whole copy | 201, the copy with `approvalHold` |
| Assignee | Start, or book time on, held work (also its subtasks) | unchanged | unchanged | 409 `APPROVAL_PENDING` with the request ID |
| Assignee | Complete held work | unchanged | unchanged | 400, blocker `TASK_APPROVAL_PENDING` |
| Approver | Approve CREATION | hold cleared | `APPROVED` | Assignees are notified now, once |
| Approver | Reject CREATION | status CANCELLED, hold stays | `REJECTED` | Requester is told; assignees never were |
| Requester | Withdraw CREATION, then anyone moves the task | hold stays; cleared if no rule asks for it any more | `WITHDRAWN`, then a new `PENDING` | 409 `APPROVAL_SUBMITTED`, or the move happens when no rule applies |
| Manager | Create or assign, rule on ASSIGNMENT | people not on the task; creator is owner | ASSIGNMENT, `PENDING` | Create: 201 without them. Assign: 409 `APPROVAL_SUBMITTED` |
| Approver | Approve ASSIGNMENT | people added, ownership handed over | `APPROVED` | Assignees are notified once |
| Assignee | Start, rule on START | NOT_STARTED | START, `PENDING` | 409 `APPROVAL_SUBMITTED`, then `APPROVAL_PENDING` for every retry, same request ID |
| Approver | Approve START | ACTIVE | `APPROVED` | A late retry of the start answers 200 and creates nothing |
| Manager | Create with status ACTIVE (rule on START) or DONE (proof, location, client or completion approval required) | moved back to an open status | none | 201 with the open status |
| Assignee | Change to a status with a STATUS rule | old status | STATUS, `PENDING` | 409 `APPROVAL_SUBMITTED` |
| Assignee | Complete, completion approval required | open, `approvalStatus` NONE | none until submitted | 400 `APPROVAL_SUBMISSION_REQUIRED` |
| Assignee | Submit for approval, then submit again | `SUBMITTED` | COMPLETION, `PENDING` | 200, then 409 `APPROVAL_ALREADY_PENDING` with the request ID |
| Approver | Approve COMPLETION | DONE, `APPROVED` | `APPROVED` | Second decision: 409 `APPROVAL_ALREADY_RESOLVED` |
| Manager | Reopen, rule on REOPEN | DONE until approved, then open with `approvalStatus` NONE | REOPEN | 409 `APPROVAL_SUBMITTED` |
| Project manager | Complete a milestone that needs approval | milestone unchanged until approved | MILESTONE, `PENDING` | 409 `APPROVAL_SUBMITTED` |
| Client | Ask for a task in the portal, rule on CREATION | `approvalHold = CREATION` | CREATION, `PENDING`, in the project owner's name | Their request, marked "Waiting for the team to accept" |
| Client | Decide a sign-off | `clientApprovalStatus` = what all asked clients said together | client approval leaves `AWAITING_CLIENT_APPROVAL` once | 200; same answer again 200 with the recorded result; another answer 409 `CLIENT_APPROVAL_ALREADY_DECIDED` |
| Client | Answer a version that was resubmitted since (`submissionCount`) | unchanged | unchanged | 409 `CLIENT_APPROVAL_STALE` |

STATUS, REOPEN, MILESTONE and the COMPLETION rows are covered by `backend/test/e2e/approvals.e2e-spec.ts`.

## What changed

| Finding | Original code | Now |
|---|---|---|
| PHX-020 copy and create | Task committed first, held afterwards. A failed or slow hold left a live task. Six deliveries of one draft at once: five answered 500. Copying a task with several proof types: 500. Subtasks and evidence rules were dropped. A copy wrote no audit entry and told nobody | Task, subtasks, hold, request and its audit entry are one transaction. One key, one task. Structure, checklists and evidence rules are copied, proof never |
| Found while tracing | Subtasks of a held task could be started. `POST /tasks/:id/subtasks` and subtasks sent with a task skipped the rules. A held assignee stayed owner, so the work was already theirs. A task could be created as started or done past its gate. Copying a project dropped proof rules and holds. A withdrawn hold blocked the task for good | Closed, as in the table above |
| PHX-021 | An assignee could turn off proof, evidence, location and client sign-off | 403 `COMPLETION_RULES_LOCKED`, and nothing of that edit is saved. Sending the rules back unchanged is fine |
| PHX-022 | Both of two opposite client decisions were accepted. Asking twice made two requests | One conditional write decides. One open request per deliverable and client. Resubmitting starts one new cycle |
| PHX-022, other decisions | Two checklist reviews at once both counted | One review per submission. Approval requests, completion proof and time entries already had this |
| PHX-023 | Anyone with the permission could submit proof for somebody else's item, or take the item over first | The item's person, or the people on the task for an unassigned item, or a checklist manager |
| PHX-023 queue | The audit expected a leak. In fact a team lead did **not see** their own people's items, and the list was cut to 400 rows before it was filtered | Own reports are listed, filtered in the query. Reviewing needs a review permission that reaches the task |
| PHX-006 | Owner, checklist person, requesting client and staged files were not checked | 400 `INVALID_TASK_REFERENCE` |
| PHX-009 | `GET /tasks/:id` listed everybody's time entries | Only those inside the reader's time scope, always their own |

Already fixed in earlier sections, regression tests run again: PHX-001, 002, 010, 019 and the rest of 006 and 009
(`test/unit/phoenix-authz-policy.spec.ts`, `test/e2e/phoenix-scope-postgres.e2e-spec.ts`,
`test/e2e/auth-membership-permissions-postgres.e2e-spec.ts`).

## Rules that were applied

- Who may change stored completion rules: approval administrators; otherwise the creator or a lead
  (`task.approve`, `checklist.configure`, `checklist.manage`), but never for work assigned to themselves. Adding a rule
  where there was none stays open to everybody who may edit the task. `actionCapabilities.canChangeCompletionRules`.
- People on a held task hear about it when it is released, not while it is held.
- People on subtasks whom the copier may not assign, or who left, are left off the copy; the copy is still made.
- A copy belongs to its assignee first, like a new task.

## Owner decisions (2026-12-14)

1. **Client requests follow the approval rules.** The request for approval is made in the name of the project owner, or of the workspace owner when the project owner may not submit. As always, the person it is made for cannot approve it.
2. **Every client who was asked must approve.** One rejection or request for changes stands until that client approves; unanswered questions are waited for. "All project clients" now asks each client separately. A client who leaves the project is no longer waited for, but what they approved stays. A client sees their own answer in the portal, not the others'. Steps of an approval workflow still decide themselves how many reviewers they need. Code: `clients/services/client-signoff.helper.ts`.
3. **Unchanged:** HR onboarding tasks, next occurrences of recurring tasks, handovers of a leaver's tasks and moves when a project member is removed pass no approval rule.

Work that was resubmitted to one client keeps the approvals of the others. Ask them again if the change concerns them.

## Open, with what is missing

| Item | Needs |
|---|---|
| Checklists, dependencies and repeat rules sent with a new task are saved after its commit | Nothing is released early, but a crash in between leaves them out. Needs those services to accept a transaction |
| Real phones, WhatsApp and email delivery | Devices and provider accounts; not run |

## Regression

| Run | Result |
|---|---|
| `task-lifecycle-approvals-postgres` | 16 of 16, three runs in a row |
| Same file on the original commit | 1 of 16 |
| Unit and integration | 1,288 of 1,288 (115 suites). After the last change to the hold code: the 154 task, approval, completion and project tests again, all passed |
| 26 other PostgreSQL suites, before that last change | 306 of 306 |
| `part08a-http`, `part08b-http` | Fail at the same line on the original commit: they expect the offline demo store. Not caused here, not fixed |
| `approvals.e2e-spec` "holds starting…" | Also failed on the original commit (its manager may not assign that person). The test now lets the owner assign; 54 of 54 |
| Backend `tsc`, mobile `tsc`, mobile contract and permission drift | No errors |
| Web `tsc` (`src/`), web tests | No errors; 319 of 319 |

After the owner decisions were built: the lifecycle test, now 18 cases, passed twice in a row; unit and integration 1,294 of 1,294 (116 suites); 16 PostgreSQL suites 282 of 282; web 319 of 319. The other suites above were not repeated.

The browser and phone screens were not opened; the web and mobile changes are checked by types and unit tests only.

## Commands

```bash
# in backend/, with TEST_DATABASE_URL naming an empty, migrated *_test database (the tests clear it)
npx jest --config ./test/jest-e2e.json --runInBand --forceExit test/e2e/task-lifecycle
npx jest --config ./test/jest-e2e.json --runInBand --forceExit test/e2e/approvals
NODE_OPTIONS=--max-old-space-size=4096 npx jest --runInBand test/unit test/integration
NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p .
```
