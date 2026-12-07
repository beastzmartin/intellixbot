# Automation Studio — Part 5: Cross-module triggers, conditions and actions

Status: **IMPLEMENTED**, 2026-12-06, on `feat/mobile-app` (uncommitted, next to other sessions' Attendance/HRMS work). Builds on Parts 1–4 (`AUTOMATION_STUDIO_FOUNDATION.md`, `AUTOMATION_STUDIO_RUNTIME.md`, `AUTOMATION_STUDIO_BUILDER.md`, `AUTOMATION_STUDIO_ADVANCED.md`). The Part 5 domain list arrived with the Part 5 prompt, which resolves `AUTO-BLK-002`.

## 1. What this part adds

| Piece | Path | Role |
| :--- | :--- | :--- |
| Domain pack (pure) | `backend/src/modules/automations/domain/domain-pack.ts` | Event contracts, trigger and action descriptors, module matrix rows |
| Domain pack service | `backend/src/modules/automations/domain/domain-pack.service.ts` | Registers the pack; accepts/refuses events (contract, tenant, consent); overdue sweep; action executors; matrix view |
| Matrix endpoint | `backend/src/modules/automations/domain/domain-pack.controller.ts` | `GET /api/v1/workspaces/{ws}/automations/module-matrix` (`automation.read`) |
| Origin propagation | `backend/src/modules/events/automation-origin.context.ts`, `OutboxService.recordEvent` | Events recorded inside a Studio step carry `_originRuleId`, `_originRunId`, `_chainDepth`, `_causationEventId` |
| Deterministic event ids | `backend/src/modules/events/deterministic-id.ts` | Repeatable facts (overdue, geofence, billing alert) get one id |
| Runtime wiring | `automation-runtime.service.ts` (`startEventRuns`, `executeStep`, `dispatch`, `tick`) | Acceptance before runs start, loop guard, suspension, project scope from event data, consent before every step, origin context around executors, overdue sweep each minute |
| Producers | `location-intelligence/services/geofence.service.ts` (`location.geofence_*`), `saas/core/metering.service.ts` (`billing.alert`) | Authoritative events that did not reach the outbox before |
| Reference checks | `automation-foundation.service.ts` | New picker entities `task_list`, `report` checked against the workspace |
| Web | `web-frontend/src/lib/automations/module-matrix.ts`, `components/automations/ModuleCoverage.tsx`, `app/automations/page.tsx`, list/report pickers in `AutomationBuilder.tsx` / `AdvancedBuilder.tsx`, `lib/api/automation-studio.api.ts` | Coverage panel; builders pick lists and reports |
| Mobile | `mobile-frontend/src/features/automations/types/moduleMatrix.ts`, `components/ModuleCoverage.tsx`, `hooks/useAutomations.ts` (`useAutomationModuleMatrix`), `api/automationsApi.ts`, `config/api.ts` | Same contract, coverage section under the automations list |

No migration. API impact: one new GET path; no existing path or schema changed (OpenAPI diff).

## 2. Module capability matrix

Served by the endpoint with per-workspace state (`AVAILABLE`, `UNAVAILABLE` + reasons, `NOT_PERMITTED`, `NOT_REGISTERED`, `DEFERRED` + dependency). Deferred rows are never registered, so no builder can publish them. Billing owner "run meter" = the workflow run is counted by `MeteringService` (`automation_runs`, plan limit); no step is charged.

| Module | Trigger / condition / action | Capability | Canonical service | Actor / permission | Classification | State |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Tasks | created, status, priority, assignee, completed, reopened, comment | `tasks.trigger.*` (Part 1) | `TasksService.emitTaskEvent`, `TaskCompletionEngineService` | principal + `task.read` | internal | enabled |
| Tasks | becomes overdue (escalation) | `tasks.trigger.task_overdue` | `DomainPackService.sweepOverdueTasks` → `task.overdue` | `task.read` | internal | enabled |
| Tasks | reassigned / unblocked | `tasks.trigger.task_reassigned`, `dependency_unblocked` | `TasksService` / `TaskCompletionEngineService` | `task.read` | internal | enabled |
| Tasks | create task | `tasks.action.create_task` | `TasksService.createTask` (list access, assignee eligibility, project policy) | `task.create` | internal | enabled |
| Tasks | assign (named / least-loaded eligible dept member), status, priority, department, comment | `tasks.action.*` (Part 1) | `AutomationsService.runStudioAction` → `assertCanAssignTaskTargets`, `ProjectAccessService.getEligibleAssignees` | `task.assign`/`task.update`/`comment.create` | internal | enabled |
| Tasks | recurrence occurrence | `tasks.trigger.task_created` | `processDueRecurrences` → `task.created` | `task.read` | internal | enabled |
| Tasks | subtask created; deadline changed | — | — | — | — | **deferred**: no typed `task.subtask.created` / `task.due_date.changed` event is recorded |
| Projects | created, status changed, completed, member added, milestone completed | `projects.trigger.*` | `ProjectsService`, `ProjectProgressService`, `ProjectCollaborationService` | `project.read`, module `projects` | internal | enabled |
| Projects | generic update | — | — | — | — | **deferred**: `project.updated` never recorded |
| Departments | member added, manager changed | `departments.trigger.*` | `DepartmentsService` | `departments.view` | internal | enabled |
| Departments | notify / escalate to department manager, heads, managers, reporting manager | `departments.action.notify_managers` | `resolveManagers` (current hierarchy, active members only) → `NotificationsService.createNotification` (in-app; target access re-checked) | `departments.view` | notification | enabled |
| Teams | membership changes; custom-role recipients | — | — | — | — | **deferred**: `TeamsService` records no events; no scoped custom-role resolver |
| Attendance | check-in/out, late/early, missed checkout/absence, overtime, shift starting soon, regularization, period lifecycle, repeated exceptions; notify, flag exception | `attendance.*` (registered by HR, Attendance 2.0) | `AttendanceService`, `AttendanceReconciliationService`, `AttendanceAutomationService` (shift + workspace time zone; overnight dateKey) | `attendance.manage`, feature `attendance_automation` | personal data | enabled (owned by HR) |
| HRMS | probation ending, document expiring, onboarding overdue, performance deadline, celebrations | `hrms.*` (registered by HRMS) | `HrmsAutomationService` | HRMS permissions | personal data | enabled (owned by HRMS) |
| HRMS | employee transferred / offboarded | `hrms.trigger.employee_transferred`, `employee_offboarded` | `HrmsEmployeesService` | `employees.view`, module `hrms` | personal data | enabled |
| HRMS | leave submitted / decided | — | — | — | — | **deferred**: `leave.*` go only to the notification engine |
| Approvals | requested, decided (final), escalated, overdue/reminder | `approvals.trigger.*` | `ApprovalEngineService.notify` (final decision, delegation, self-approval rules applied by the engine) | `approval.read`, module `approvals` | internal | enabled |
| Approvals | authorized continuation | `flow.wait_for_approval` (Part 2) | `AutomationRuntimeService.runWait` (first of decision/timeout wins by CAS) | `task.read` | internal | enabled |
| Reports | scheduled report delivered | `reports.trigger.schedule_delivered` | `ReportsService.runScheduleNow` | `reports.read` | internal | enabled |
| Reports | send a report | `reports.action.deliver_report` | `ReportsService.runReport` per recipient (own scope, visibility) → in-app link | `reports.manage`, module `reports` | notification | enabled |
| Reports | email / WhatsApp delivery | — | — | — | — | **deferred**: channel delivery and metering are Part 6 |
| Location | geofence entry / exit / dwell | `location.trigger.geofence_event` | `GeofenceService.event` → `location.geofence_*` (ids only) | `location_intel.live_view`; integration `location_intelligence` (workspace switch) | personal data | enabled when Location is on (else `INTEGRATION_NOT_CONNECTED`) |
| Location | field visit, gap exceptions | — | — | — | — | **deferred**: recorded only as `task.updated` / notifications |
| Workspace | member joined, role changed, ownership transferred | `workspace.trigger.*` | `InvitationsService`, `WorkspacesService` | `workspace.members.read` | internal | enabled |
| Workspace | suspended | — | — | — | — | **deferred** as a trigger (audited, not evented); suspension stops every run instead |
| Billing | low balance, usage threshold, renewal / trial ending | `billing.trigger.billing_alert` | `MeteringService.notifyOwner` → `billing.alert` | `billing.view` | financial signal (grants no spending authority) | enabled |
| Billing | payment received / failed | — | — | — | — | **deferred**: no authoritative payment event |

## 3. Event contract (both clients and Part 6)

`DOMAIN_EVENT_CONTRACTS` declares, per event type: lower-case resource type(s), required data, the record that must belong to the event's workspace (`task`, `project`, `milestone`, `department`, `approval`, `membership`, `employee`, `place`, `report`, `workspace`), the only data fields a run may copy, an optional consent subject (location) and an optional authoritative producer (`billing.alert` → `_producer: 'saas.metering'`).

Processing of one outbox event (`AutomationRuntimeService.onDomainEvent`):
1. Envelope (Part 1) and inbox insert by event id (duplicates stop here; waits are satisfied from here as before).
2. `DomainPackService.accept`: contract shape and uuid/enum types → ownership in the workspace → consent current (location). Refusals are written to the inbox row (`envelope.refused`, e.g. `TENANT_MISMATCH:project`, `CONSENT_NOT_CURRENT`, `PRODUCER_NOT_AUTHORITATIVE:none`) and start nothing.
3. Workspace must be `ACTIVE` (suspended/archived/deleted: nothing starts; in-flight steps already fail `ENTITLEMENT_REVOKED`).
4. Rules: an event whose `_originRuleId` is the rule itself never starts it again (loop guard); chain depth ≤ 5 as before; PROJECT scope uses `task.projectId` or the event's `projectId`.
5. Run context gets the trigger variables (`project.*`, `department.*`, `approval.*`, `member.*`, `employee.*`, `geofence.*`, `billing.*`, `report.*`, `overdue.*`, …) and a minimised `event.data` (declared fields + correlation ids only).

Before every step: principal, permissions, entitlement (Part 2) and, for consent-bound runs, current consent (`CONSENT_WITHDRAWN`). Executors run inside the origin context, so every event a domain command records during the step is stamped.

Recipients are resolved and scoped when the step runs: `notify_managers` re-reads the department manager, HEAD/MANAGER members and the reporting manager, keeps active internal members only, and `NotificationsService.createNotification` re-checks that each person can see the record (a manager who cannot view a project is not told about it). `deliver_report` re-runs the report as each recipient.

## 4. Audit findings (December, `docs/audits/organizational-hierarchy/12_REALTIME_AUTOMATION_AUDIT.md`) — disposition

| Finding | Verified on this tree | Disposition |
| :--- | :--- | :--- |
| ASSIGN_USER bypasses validation | No longer true: `assertCanAssignTaskTargets` + project eligibility on both paths | Closed (E2E: suspended member never picked; manual entry refuses it too) |
| Global cross-workspace round-robin count | No longer true: counts are `workspaceId`-scoped, open tasks only | Closed (E2E: 5 open tasks in wsA2 do not count) |
| Advisory lock error swallowed (AUTO-004) | True | **Fixed**: lock failure now fails the pick |
| Stale rule-creator authority | Holds for Studio: principal + permissions re-checked each step | Closed (E2E: demoted admin → `AUTHORITY_REVOKED`, nothing written) |
| Silent failure visibility | Classic: `automation.failed` event; Studio: run/step status + failure code | Unchanged; Part 6 owns failure notifications |

## 5. Verification (2026-12-06)

| Command (from `backend/` unless stated) | Exit | Result |
| :--- | :--- | :--- |
| `NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit -p tsconfig.json` | 0 | 0 errors |
| `npx jest test/unit/automation-domain-pack.spec.ts` | 0 | 12/12 |
| `TEST_DATABASE_URL=…/task_management_domainpack_test npx jest --config ./test/jest-e2e.json test/e2e/automation-domain-pack-postgres.e2e-spec.ts` (6 GB heap) | 0 | 12/12 |
| `TS_NODE_TRANSPILE_ONLY=true npm run openapi:export` | 0 | +1 path, nothing else changed |
| Regression suites | see `.ai/PROGRESS.md` | |

E2E coverage per module (real producers): projects (HTTP `PATCH /projects/:id` → one run, duplicate + concurrent re-delivery → still one, foreign-tenant project refused, wsA2 rule never started, recipient without project access not notified); departments (HTTP add member → managers resolved at execution, suspended manager skipped, minimised event data); tasks (overdue sweep raced by two callers → one run per due date, new due date → new run, done tasks ignored, private project outcome equals the canonical `ProjectAccessService` decision and the manual comment route, demoted principal → `AUTHORITY_REVOKED`); assignment (least-loaded eligible member counted only in this workspace, suspended member never picked, manual route agrees); create task + loop guard (one run, caused event stamped `_originRuleId`, `_chainDepth: 1`); approvals (engine `notify` → decided trigger, condition on `approval.event`; rejection and timeout racing on one wait → exactly one branch); location (geofence producer, duplicate entry → one run, ids only in the run, consent withdrawn while waiting → `CONSENT_WITHDRAWN`, no consent → no run); reports (recipient whose share is revoked during a delay gets nothing); billing (replayed alert → one run, forged alert refused, wallet balance, ledger and holds unchanged); workspace (suspended → no run; reactivated → run); no 5xx, no bad queries.

Night shifts: no attendance code changed in this part; overnight date keys are covered by `test/unit/hr/attendance-calculator.spec.ts` ("overnight shift dateKey resolution") and the Attendance 2.0 E2E suites.

## 6. Handoff to Part 6

- Matrix and states: `GET /workspaces/{ws}/automations/module-matrix`; rows in `MODULE_MATRIX`.
- Verified entry points: `TasksService.createTask`, `AutomationsService.runStudioAction`, `NotificationsService.createNotification`, `ReportsService.runReport`, `ApprovalEngineService.notify`, `GeofenceService.event`, `MeteringService.notifyOwner`, `DomainPackService.sweepOverdueTasks` / `resolveManagers` / `accept` / `consentCurrent`.
- Recipient contract: resolvers return active internal members only; delivery re-checks target access; dedupe key `auto:<operationKey>:<userId>` makes re-sends idempotent (`idempotentRetry: true`).
- Billing owner per operation: every Part 5 capability is `RUN_METER` (no per-step charge); `billing.alert` is a signal and grants no spending authority. Paid channels (email/WhatsApp reports, external delivery, AI) stay with Part 6 and `CentralWalletService` (DEC-215, AUTO-BLK-001).
- Runnable fixtures: `test/e2e/automation-domain-pack-postgres.e2e-spec.ts` (own `*_test` DB; real producers, two worker ids, controlled clock), `test/unit/automation-domain-pack.spec.ts`.
- Deferred items and their dependencies: the **deferred** rows in §2.
