# Task approvals and workflow automation

## Parts
| Part | Where |
| :--- | :--- |
| Rule shape, graph checks, conditions, votes, deadlines, templates (pure) | `backend/src/modules/approvals/engine/` |
| Rules: drafts, publishing, versions, evaluation, simulation, conversion of earlier rules | `services/approval-rules.service.ts` |
| Approvers: resolution, eligibility, delegation, ordered fallbacks | `services/approver-resolver.service.ts` |
| Execution: submission, decisions, revisions, hand-over, override, deadlines | `services/approval-engine.service.ts` |
| Actions after a decision (stored, claimed, retried) | `services/approval-actions.service.ts` |
| Checkpoints asked by every path that moves a task | `services/approval-gate.service.ts` |
| Time-based work (10 s, PostgreSQL only) | `services/approval-worker.service.ts` |
| Inbox, visibility, details, audit / reports | `services/approval-query.service.ts`, `approval-reports.service.ts` |
| Positions and reporting lines | `hierarchy/` |
| Web | `components/approvals/`, `components/hierarchy/`, `components/settings/tasks/ApprovalTab.tsx`, `lib/approvals/helpers.ts` |

## Data
Existing tables were extended: `approval_workflows` is the rule (`definition` = draft), `approval_workflow_versions` the immutable published versions, `approval_requests`, `approval_decisions`, `approval_submissions` (snapshot and part hashes), `approval_delegations`, `approval_settings`, `approval_audit_logs`. New: `approval_request_stages`, `approval_stage_approvers`, `approval_escalation_logs`, `approval_execution_logs`, `approval_action_executions`, `department_role_assignments`, `project_role_assignments`, `employee_reporting_relationships`. Migration `20261206000000_approval_workflow_automation`.

- One open request per task, checkpoint and guarded step (partial unique index).
- Audit rows, published versions and engine decisions cannot be updated (triggers).
- Workflow nodes and edges live in the version's JSON, so a published version is one immutable document.

## Rules
Ascending `priority`, then creation, then ID; the first match wins. Cumulative mode puts sequential level rules marked as combinable behind each other and falls back to the first match, with the reason, when they disagree. Without a match: milestone, project, department, workspace default, then (only if the task or workspace asks for approval) the built-in manager approval. A basic rule compiles to the same graph the visual builder draws.

## Safety
- Every mutation locks its request row. A decision needs a pending seat in an active level; a general permission is not enough, also not for owners.
- Submitted work has a hash of its material parts. Decisions and completion compare it again; a difference takes the approvals back.
- Nobody decides about work they did (submitter and assignees), also not by delegation, reassignment or override. Exceptions need the workspace setting and the rule, and are audited.
- No eligible approver: ordered fallbacks, then blocked with a message to administrators. Nothing is approved by a deadline or by the absence of levels.
- A level that may be skipped does not count as a guarantee when a drawn workflow is checked.
- Client reviewers decide in the client portal (`client_approvals.approval_stage_id`) and never become members.
- People see their own requests, the ones they review, and what `approval.view_department` / `approval.view_all` or a department position opens.

## Checkpoints
`COMPLETION` (default), `CREATION`, `ASSIGNMENT`, `START`, `STATUS`, `MILESTONE`, `REOPEN`. All but completion hold the change in `pending_change`, answer `409 APPROVAL_SUBMITTED`, and apply it after approval. Guarded: task update, complete, bulk, assign, reopen, create, subtask, duplicate, checklist auto-completion, automations, timer start, milestone update, deleting or re-categorizing a status.

New work and its hold are one transaction: `ApprovalGateService.write` runs the write and `created(userId, taskId, tx)` inside it, and the steps an approval queued run after the commit. Every path that creates a task for a person goes through it (`createTask`, `createSubtask`, `duplicateTask`, project copies and project templates). A subtask of a held task is held with it (`holdOf` walks up the parents) and asks for nothing of its own. The release (`ApprovalEngineService.release`) clears the hold and records `task.assignee.added` in the same transaction; creators skip that event while `CreationOutcome.announced` is set. A withdrawn or cancelled CREATION request leaves the hold in place, and the next attempt to move the task asks again. Client requests are held too, submitted for the project owner (`submitterFor`). Not held, by owner decision: HR onboarding tasks, recurring occurrences and handovers.

## Permissions
`approval.read|submit|decide|manage|export` stay. New: `approval.view_department|view_all|bulk|delegate|reassign|escalate|override|cancel`, `approval_rule.create|edit|publish|archive`, `approval_report.view|export`, `approval_audit.view`, `org_hierarchy.manage`. The manager role no longer holds `approval.manage`.

## Tests
`test/unit/approval-engine.spec.ts`, `test/e2e/approvals.e2e-spec.ts` (PostgreSQL; `TEST_DATABASE_URL` chooses another test database), web `tests/unit/approvals-management.test.ts`.
