# Phase 04 · 12 — Completion report (Master Execution Prompt 04)

2026-12-15 (updated after owner decisions FD-P4-1…3) · `fix/bugs-and-misc-improvements` · HEAD `e701af6` + uncommitted Phase 02/03/04 · not committed, not deployed.

## A. Verdict

Section 06 (`39bca8a`, 2026-12-14) had built the governed lifecycle. The first pass of this phase forced the races it had
not forced and fixed four. On 15 Dec the owner decided FD-P4-1, FD-P4-2 and FD-P4-3 and asked for the remaining
scenarios to be tested; that second pass is recorded here.

| Problem | Fixed by | Evidence (previous behaviour → now) |
|---|---|---|
| New task committed before its checklists and dependencies | written in the task's transaction | C02: 1 task / 0 lists → 0 tasks, retry 1 complete task |
| Old full-form save wrote weaker rules back | rule saves bound to the checked version | C07: proof off → 409 |
| Completion and proof rejection both won | conditional writes, transactional review | C08a/b: one winner |
| Previous assignee's proof accepted during reassignment; double delivery stored twice | re-check under the item lock; replay | C10 |
| **PHX-022:** client approvals of an earlier completion cycle counted after a reopen | approvals carry the cycle; reopen recomputes under the sign-off lock; earlier-cycle answers refused | reopen vs answer: `APPROVED` → `NOT_REQUESTED` / 409; client leaves: `APPROVED` → `NOT_REQUESTED`; legacy rows on a reopened task: `APPROVED` → `NOT_REQUESTED` |
| Repeat rule / requested reminders failed silently after the task was saved | written in the creation transaction | trigger-forced failure: 201 with task kept → error, no task; retry creates once |
| A rule tightened or a sign-off withdrawn during a completion was ignored | completion write requires rules and sign-off unchanged | paused completion: 200 → 409 `COMPLETION_CYCLE_CHANGED` |
| Milestone completed twice at once announced twice; completed although a client was asked meanwhile | locked, re-checked completion; repeat is a no-op | 2 activities/events → 1; completed → 400 |
| Checklist review followed only the task's people; assignee could approve own item | review follows the item's assignee too; assignee self-approval refused; reassignment mid-review refused | queue `[]` → item; 403 → 200; self-approval 200 → 403 |

Verified unchanged (tests pass on the previous code too, so they confirm rather than fix): two outbox workers, an
outbox worker stopped before or after delivering, two reminder workers and a reminder re-run deliver once.

**Scoped verdict: GO_PENDING_DEPLOY → reported as CONDITIONAL_GO.** All four Phase 04 findings, including PHX-022, now
pass their executable criteria on PostgreSQL. Conditions are deployment items, not open defects: commit with Phases
02–03, run migrations `20270125000000` and `20270126000000` before the backend, and (optional) the read-only check in
[10](10-DATA-INTEGRITY-AND-MIGRATION.md). Not a statement about the whole platform.

## B. Primary findings

| Finding | Severity | Status | Verification | Remaining risk |
|---|---|---|---|---|
| PHX-020 | P0 | VERIFIED_FIXED | C02; repeat-rule and reminder failure cases; S06 C01/C03 | default reminders after commit (logged) |
| PHX-021 | P0 | VERIFIED_FIXED | C07, C08a/b, completion vs rule/sign-off change | C09 (completion vs automation-driven rule change) not forced separately |
| PHX-022 | P1 | **VERIFIED_FIXED** | 7 PostgreSQL cases (05 addendum) | legacy rows count as cycle 1 only (fail-closed, see 10) |
| PHX-023 | P1 | VERIFIED_FIXED | C10, assignee queue, reassignment vs review, assignee self-approval | — |

## G. Changed files (second pass, 15 Dec)

| File | Change |
|---|---|
| `backend/prisma/schema.prisma`, `prisma/migrations/20270126000000_phx022_client_approval_cycle/`, `prisma/rollbacks/…down.sql` | nullable `client_approvals.completion_cycle` |
| `clients/services/client-signoff.helper.ts` | `currentCycle`, `inCycle`, `isOfCycle`; `refreshSignOff` counts the current cycle only |
| `clients/services/project-clients.service.ts` | requests and resubmissions record the cycle; open requests of earlier cycles do not stand in |
| `clients/services/client-portal.service.ts` | answer to an earlier-cycle request refused under the lock |
| `approvals/services/approval-engine.service.ts` | workflow client seats record the cycle |
| `tasks/services/tasks.service.ts` | reopen (both paths) recomputes sign-off in one transaction; repeat rule and requested reminders inside `writeTask` |
| `tasks/services/task-completion-engine.service.ts` | `readinessGuard`: completion write requires rules and sign-off unchanged |
| `task-settings/services/task-reminders.service.ts` | optional transaction; strict inside one |
| `projects/services/project-collaboration.service.ts` | milestone completion locked, re-checked, idempotent |
| `checklists/services/checklists.service.ts` | review follows the item assignee; assignee self-approval; reassignment re-check; queue |
| `test/e2e/task-lifecycle-approvals-postgres.e2e-spec.ts` | C12 replaced by 16 cases |
| `test/unit/advanced-projects.spec.ts`, `test/unit/project-clients-portal.spec.ts` | mocks gain the callback transaction / `task.findFirst`; assertions unchanged |

## H. Tests

__TESTS__

## J. Clients

[11](11-CLIENT-COMPATIBILITY.md). No request field changed; existing 409/400/403 codes appear in more cases. __BROWSER__

## K. In plain words

- **Reopened work** must be approved by the clients again. An approval of the earlier delivery no longer counts, and a
  client answering an old request after the reopen is told to wait for the new one. Nothing a client said is deleted.
- **New tasks** are saved with their checklist, repeat rule and the reminders asked for, or not at all.
- **Finishing a task** is refused if a manager tightens its rules, or a client is asked again, at that moment.
- **Milestones** completed by two people at once are completed and announced once.
- **Checklist reviews** follow whoever the item is assigned to; that person cannot approve their own item, and handing
  the item to someone else during a review stops the review.

## L. Decisions and blockers

| # | Question | Decision (owner, 15 Dec) | Done |
|---|---|---|---|
| FD-P4-1 | Do client approvals of the earlier delivery count after a reopen? | no | yes, migration `20270126000000` |
| FD-P4-2 | Repeat rule and reminders in the creation commit? | yes | yes |
| FD-P4-3 | Review queue follows the item's assignee? | yes, with oversight kept | yes |

Not done here: device checks; real WhatsApp/email providers; object-storage failures; a task created into a milestone
while it is being completed is not blocked (accepted). Owner approval of this report is required before any commit,
push or deploy.

## M. Handoff to Master Prompt 05 (attendance, time, shifts, payroll input)

Preserve: time entries are never copied or changed by copy, reopen or completion; time read scope (PHX-009); held work
cannot be started or have time booked (409 `APPROVAL_PENDING`); completion writes are conditional and may answer 409
`COMPLETION_CYCLE_CHANGED`, which time tracking must treat as "not completed"; grants and membership changes follow the
Phase 03 lock-and-recheck rule.
