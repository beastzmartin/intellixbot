# 05 — Notification System Architecture & Security Audit

## 1. Mermaid Diagram #6 — Notification Event Pipeline & Failure Points

```mermaid
flowchart LR
    Emitter["Domain Service (Tasks, Projects, HR, Approvals)"] --> Outbox["OutboxService.recordEvent()"]
    Outbox -- "NO prismaTx: Marks PUBLISHED immediately (Non-retryable on fail!) [HIER-022]" --> Bus["In-Memory Event Subscribers"]
    Bus --> Engine["NotificationEngineService.registerOutboxSubscriptions()"]
    Engine -- "13+ Mismatched Underscore/Prefixed Keys! [HIER-006]" --> Lookup["NotificationRegistryService.getDescriptor(eventKey)"]
    Lookup -- "Returns UNDEFINED for mismatched keys!" --> Fallback["Fallback: desc?.defaultRecipients || ['TARGET_USER'] (Drops Assignees/Watchers/Managers!)"]
    Lookup -- "Matched Keys" --> Rules["NotificationRuleService + WorkspaceEventConfig"]
    Fallback --> Resolver["NotificationRecipientService.resolveRecipients()"]
    Rules --> Resolver
    Resolver --> PrivCheck["Privacy Boundaries: Active Mem + PRIVATE Idea + PRIVATE/RESTRICTED Project (Bug: ADMIN allowed on PRIVATE, [] scopedProjectIds skipped!) [HIER-014]"]
    PrivCheck --> Policy["NotificationPolicyService (Per-user prefs, Quiet Hours, Daily/Weekly Digest)"]
    Policy --> Delivery["NotificationDeliveryService (IN_APP -> Socket.IO user:{id}, EMAIL SMTP, WHATSAPP Cloud, PUSH)"]
```

---

## 2. Subsystem Evaluation

### 2.1 Event Coverage & Registry Drift (`HIER-006` — CRITICAL)
`CORE_NOTIFICATION_EVENTS` (`backend/src/modules/notifications/constants/notification-event-registry.ts`) defines **97 event descriptors** across Tasks (`23`), Approvals (`17`), Projects (`11`), People/HR/Depts (`11`), Ideas (`8`), Reports (`4`), Workspace/Account (`6`), Billing/SaaS (`11`), and AI (`6`).

**Critical Defect Verified in Code (`NotificationEngineService` vs `NotificationRegistryService`)**:
`NotificationRegistryService.getDescriptor(eventKey)` (`notification-registry.service.ts:42-44`) runs an exact `Map.get(eventKey)` lookup with **zero normalization**. Meanwhile, `NotificationEngineService.registerOutboxSubscriptions` (`notification-engine.service.ts:187-390`) and deadline sweep (`lines 135, 151`), `ChecklistsService` (`line 1864`), and `WorkspacesService` (`lines 951, 958`) emit **13+ mismatched keys**:

| Outbox Event / Producer | Dispatched `eventKey` in Engine / Caller | Real Registry Key in `CORE_NOTIFICATION_EVENTS` | Impact of Mismatch |
|---|---|---|---|
| `comment.created` | `task.comment_added` | `task.comment.added` | Descriptor `undefined` → falls back to `['TARGET_USER']` (drops `TASK_ASSIGNEE`, `TASK_OWNER`, `TASK_WATCHERS`)! |
| `comment.mention.created` | `task.user_mentioned` | `task.user.mentioned` | Descriptor `undefined`; templates & workspace rules skipped (`overrideRecipientTypes: ['MENTIONED_USERS']` saves mention recipients, but templates fail). |
| `task.status.changed` | `task.status_changed` | `task.status.changed` | Descriptor `undefined` → `['TARGET_USER']` with `targetUserId=null` → **0 recipients notified** without custom rules! |
| `task.updated` (priority) | `task.priority_changed` | `task.priority.changed` | Same: descriptor `undefined` → **0 recipients notified**! |
| `task.updated` (dueDate) | `task.due_date_changed` | `task.due_date.changed` | Same: descriptor `undefined` → **0 recipients notified**! |
| `task.checklist.updated` / `checklists.service.ts:1864` | `task.checklist_completed` | `task.checklist.completed` | Same: descriptor `undefined` → **0 recipients notified**! |
| `department.member.added` | `department.member_added` | `department.member.added` | Descriptor `undefined` (rescued only by `p.userId` explicit push). |
| `project.member.added` | `project.member_added` | `project.member.added` | Descriptor `undefined`! |
| `project.status.changed` / `intellix.service:462` | `project.status_changed` | `project.status.changed` | Descriptor `undefined` → `['TARGET_USER']` → **0 project members notified**! |
| `NotificationEngineService:135` | `project.deadline_approaching` | `project.deadline.approaching` | Descriptor `undefined` → **0 recipients notified**! |
| `milestone.completed` | `project.milestone_completed` | `milestone.completed` | Descriptor `undefined` → **0 recipients notified**! |
| `NotificationEngineService:151` | `project.milestone_overdue` | `milestone.overdue` | Descriptor `undefined` → **0 recipients notified**! |
| `workspaces.service.ts:958` | `workspace.ownership_transferred` | `workspace.ownership.transferred` | Descriptor `undefined`! |
| `client.invitation.accepted` | `client.invitation_accepted` | *(Not in registry)* | Descriptor `undefined`! |
| `task.client_request.created` | `task.client_request` | *(Not in registry)* | Descriptor `undefined`! |
| `approval.decided` | `approval.decision` | *(Not in registry; registry has `.approved`/`.rejected`/`.changes_requested`)* | Descriptor `undefined`! |

