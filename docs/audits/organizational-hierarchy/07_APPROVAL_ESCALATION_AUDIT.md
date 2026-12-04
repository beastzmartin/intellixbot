# 07 — Approval Chains, Escalations & Delegations Audit

## 1. Mermaid Diagram #7 — Approval Engine v2 Resolution, Decision & Escalation Flow

```mermaid
flowchart TD
    Gate["ApprovalGateService.guard() (Checkpoints: CREATION, START, ASSIGNMENT, STATUS, REOPEN, MILESTONE, COMPLETION)"] --> Submit["ApprovalEngineService.submit()"]
    Submit --> Rules["ApprovalRulesService.select() (Priority & Scope-matched Published Rules)"]
    Rules --> Graph["Begin Stage Graph Execution"]
    Graph --> Resolve["ApproverResolverService.resolve()"]

    subgraph Targets["Candidate Resolution Order"]
        R1["TASK_CREATOR, REPORTING_MANAGER, MANAGERS_MANAGER (2-hop), SECONDARY_MANAGER, TEAM_LEAD"]
        R2["DEPARTMENT_HEAD / MANAGER / ASSISTANT_MANAGER / LEAD / QUALITY_REVIEWER / BACKUP_APPROVER"]
        R3["PROJECT_OWNER / MANAGER / LEAD / REVIEWER / APPROVER"]
        R4["WORKSPACE_OWNER / ADMIN / ROLE / MEMBER / EXTERNAL_CLIENT"]
    end

    Resolve --> Targets
    Targets --> Problem{"problem() check: independent (not performer)? active user/WS/employee? holds APPROVAL_DECIDE?"}
    Problem -- Eligible --> DelCheck["delegate(): Follow active ApprovalDelegation <= 5 hops (Dept/Project/Type scoped)"]
    Problem -- Ineligible --> Fallback["Try Ordered Fallback Refs (up to 8) -> Else BLOCK Stage & Notify Workspace Admins"]
    DelCheck --> Seat["Create ApprovalStageApprover (PENDING) + Audit + Outbox"]

    Seat --> Worker["ApprovalWorkerService (10s tick): Deadlines -> runDue() / Actions -> recover() / Every 30s -> Expire Delegations + SQL repairSeat()"]
    Worker --> Escalation["escalate(): REMIND, NOTIFY_MANAGER, NOTIFY_DEPT_HEAD, NOTIFY_ADMIN, REASSIGN_BACKUP, ADD_APPROVER, NEXT_REVIEWER, BLOCK, MARK_OVERDUE"]
```

---

## 2. Strengths Identified (Approval Engine v2)

Inspection of `approvals/` (`approval-engine.service.ts`, `approver-resolver.service.ts`, `approval-query.service.ts`, `approval-actions.service.ts`, `approval-worker.service.ts`, `approvals.service.ts`, `approval-gate.service.ts`) confirms one of the strongest subsystems in the codebase:

1. **Strict Anti-Self-Approval (`independent`)**: `ApproverResolverService.problem()` (`approver-resolver.service.ts:274`), `ApprovalEngineService.decide():859-860`, and `ApprovalEngineService.override():1206` block task performers (`performerIds`) from deciding or overriding their own work (`SELF_APPROVAL_DISALLOWED`).
2. **Real-Time Seat Integrity & Worker Self-Healing**: `ApprovalWorkerService.tick()` (`approval-worker.service.ts:55-67`) queries PostgreSQL every 30s for `PENDING` seats whose user became inactive, deleted, suspended, expired, or terminated (`SUSPENDED`/`DEACTIVATED`/`TERMINATED`), or whose temporary `ApprovalDelegation` expired, and calls `engine.repairSeat(seatId)` to re-resolve or unblock.
3. **Delegation Safety**: `ApprovalsService.createDelegation()` (`approvals.service.ts:779-819`) validates active workspace memberships (blocking `GUEST` & `EXTERNAL_CLIENT`), requires the delegate to hold `PermissionKey.APPROVAL_DECIDE`, prevents self-delegation, acquires a `pg_advisory_xact_lock`, and traverses active overlapping delegations to reject cycles (`CIRCULAR_DELEGATION`).
4. **Concurrency & Transactional Locking**: Decisions, overrides, handovers, and escalations run inside serializable/locked transactions (`lockRequest(tx, requestId)`), check `submissionVersion` and material field drift (`drift(peek)` -> invalidates stale approvals), and enqueue automatic post-approval actions (`ApprovalActionExecution`) with attempt limits (`MAX_ATTEMPTS = 6`).
5. **External Client Segregation**: External client seats (`isExternal = true`) cannot decide via internal API (`USE_CLIENT_PORTAL` at `approval-engine.service.ts:857`), and must decide through `ClientPortalService.decideApproval`, which feeds back into `ApprovalEngineService.clientDecided()`.
6. **Idea Review Segregation**: `ApprovalEngineService.load()` blocks `module === 'IDEA'` (`USE_IDEA_REVIEW`), ensuring Ideas follow strict `ideaVisibilityWhere` + `canReviewIdea` rules inside `IdeaReviewService`.

---

## 3. Identified Gaps & Risks

### 3.1 Reporting Hierarchy Coupling & Single-Hop Limitations (`HIER-005`, `HIER-026`)
- `ApproverResolverService.managerOf()` resolves direct manager (`Employee.reportingManagerId || WorkspaceMembership.reportingManagerId`) cleanly, and `MANAGERS_MANAGER` resolves 2 hops (`managerOf(managerOf(userId))`).
- However, `NEXT_REVIEWER` escalation (`approval-engine.service.ts:1174-1178`) only climbs **1 hop** above pending approvers (`resolver.managerOf(wsId, pending.userId)`), falling back immediately to `WORKSPACE_ADMIN` / `WORKSPACE_OWNER` rather than walking higher up the org hierarchy if a middle manager is unavailable/excluded.
- `ApproverResolverService.departmentsFor` falls back to the oldest `DepartmentMember` (`orderBy: { joinedAt: 'asc' }`) when `workspaceMembership.departmentId` is unset (`HIER-026`).

### 3.2 Legacy Approvals v1 Adoption (`HIER-029` — LOW)
- **Affected Component**: `ApprovalWorkerService.onApplicationBootstrap:27-29`, `NotificationRecipientService.resolveRecipients:123-146`
- **Root Cause**: On every server boot, `ApprovalWorkerService` attempts `convertLegacy()` and `adoptLegacy()`, while `NotificationRecipientService` retains fallback parsing for v1 `workflow.stages` JSON. Dual-path logic increases maintenance surface for stale approvals.
- **Remediation**: Verify migration completion in production DB, archive v1 schemas once adopted count reaches 0, and deprecate the v1 parser branches.

### 3.3 Checklist & Task Proof Review Independence vs `ApprovalEngine`
- **Observation**: `TaskCompletionEngineService.reviewCompletionProof()` (`task-completion-engine.service.ts:1446-1559`) and `reviewLocationException()` (`1757-1815`) require `PermissionKey.TASK_APPROVE`, and `reviewLocationException` blocks self-review (`LOCATION_SELF_REVIEW` at line 1779). However, `reviewCompletionProof()` only checks `TASK_APPROVE` at workspace scope—**without checking `projectAccess` (`assertProjectAction`), `TASK_APPROVE` `PermissionScope`, or whether the reviewer is the submitter** (`task-completion-engine.service.ts:1452-1454`!).
- **Added to Finding Tracker**: Tracked alongside `HIER-001` / `HIER-010` remediation for unified `Tasks` & `CompletionEngine` authorization checks.
