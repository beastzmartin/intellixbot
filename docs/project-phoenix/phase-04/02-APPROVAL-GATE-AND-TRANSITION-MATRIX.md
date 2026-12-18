# Phase 04 · 02 — Approval gates and transitions

All seven historical gates exist as published-rule triggers (`trigger.type` on an approval workflow definition) and are
evaluated by `ApprovalGateService`. Only **published** rules govern; drafts and unpublished rules never block
(section 06 test `work that no rule governs follows its normal path`). Evaluation failures throw; they do not turn into
"no approval needed" (section 06 test `nothing of a task exists when its hold cannot be created`).

| Gate | Holds | Evidence |
|---|---|---|
| CREATION | new task (and its subtasks, copies, client requests): `approvalHold = CREATION`, request `PENDING` | lifecycle `worked case…`, `governed copy…`, `client request waits…` |
| ASSIGNMENT | people not added until approved; creator stays owner | `a held assignment gives the person no way in…` |
| START | status stays NOT_STARTED; 409 `APPROVAL_SUBMITTED`, then `APPROVAL_PENDING` with the same request | `APPROVAL_SUBMITTED and then APPROVAL_PENDING…` |
| STATUS | old status kept, request `PENDING` | `approvals.e2e-spec` |
| COMPLETION | 400 `APPROVAL_SUBMISSION_REQUIRED`, then submit → `SUBMITTED`; approve → DONE | `approvals.e2e-spec` |
| REOPEN | stays DONE until approved; then cycle + 1 | `approvals.e2e-spec` |
| MILESTONE | milestone unchanged until approved | `approvals.e2e-spec` |

Several matching rules, version pinning and self-approval follow the existing engine (section 06); this phase did not
change them.

## Transition matrix (as observed)

| Actor | Action | Source | Gate | Result | Linked request | Client response |
|---|---|---|---|---|---|---|
| Manager | create, rule on CREATION | — | CREATION | task + hold + checklists + dependencies, one commit | CREATION `PENDING` | 201 with `approvalHold` |
| Manager | same create, same `idempotencyKey`, at once | — | — | one task | same | 201/200 `deduplicated: true` |
| Manager | create whose checklist write fails | — | — | **nothing stored (phase 04)** | none | 500; retry creates it once |
| Assignee | start held work | held | CREATION | unchanged | unchanged | 409 `APPROVAL_PENDING` |
| Assignee | full-form save begun before rules were tightened | open | — | **not written (phase 04)** | — | 409 `TASK_VERSION_CONFLICT` |
| Assignee | complete while a reviewer rejects the proof | open | — | **one wins (phase 04)** | — | completion 409 `COMPLETION_CYCLE_CHANGED` (retryable) or review 409 `TASK_ALREADY_COMPLETED` |
| Previous assignee | proof while item is reassigned | open | — | **refused (phase 04)** | — | 409 `CHECKLIST_ITEM_CHANGED` |
| Assignee | same proof delivered twice | open | — | one submission (phase 04) | — | 201 + `replayed: true` |
| Client | approve and reject at once | `AWAITING` | — | one decision, one history row, one event | — | 200 / 409 `CLIENT_APPROVAL_ALREADY_DECIDED` |
| Client | answer an earlier version | `AWAITING` (resubmitted) | — | unchanged | — | 409 `CLIENT_APPROVAL_STALE` |
