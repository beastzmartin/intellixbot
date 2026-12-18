# Phase 04 · 01 — Task lifecycle architecture

Audited 2026-12-15 on `fix/bugs-and-misc-improvements` (HEAD `e701af6` + uncommitted Phase 02/03/04). Section 06 of the
original audit (`docs/audits/PHOENIX_06_TASK_LIFECYCLE_RESULTS.md`, released in `39bca8a`) built most of this lifecycle;
this phase re-verified it and closed four races it had not forced.

## Who owns which transition

| Transition | Authoritative code | Transaction boundary |
|---|---|---|
| Create task (all entrypoints) | `TasksService.createTask` → `writeNewWork` → `ApprovalGateService.write` | task, subtasks, assignments, activity, **checklists and dependencies (phase 04)**, hold, approval request and its audit: one transaction |
| Copy task / project | `TasksService.duplicateTask`, `ProjectsService` copy | one transaction; proof never copied (section 06) |
| Approval decision → resume | `ApprovalEngineService` + `approvalGate` release | conditional `PENDING → decided` write; release after commit via outbox |
| Edit task | `TasksService.updateTask` | one transaction; **rule-carrying saves are conditional on the checked version (phase 04)** |
| Complete | `TaskCompletionEngineService.completeTaskAuthoritatively` / `completeInTransaction` | readiness evaluated, then conditional DONE write on cycle, not-done and **proof status (phase 04)** |
| Review completion proof | `TaskCompletionEngineService.reviewCompletionProof` | **claim + task update + activity in one transaction, only while the task is open (phase 04)** |
| Reopen | `TasksService.reopenTask` / edit leaving DONE | `completionCycle + 1`, proof fields reset, client sign-off reset |
| Client decision | `ClientPortalService.decideApproval` | advisory lock per deliverable + conditional `AWAITING → decided` + history + outbox, one transaction |
| Checklist proof | `ChecklistsService.submitItemProof` | item row lock; **assignee re-checked under the lock; identical re-delivery replays (phase 04)** |
| Checklist review | `ChecklistsService.reviewChecklistItem` | one review per submission (section 06) |

## Entrypoints (all reach the services above)

| Source | Path |
|---|---|
| Web and mobile | `POST /workspaces/:ws/tasks/unified` → `TaskUnifiedService` → `createTask` |
| AI assistant | `AiTaskCreatorService` → `TaskUnifiedService` |
| WhatsApp | `whatsapp-assistant-drafting` → `AiTaskCreatorService`; completion → `TasksService.completeTask` → engine |
| Automation Studio | `automation-actions.service` → `createTask` |
| Ideas, Google Calendar, MCP tools, onboarding | `createTask` |
| Client portal task request | `client-portal.service` writes the task and its hold in one transaction (section 06) |
| HR onboarding, recurring next occurrence, leaver handover | own writers; pass no approval rule by owner decision (2026-12-14) |

## State machines

```mermaid
stateDiagram-v2
  [*] --> Validated: actor, workspace, references, checklist permissions
  Validated --> Held: rule on CREATION / ASSIGNMENT (task + hold + request committed together)
  Validated --> Open: no matching published rule
  Held --> Open: request approved (release, assignees told once)
  Held --> Cancelled: request rejected
  Open --> InProgress: start (START rule → 409 APPROVAL_SUBMITTED)
  InProgress --> Done: completion readiness met and nothing it checked changed (conditional write)
  InProgress --> InProgress: completion blocked (400 with every blocker)
  Done --> Open: reopen (REOPEN rule) → completionCycle+1, proof and client sign-off reset
```

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> APPROVED: eligible approver, conditional write
  PENDING --> REJECTED: eligible approver, conditional write
  PENDING --> WITHDRAWN: requester
  APPROVED --> APPROVED: retry → 409 APPROVAL_ALREADY_RESOLVED
```

```mermaid
stateDiagram-v2
  [*] --> NONE
  NONE --> SUBMITTED: assignee sends proof
  SUBMITTED --> APPROVED: reviewer, task still open (phase 04)
  SUBMITTED --> REJECTED: reviewer, task still open (phase 04)
  SUBMITTED --> CHANGES_REQUESTED: reviewer
  REJECTED --> SUBMITTED: new proof (new version)
  note right of SUBMITTED: AUTO_VALIDATE rules accept SUBMITTED; MANUAL_REVIEW needs APPROVED
```

Before phase 04 the third diagram had one more, invalid, path: `SUBMITTED → REJECTED` committing after the task had
already been completed against `SUBMITTED` (C08).
