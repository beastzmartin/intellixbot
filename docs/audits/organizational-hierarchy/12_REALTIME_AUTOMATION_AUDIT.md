# 12 — Real-Time, Outbox, Automations & Workers Audit

## 1. Real-Time Socket.IO Gateway & Subscription Security (`HIER-013`)

### 1.1 Strengths (`RealtimeGateway` & `SubscriptionService`)
- `RealtimeGateway.handleConnection` (`realtime.gateway.ts:69-133`): Verifies JWT signature AND live PostgreSQL `Session` row (`!session.revokedAt && expiresAt > now && user.status === 'ACTIVE'`), auto-joining only `user:{userId}`.
- `handleSubscribe` (`143-174`): Re-validates active `Session` and workspace `SignInPolicy` on every `subscribe` message, delegating channel authorization to `SubscriptionService.authorizeSubscription`.
- `routeDomainEvent` (`265-335`): Suppresses broad `workspace:{id}` broadcasts when `visibility` is `PRIVATE`, `RESTRICTED`, or `INTERNAL_ONLY`, sends `invalidationOnly: true` envelopes to workspace rooms, and scopes `permissions.changed` directly to `user:{targetUserId}` so one user's permission change doesn't force unrelated users to reload.

### 1.2 Real-Time Security & Functional Bugs (`HIER-013`)
1. **Non-Project Task & Department Channel Bypass (`SubscriptionService.verifyTaskAccess` & `verifyDepartmentAccess`)**:
   - `subscription.service.ts:180-207`: If `task.projectId` is present, calls `projectAccess.assertProjectAction('view')`. If `task.projectId` is `null` (any Inbox/personal/department task), `verifyTaskAccess` **only calls `verifyWorkspaceMembership()`**, skipping `PermissionKey.TASK_READ` and `getEffectiveScope(TASK_READ)`! Any workspace member (including a `GUEST` or `OWN`-scoped employee) can subscribe to `task:{anyNonProjectTaskId}` and receive live task updates, viewer lists, typing indicators, and comment events.
   - `subscription.service.ts:209-224`: `verifyDepartmentAccess` similarly checks only `verifyWorkspaceMembership()` — skipping `DEPARTMENT_VIEW` and department scope.
2. **Cross-Workspace Over-Eviction (`RealtimeGateway.revokeUserWorkspaceSubscriptions`)**:
   - `realtime.gateway.ts:348-372`: When a user is suspended/removed from `workspaceId` B, the loop iterates over all rooms on the user's sockets and forces `sock.leave(room)` for **every `project:*`, `task:*`, and `department:*` room** (`room.startsWith('project:') || room.startsWith('task:') || room.startsWith('department:')`) — ejecting the user from active project/task subscriptions in **unrelated Workspace A** because room names do not carry `workspaceId`!
3. **Missing Room Revocation Triggers**:
   - `routeDomainEvent:321-334` only calls `revokeUserWorkspaceSubscriptions` on 4 `permissions.changed` reasons (`MEMBERSHIP_REVOKED`, `MEMBERSHIP_SUSPENDED`, `ROLE_REVOKED`, `GUEST_EXPIRED`).
   - Removing a user from a **`PRIVATE` project** (`project.member.removed`), revoking a specific role permission (`ROLE_UPDATED` without full `ROLE_REVOKED`), or changing a user's department/reporting manager does NOT eject active `project:{id}` or `task:{id}` socket room memberships!

---

## 2. Outbox & Background Workers Audit

| Worker / Poller | Interval & Mechanism | Scope / Reliability Behavior | Issues Observed |
|---|---|---|---|
| **`OutboxService` (`outbox.service.ts`)** | Polls every `1000ms` (`PENDING`/`FAILED`, `attempts < 5`, `DEAD_LETTER`); LRU 1,000 dedup | Inside `prismaTx`: persists `PENDING` cleanly with DB commit. **Outside `prismaTx`**: immediately sets `status = 'PUBLISHED'` and fires `dispatchToHandlers()` asynchronously! | **`HIER-022`**: Non-transactional `recordEvent` calls are never retried on failure/crash (`PUBLISHED` before handler completes). |
| **`ApprovalWorkerService` (`approval-worker.service.ts`)** | `10s` tick deadlines/retries; `30s` sweep for expired delegations, inactive/suspended seats (`repairSeat`), & deleted tasks | Self-heals invalid seats via PostgreSQL query checking `user`, `workspaceMembership`, `employee`, and `approvalDelegation`. | Solid! Runs v1 legacy adoption on bootstrap (`HIER-029`). |
| **`NotificationDeliveryService` & `Escalation`** | `5s` worker tick (`claimed` locking, retries, failover routing, schedule execution) | Respects quiet hours, digest batching, auto-cancellation on `task.completed` / `approval.*`. | Relies on upstream `NotificationEngineService` (`HIER-006` eventKey mismatch bug). |
| **`TasksService` Recurrence Scheduler** | `60s` tick (`processDueRecurrences`, `processingRecurrenceRules` set) | Creates next occurrence copying departments/watchers & resolving config. | Good idempotent lock set in single instance; multi-instance needs DB lock if scaled horizontally. |
| **`ReportWorkerService` & `ReportsService`** | Async queue / `60s` scheduled report poll | Report Center validates `ReportScopeService` actor at generation & download time. | Solid. |

---

## 3. Automations Engine Security Audit (`HIER-015`)

Inspection of `backend/src/modules/automations/services/automations.service.ts` (`630-750`) exposes serious permission and tenant-isolation bypasses inside `executeAction`:

1. **`ASSIGN_USER` Bypasses All Validation (`691-732`)**:
   - Performs direct `this.prisma.taskAssignment.upsert({ ... })` without calling `TasksService.validateActiveInternalAssignees()` or `ProjectAccessService.validateAssigneesForProject()`. An automation rule can assign **suspended users, removed members, `CLIENT_EXTERNAL` accounts, or users forbidden by a project's `PROJECT_MEMBERS_ONLY` / `SELECTED_DEPARTMENTS_ONLY` policy**.
2. **Global Cross-Workspace `ROUND_ROBIN` Count (`702-707`)**:
   - ```ts
     count: await this.prisma.taskAssignment.count({ where: { userId: m.userId } })
     ```
     Counts `taskAssignment` rows **across ALL workspaces** (and includes deleted, archived, and completed tasks!), skewing load balancing using data from unrelated tenants/organizations (`HIER-015`).
3. **Stale Rule-Creator Authority (`642, 652, 716, 749`)**:
   - All actions attribute `actorId = rule.createdById` without verifying whether `rule.createdById` is still an active member of `rule.workspaceId` or still holds permission for the target project (`PRIVATE`/`RESTRICTED`).
4. **Silent Failure Visibility**:
   - Failed automation actions record `AutomationActionExecution.status = 'FAILED'` and `AutomationExecution.status = 'FAILED'`, yet **dispatch zero notifications** to admins or rule creators (`06_NOTIFICATION_RECIPIENT_MATRIX.md` gap).