Additionally, multiple registry events have **no active producer emission** (`employee.department.changed`, `employee.role.changed`, `department.manager.changed`, `department.workload.exceeded`, `task.reassigned` on single task reassignment, `workspace.permission.changed`, `ai.*` via outbox).

---

### 2.2 Hierarchy & Privacy Boundary Checks (`NotificationRecipientService`)
`NotificationRecipientService.resolveRecipients` (`notification-recipient.service.ts:43-394`) performs real DB resolution and enforces several important boundaries:
- **Positive Controls**:
  - Verifies `User.status === 'ACTIVE'` and `deletedAt === null`.
  - Verifies active `WorkspaceMembership` (`status === 'ACTIVE'` and `expiresAt > now`). Removed/suspended/expired members are filtered out cleanly at lines 328–331.
  - Enforces `PRIVATE` idea boundary (`authorId`, `assigneeId`, `reviewerId`, `followers` only; lines 334–341).
  - Enforces self-suppression (`actorId` excluded unless `ACTOR` explicitly requested or `suppressSelf === false`).
- **Security & Accuracy Gaps**:
  1. **`PRIVATE` Project Leak to Workspace Admins (`HIER-014`)**: Lines 344–346 check `isAdminOrOwner = mem?.memberType === 'OWNER' || mem?.memberType === 'ADMIN'` and allow `ADMIN` into `PRIVATE` project notifications, contradicting `ProjectAccessService` (which excludes non-member Workspace Admins from `PRIVATE` projects). Also checks `mem?.memberType` rather than `mem?.role?.key`.
  2. **Empty `scopedProjectIds` Guest Bypass (`HIER-022`)**: Line 363 `if (Array.isArray(allowedP) && allowedP.length > 0 && !allowedP.includes(effectiveProjId))` skips filtering when `scopedProjectIds` is `'[]'` (an invited guest with zero assigned projects!). Same pattern for `scopedTaskIds` on line 373 (`length > 0`).
  3. **`WORKSPACE_ADMINS` Lookup Defect**: Line 257 queries `memberType: { in: ['OWNER', 'ADMIN'] }` instead of `role: { key: { in: ['OWNER', 'ADMIN'] } }`.
  4. **Reporting Manager 1-Hop Limit**: Lines 229–241 resolve only direct `reportingManagerId` (no `SECONDARY_MANAGER`, no `TEAM_LEAD`, no multi-level escalation upward).

---

### 2.3 Delivery, Preferences, Quiet Hours, Unread Counts & Deep Links
- **Channels**: In-App (`NotificationsService` + Socket.IO `notification.created`), Email (`SmtpTransportService`), WhatsApp (`IntellixService` / workspace Cloud connection), Push (`PushTransportService`).
- **Quiet Hours & Digests**: Implemented timezone-aware inside `NotificationEngineService:639-723` (`NotificationSchedule` `QUIET_HOURS_DEFERRED`, `DIGEST_DAILY`, `DIGEST_WEEKLY`).
- **Unread Sync & Snooze/Archive**: `NotificationsService` correctly groups unread counts by `workspaceId`, filters out active snoozes (`snoozedUntil > now`) and `archivedAt != null`, verifies `notif.recipientUserId === userId` on every read/unread/archive/snooze mutation, and emits `notification.read` + `notification.unread_count` over Socket.IO.
- **Deep Link Gap (`HIER-027`)**: Notification payloads embed static `/tasks/{{resource_id}}` deep links; clicking them triggers frontend/mobile navigation, where target authorization relies on the destination endpoint (safe on `queryTasks` / `ProjectAccessService`, **unsafe on `getTask` / `getTaskActivity` due to `HIER-001`**). Deferred replays check deleted/archived status for `TASK`, but previously delivered inbox notifications retain old titles if a user is later removed from a `PRIVATE` project.

---

### 2.4 Outbox Non-Transactional Reliability Gap (`HIER-022`)
In `OutboxService.recordEvent` (`outbox.service.ts:76-100`), callers that invoke `recordEvent(...)` **without a `prismaTx`** mark the `OutboxEvent` row `status: 'PUBLISHED'` immediately while running `this.dispatchToHandlers(fullEvent).catch(...)` asynchronously. Any handler failure or process restart permanently drops notification and automation delivery without dead-letter retry.
