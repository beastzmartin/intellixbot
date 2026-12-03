# Mobile App: Master Prompts for the Remaining Parts (10–24)

> Written 2026-12-03 from `contracts/api/openapi.json` (980 paths, 1,177 operations),
> `backend/src/modules/*`, `mobile-frontend/src/**` and `.ai/*`.
> Each part lists **only operations the mobile app does not call yet**. Anything Parts 1–4, 8 and 9 already built is skipped.

---

## 0. How to use this file

- **Option A, one prompt:** paste §3 (Shared Preamble) followed by §4 (All-in-One Master Prompt). The agent works through Parts 10–24 in order and stops after each part for review.
- **Option B, part by part (recommended):** paste §3 (Shared Preamble) followed by **one** part from §5. Run the parts in the order given. Commit and review each part before starting the next.
- Numbers 5, 6 and 7 are not reused. The sibling folder `~/Documents/Task Management System/mobile-frontend` (no trailing space) holds unbound drafts that used those numbers (projects, calendar, offline sync, notifications). In this app, the offline and realtime parts were rebuilt in Part 8. Wherever `.ai/KNOWN_ISSUES.md` says "deferred to Part 5" (MOB4-002..004), read it as **Part 10**.

---

## 1. Coverage analysis (what exists vs. what is left)

How this was measured: every path string in `mobile-frontend/src` (excluding `generated/`) was normalised and compared with every contract path. The percentage is mobile coverage per backend tag.

| Area | Mobile calls today | Left | Goes to |
| --- | --- | --- | --- |
| Authentication & Sessions | 17/36 | 19 (13 usable; 6 are legacy aliases or web-only redirects) | Part 15 |
| Account Security | 7/16 | 9 | Part 15 |
| User Profile & Onboarding | 2/16 | 14 | Part 15 |
| User Context & Workspace Switching | 3/9 | 6 | Part 14 |
| Tasks | 17/59 | 42 | Parts 10, 11 |
| Checklists | 3/17 | 14 | Part 11 |
| Labels | 4/7 | 3 | Part 10 |
| Task Dependencies & Relationships | 4/12 | 8 | Part 10 |
| Time Tracking | 7/10 | 3 | Part 19 |
| Custom Fields | 6/15 | 9 | Part 19 |
| Task Lists / Folders / Task Statuses | 1/8 · 0/6 · 0/4 | 7 · 6 · 4 | Parts 12, 10, 19 |
| Projects | 2/61 | 59 | Part 12 |
| Centralized Storage & Files | 0/5 | 5 | Part 10 |
| Notifications / Announcements | 0/23 · 0/4 | 27 | Part 13 |
| Productivity & Views / Activity Feed | 2/14 · 0/4 | 16 | Part 14 |
| Dashboards / Analytics & Insights | 4/22 · 4/5 | 19 | Part 14 |
| Workspaces / Organizations / RBAC / Team Access / Audit | 1/33 · 0/15 · 2/14 · 0/3 · 0/1 | 63 | Parts 16, 17 |
| People & Accounts / Invitations / Teams / Departments / Org hierarchy | 2/16 · 6/15 · 4/9 · 7/16 · 0/7 | 49 | Part 16 (+2 in Part 12) |
| Clients & Client Portal | 0/29 | 29 | Part 18 |
| Task Settings & Configuration / Workload & Capacity | 1/30 · 1/6 | 34 | Part 19 |
| Ideas & Innovation (admin bits) | 32/42 | 10 | Part 19 |
| Approvals & Workflows / Approval rules | 13/25 · 10/31 | 33 | Parts 11 (1), 20 |
| Workspace Notifications (admin) | 0/28 | 28 | Part 20 |
| Report Center / Reports & Analytics Engine / Reports · AI | 14/40 · 0/29 · 3/7 | 59 | Part 21 |
| Employees, Attendance & Leave | 8/17 | 9 | Part 21 |
| Billing & Subscription / Public plans | 0/29 · 1/2 | 30 | Part 22 |
| AI Engine / AI Control (ws) / AI Usage & Billing (ws) | 6/15 · 0/16 · 1/9 | 33 | Part 22 |
| Integrations Hub / Support / Affiliates | 0/44 · 0/6 · 0/4 | 53 | Part 23 |
| Automations, Ideas · AI, Tasks · AI Task Creator | 9/9 · 10/10 · 8/8 | 0 | **Done. Skip.** |
| Platform Administration, Platform AI Control Center, Platform AI Engine, Platform Integrations Hub, Platform Notification Management | 0/252 | Not for mobile | Excluded (§6) |
| Webhooks, Health, `/mcp`, System Information | 0/8 | Not for mobile (except `/system/info` in Part 24) | Excluded (§6) |

---

## 2. Already built: do NOT rebuild (skip list)

| Part | Delivered (keep, extend only) |
| --- | --- |
| 1 | Transport (`src/api/client.ts`, `scoped.ts`, `parse.ts`, `problem-details.ts`), vault, biometric lock, refresh coordinator, branding, Graphite design system |
| 2 | OTP sign-in (WhatsApp/SMS/email), password login, MFA verify, phone gate, step-up re-auth, Google native sign-in + link, onboarding **gate** (sends people to web) |
| 3 | Workspace context (`/me/context`, switch), dual-scoped RBAC (`src/access/capabilities.ts`), directory (people, departments, teams read), my invitations (accept/decline), Account Security (identifiers, password, sessions, re-auth) |
| 4 | 7 productivity views, unified create, detail, complete/reopen/archive/trash/restore, subtasks, checklist create/toggle/add item, labels set, relations, dependencies, 14 custom-field types, deadline picker, time tracking (start/stop/manual/edit/delete) |
| 8 | Approvals inbox and actions, Automations (all 9 ops), Ideas (32/42 ops) + Idea→Task, AI assistant + voice task creation (all 8 ops), offline outbox/cache (`src/infrastructure/offline`), `/realtime` Socket.IO client, audio adapter, deep links (`atmp://`, `https://app.atmp.io`) |
| 9 | Home dashboard, personal analytics, workload view, attendance (today, check-in/out, history), leave (apply, list, decide), report center (generate, list, download CSV, AI summary), chart kit (`src/components/charts`) |
| Follow-up | `useCapability` fix in task screens, `fetchMyTasks` workspace filter |

Open gaps that the new parts must close: **MOB2-001** (native onboarding + registration) → Part 15, **MOB4-002/003/004** (edit sheet, pickers, bulk) → Part 10, **MOB9-004** (reassign from workload) → Part 10, **MOB9-006** (native date picker) → Part 24.

---

## 3. Shared Preamble (paste at the top of EVERY part prompt)

```text
You are continuing the ATMP mobile app (bare React Native 0.76, TypeScript strict, iOS + Android).

LOCATION
- The real app is in "/Users/muzammil/Documents/Task Management System " (the folder name ENDS WITH A SPACE). Quote the path. The folder without the space only holds old drafts.
- Work on branch feat/mobile-app. Before editing anything, check for other sessions working in this folder (recent file mtimes, running node/jest processes). If the folder is busy, use a git worktree with symlinked node_modules.
- Do not touch the owner's uncommitted contracts/api/openapi.json tag edit or .ai/PR_AI_PHASE.md.

READ FIRST (mandatory, in order)
AGENTS.md, PROJECT.md, .ai/MEMORY.md, .ai/CONTEXT.md, .ai/RULES.md, .ai/PROGRESS.md, .ai/CURRENT_TASK.md, .ai/HANDOFF.md, .ai/KNOWN_ISSUES.md (§25–§28),
mobile-frontend/README.md, mobile-frontend/docs/PART8_CONTRACT_MATRIX.md, mobile-frontend/docs/PART_09_IMPLEMENTATION_REPORT.md,
mobile-frontend/docs/NEXT_PARTS_MASTER_PROMPTS.md (this file), docs/architecture/MOBILE_ARCHITECTURE.md, docs/architecture/MOBILE_INTEGRATION_HANDOFF.md,
docs/design/MOBILE_UX_GUIDELINES.md, docs/api/ERROR_HANDLING.md, plus the product/architecture doc named in your part.

SOURCE OF TRUTH
- contracts/api/openapi.json and the backend controller/service/DTO source in backend/src/modules/<module>. When they disagree, follow the backend source, write down the difference in KNOWN_ISSUES, and never invent a field, enum, status or error code.
- The server is authoritative. The client never decides permissions, totals, tenancy or state transitions on its own.

CONVENTIONS ALREADY IN THE APP (follow them, do not create parallel ones)
- Paths: add each new path to src/config/api.ts (apiPaths). Paths are relative to getApiBase(); never write "/api/v1" in a path, because the transport rejects it.
- Reads: scopedRead(scope, path, ZodSchema, {signal, query}). Writes: scopedWrite(...), using {stillCurrent, result}. Scope lives in the path only, with no tenant headers.
- Runtime validation: a zod schema for every response (src/api/responses.ts or the feature's schemas.ts). Generated types: npm run generate:api.
- Permissions: add capabilities to src/access/capabilities.ts using real PermissionKey values (npm run sync:permissions). In screens use useCapability(capabilityId), not usePermission. Hide what is denied, and still handle a 403 from the server.
- Errors: RFC 7807 via problem-details.ts. Show fieldIssues inline. Show human messages, never raw codes or stack traces.
- Creates: a stable UUID v4 idempotencyKey generated when the sheet opens and reused on retry.
- Offline: read-only snapshots via useCachedScopedQuery + <SyncNotice>. Queue writes in the outbox only where the part says so. Online-only actions say so in the UI.
- Realtime: subscribe through src/infrastructure/realtime (useRealtimeEvents). Socket auth goes in the handshake auth.token. Treat events as hints and re-fetch from REST.
- Deep links: register new routes in src/infrastructure/deep-linking. They must never bypass auth, biometric lock or the phone gate.
- Navigation: add routes in src/navigation/registry.ts and types.ts, gated by capability. Keep tab order unless the part says otherwise.
- UI: the Graphite design system (src/design). Light and dark themes, large text, VoiceOver/TalkBack labels, reduced motion, 44pt touch targets. No emoji labels, no gradient text.

DEPENDENCIES
- No new npm/native library without approval. If one is needed, mark it PROPOSED in .ai/DECISIONS.md, build behind an adapter that fails closed with a clear message, and continue. Already PROPOSED: @react-native-firebase/app + messaging, react-native-blob-util. Probably needed: document/image picker, geolocation, date-time picker.

SECURITY
- Access tokens stay in memory. Refresh tokens stay in the hardware vault. Never put tokens, OTPs or phone numbers in logs, SQLite, the outbox, analytics or test fixtures.
- Uploads: check size and MIME against the server's limits before sending, and use the server's presigned or upload flow only.
- Downloads: validated relative links, content-type check, secureDownload in src/infrastructure/downloads.

TESTS AND VERIFICATION (gate for "done")
- Unit tests in tests/unit/partNN/: contract bindings (method + path exist in openapi.json), zod schemas, capability gating, reducers/state machines, error mapping.
- Run from mobile-frontend/: npm run typecheck, npm run lint, npm test, npm run check:api-drift, npm run check:permissions-drift, and both release bundles (iOS and Android).
- Live checks: tests/integration/live-partNN.test.ts against an isolated backend (recipe: .ai/HANDOFF.md "Live QA recipe": own *_test database, INTELLIX_API_URL=http://127.0.0.1:9, port 4310, fictitious +9190000009xx numbers, DEFAULT_TEST_OTP, a fresh number for each run). Never write test data to task_management_dev.
- Report honestly: what passed, what was skipped, and why.

FINISH (AGENTS.md Step 3)
- Write mobile-frontend/docs/PART_NN_IMPLEMENTATION_REPORT.md (endpoint inventory with capability, screens, offline matrix, realtime events, blocked items).
- Update mobile-frontend/README.md, .ai/PROGRESS.md, CURRENT_TASK.md, DECISIONS.md (DEC-1xx), KNOWN_ISSUES.md (new §, MOBNN-xxx), NEXT_STEPS.md, HANDOFF.md and CHANGELOG.md.
- Do not commit or push unless the owner asks.
```

---

## 4. All-in-One Master Prompt (Option A)

```text
[paste §3 Shared Preamble above this line]

MISSION: Bring the ATMP mobile app to feature parity with the backend for every end-user and workspace-admin capability, in 15 parts (Parts 10–24 in mobile-frontend/docs/NEXT_PARTS_MASTER_PROMPTS.md §5). Do not rebuild anything in §2 (Parts 1–4, 8, 9). Do not build super-admin/platform screens (§6).

ORDER (each part depends on the ones before it):
10 Task editing, pickers & collaboration → 11 Advanced task features (recurrence, reminders, proof, location, checklists, templates)
→ 12 Projects, task lists & folders → 13 Notifications, push & announcements → 14 Search, saved views, My Work, dashboards & activity
→ 15 Profile, registration, native onboarding & account security → 16 People, members, invitations, teams & departments
→ 17 Workspace, organization, roles & audit administration → 18 Clients & client portal → 19 Workspace configuration (task settings, statuses, custom fields, capacity, time approvals, ideas admin)
→ 20 Approval workflow & rule admin + workspace notification rules → 21 Reports engine, report builder & HR records
→ 22 Billing, subscription & AI usage → 23 Integrations, support & affiliates → 24 Release hardening & native readiness.

FOR EACH PART:
1. Re-read the part's section in §5 and the backend module source for every operation listed.
2. Write a short contract matrix (operation → DTO → response → permission → mobile screen) in the part report before coding.
3. Build API bindings, then state/hooks, then screens, then navigation/deep links/realtime, then tests.
4. Run the full verification gate. Fix what fails. Record what could not be run.
5. Update the docs and .ai memory. Then STOP and summarise for the owner: what was built, test counts, blocked items and PROPOSED dependencies. Wait for "continue" before the next part.

STOP CONDITIONS: a contract operation that does not exist, a library that needs approval, store-policy questions (Part 22), and missing QA environments. Record each one and move on inside the part. Never fake an implementation.
```

---

## 5. Part-by-part prompts (Option B)

Every part below is a complete prompt **after** the Shared Preamble.

---

### Part 10: Task Editing, Pickers, Assignees & Collaboration

```text
PART 10: Task editing, pickers, assignees, watchers, comments, attachments, bulk actions.
Closes MOB4-002 (EditTaskSheet), MOB4-003 (pickers), MOB4-004 (bulk), MOB9-004 (reassign from workload).
Read: docs/architecture/ADVANCED_TASK_ENGINE_ARCHITECTURE.md, backend/src/modules/{tasks,task-relations,labels,task-statuses}, src/features/tasks/** (Part 4).

ALREADY BOUND (reuse): fetchCreateContext, fetchApplicableFields, fetchWorkspaceLabels, updateTask, relations/dependencies add, labels PUT.

NEW OPERATIONS
Assignees and edit
  POST   /tasks/{taskId}/assignees
  DELETE /tasks/{taskId}/assignees/{userId}
  GET    /workspaces/{workspaceId}/task-statuses            (status picker; read only in this part)
  POST   /tasks/{taskId}/move
  POST   /tasks/{taskId}/reorder
  POST   /tasks/{taskId}/reparent
  POST   /tasks/{taskId}/duplicate
  POST   /projects/{projectId}/tasks                         (create inside a project)
  POST   /task-lists/{taskListId}/tasks                      (create inside a task list)
Bulk
  POST   /tasks/bulk
  POST   /tasks/bulk-move-project
  POST   /tasks/query                                        (cross-workspace query, if the backend allows it for the user)
Watchers
  GET/POST/PUT/DELETE /tasks/{taskId}/watchers
  DELETE /tasks/{taskId}/watchers/{targetUserId}
Comments
  GET    /tasks/{taskId}/comments
  POST   /tasks/{taskId}/comments                            (@mentions, using the member picker)
  POST   /tasks/{taskId}/comments/{commentId}/reactions
  DELETE /comments/{commentId}
Attachments and files
  GET    /tasks/{taskId}/attachments
  POST   /tasks/{taskId}/attachments/upload                  (multipart)
  POST   /tasks/{taskId}/attachments                         (link an existing asset)
  GET    /attachments/{attachmentId}/download
  DELETE /attachments/{attachmentId}
  POST   /workspaces/{workspaceId}/files/upload
  GET    /files/assets/{assetId} · GET .../presigned-url · GET .../download · DELETE /files/assets/{assetId}
Activity
  GET    /tasks/{taskId}/activity
Labels and links cleanup
  PATCH  /labels/{labelId} · DELETE /labels/{labelId} · DELETE /tasks/{taskId}/labels/{labelId}
  PATCH  /dependencies/{dependencyId} · DELETE /dependencies/{dependencyId} · DELETE /relationships/{relationshipId}
  (Check these against the /task-dependencies and /task-relationships paths Part 4 uses; keep one binding per operation.)

SCREENS AND UX
- Reusable pickers (bottom sheets, searchable, paged, offline-cached list): MemberPicker (single and multi), LabelPicker (with inline create if permitted), ProjectPicker, TaskListPicker, StatusPicker, PriorityPicker. Use them in CreateTaskSheet and the new EditTaskSheet.
- EditTaskSheet: field-by-field edit with dirty tracking, optimistic update with rollback on error, a 409 or stale-version conflict banner with "reload" and "keep mine".
- Task detail tabs: Details · Comments · Files · Activity. Comment composer with mentions, reactions, delete-own (or delete any with permission), and pagination. Realtime: comment.created, comment.reaction.added, comment.typing.changed, task.updated, task.assignee.added, task.viewers.changed.
- Multi-select mode in every list view: complete, archive, trash, move project, assign, label. Show a progress result per item (partial failures listed).
- Workload screen (Part 9): "Reassign" opens the MemberPicker and calls the assignee endpoints.
- Files: document/image picker adapter (PROPOSED library), upload progress, cancel, retry, size/MIME pre-check; previews through secureDownload. Uploads are online only.

OFFLINE: comments and simple field edits may be queued in the outbox; uploads, bulk actions and moves are online only.
TESTS: tests/unit/part10/* (bindings, pickers, edit diff builder, bulk result reducer, mention parser, upload validator). Live: create → edit → assign → comment → attach → bulk complete.
```

---

### Part 11: Advanced Task Features

```text
PART 11: Recurrence, reminders, completion proof, location verification, full checklists, task templates, approval requests.
Read: docs/architecture/CUSTOM_FIELDS_AND_DUE_TIME.md, ADVANCED_TASK_ENGINE_ARCHITECTURE.md, APPROVAL_ENGINE.md, backend/src/modules/{tasks,checklists}.

NEW OPERATIONS
Recurrence:  GET/PUT/PATCH/DELETE /tasks/{taskId}/recurrence · POST /tasks/{taskId}/recurrence/next
Reminders:   GET/PUT /tasks/{taskId}/reminders · GET /tasks/{taskId}/reminders/logs
Completion proof:  GET /tasks/{taskId}/completion-readiness · POST /tasks/{taskId}/completion-proof
                   GET /tasks/{taskId}/completion-proofs · POST /tasks/{taskId}/completion-proofs/review
Location:    POST /tasks/{taskId}/location/verify · POST .../location/exception · POST .../location/exception/review
             GET /tasks/{taskId}/location/verifications
Templates:   GET/POST /workspaces/{workspaceId}/task-templates · PATCH/DELETE /task-templates/{templateId}
             POST /workspaces/{workspaceId}/task-templates/{templateId}/resolve
Checklists:  PATCH /tasks/{taskId}/checklists/reorder · PATCH/DELETE /checklists/{checklistId} · POST /checklists/{checklistId}/duplicate
             PATCH /checklists/{checklistId}/items/reorder · PATCH/DELETE /checklist-items/{itemId}
             POST /checklist-items/{itemId}/{duplicate|archive|restore|submit-proof|review}
             GET /checklist-items/{itemId}/submissions · GET /workspaces/{workspaceId}/checklists/review-queue
Approval:    POST /tasks/{taskId}/approval-requests            (request approval from the task; the inbox already exists from Part 8)

SCREENS AND UX
- Recurrence editor (daily/weekly/monthly/custom, exactly as the DTO allows), showing the next 5 occurrences computed by the SERVER (not the client), and "skip to next".
- Reminders editor with workspace limits (task-settings/effective is read in Part 19; until then show the server's validation errors).
- Complete flow: call completion-readiness first. If proof is required, open a proof sheet (photo/file/note as the backend allows); reviewers get approve/reject with a note.
- Location verify: a geolocation adapter (PROPOSED) with permission priming, accuracy display, and an "exception request" when GPS fails. Never send a location without an explicit user action.
- Checklists: drag reorder (with accessible move up/down alternatives), item proof submission and review, a review queue screen for reviewers.
- Templates: "New from template" in CreateTaskSheet (resolve → prefill → create). Template management only with permission.

OFFLINE: checklist toggle and reorder may queue; proof, location and recurrence changes are online only.
TESTS: tests/unit/part11/*; live: recurrence round trip, completion blocked until proof, checklist proof review.
```

---

### Part 12: Projects, Task Lists & Folders

```text
PART 12: Full Projects module on mobile (today only the list and analytics are bound).
Read: docs/product/FEATURE_MATRIX.md (Projects), ADR-011, backend/src/modules/{projects,folders,task-lists,organizations (approval-structure)}.
You may consult the sibling folder's unbound draft (~/Documents/Task Management System/mobile-frontend/src/features/projects) for UX ideas only. Every binding must come from the contract.

NEW OPERATIONS (74)
Portfolio:  GET /workspaces/{workspaceId}/projects/summary · GET /workspaces/{workspaceId}/project-templates · GET /projects/permission-matrix
Project:    GET/PATCH/DELETE /projects/{projectId} · PATCH /projects/{projectId}/access · GET .../overview · .../workload · .../reports · .../activity · .../export · .../impact
            POST/DELETE /projects/{projectId}/bookmark · POST .../progress/manual · GET .../progress/history · GET .../eligible-assignees
            GET/POST .../notification-preferences · POST .../archive · .../restore · .../duplicate · .../templates
Members:    GET/POST /projects/{projectId}/members · PATCH .../members/{userId}/role · PATCH .../members/{userId}/permissions
            DELETE .../members/{userId} · GET .../members/history
Departments: GET/POST /projects/{projectId}/departments · DELETE .../departments/{departmentId}
Task groups: GET/POST /projects/{projectId}/task-groups · POST .../task-groups/reorder · PATCH/DELETE .../task-groups/{groupId}
Milestones: GET/POST /projects/{projectId}/milestones · POST .../milestones/reorder · PATCH/DELETE .../milestones/{milestoneId}
            POST .../milestones/{milestoneId}/tasks · POST/DELETE .../milestones/{milestoneId}/dependencies[/{dependsOnMilestoneId}]
Files:      GET/POST /projects/{projectId}/files · GET .../files/{fileId}/download · PATCH/DELETE .../files/{fileId} · POST .../files/{fileId}/versions
Comments:   GET/POST /projects/{projectId}/comments · PATCH/DELETE .../comments/{commentId} · POST .../reactions · .../pin · POST .../comments/mark-read
Task lists: GET/POST /projects/{projectId}/task-lists · GET/PATCH/DELETE /task-lists/{taskListId} · POST .../move · POST .../reorder
Folders:    GET/POST /projects/{projectId}/folders · GET/PATCH/DELETE /folders/{folderId} · POST /folders/{folderId}/move
Approval structure: GET/PUT /projects/{projectId}/approval-structure

SCREENS AND UX
- Projects tab (or Workspace → Projects, following the navigation registry): summary metrics, list/board/timeline views, filters, sort, bookmarks first, search.
- Create/edit project (with templates), lifecycle actions (archive/restore/duplicate/delete) with the impact read shown before any destructive action.
- Project detail: Overview · Tasks (structure tree: folders → lists → tasks, using Part 10 task screens) · Milestones (timeline with dependencies) · People (members, roles, per-member permissions, departments, history) · Files (versions) · Discussion (comments, pins, reactions, mark-read) · Activity · Reports/Workload (reuse the Part 9 chart kit).
- Manual progress update with history; notification preferences per project; export (online, through secureDownload).
- Realtime: project.created, project.status.changed, project.completed, project.member.added, project.role.changed, project.access.changed, project.comment.created, project.comment.mention, milestone.completed.
- Deep links: atmp://projects/{id}[/milestones|/files|/discussion].

OFFLINE: cached read of the portfolio and detail; comment and milestone status writes may queue; structure moves are online only.
TESTS: tests/unit/part12/*; live: create project → add member → milestone → task list → task → comment → archive/restore.
```

---

### Part 13: Notifications, Push & Announcements

```text
PART 13: In-app notification center, preferences, quiet hours, consents, device/push registration, announcements.
Read: docs/architecture/NOTIFICATION_MANAGEMENT_SYSTEM.md, REALTIME_SYNC.md, backend/src/modules/notifications, the sibling draft's PART_07_IMPLEMENTATION_REPORT.md (ideas only).

NEW OPERATIONS (27)
  GET /notifications · GET /notifications/unread-count · GET /notifications/unread-by-workspace
  POST /notifications/{id}/read · /unread · /archive · /restore · POST/DELETE /notifications/{id}/snooze · POST /notifications/read-all
  GET/PATCH /notifications/preferences · GET/PATCH /notifications/quiet-hours · GET/PUT /notifications/consents
  GET /notifications/push-status · POST/GET /notifications/devices · DELETE /notifications/devices/{id}
  POST/GET /push/subscriptions · DELETE /push/subscriptions/{id}
  GET /me/announcements · GET/POST /me/announcements/preferences · POST /me/announcements/{id}/dismiss

SCREENS AND UX
- Inbox (All / Unread / Mentions / Archived, filtered by type and workspace), swipe actions (read, archive, snooze), read-all, paged, and badge counts per workspace in the workspace switcher.
- Tapping a notification goes through the existing DeepLinkResolver to the entity (task, project, approval, idea, leave, report). The payload is a hint: re-fetch the entity.
- Preferences matrix (event × channel) exactly as the API returns it; quiet hours with an IANA timezone; consents (WhatsApp/email/push) with clear wording.
- Push: PushService adapter over @react-native-firebase/messaging (PROPOSED, still unapproved). Without approval it fails closed: in-app + socket only, and Settings shows "Push not available in this build". Permission priming screen before the OS prompt; register the device on sign-in / workspace switch; unregister BEFORE purge on sign-out; handle token rotation.
- Foreground banner for notification.created; tab badge from notification.unread_count.changed; notification.read sync across devices.
- Announcements: home banner/card, dismiss, and preferences.

OFFLINE: cached inbox; read/archive may queue (idempotent).
TESTS: tests/unit/part13/*; live: create a task assigned to user B → B sees the notification → read → unread count updates.
```

---

### Part 14: Search, Saved Views, My Work, Dashboards & Activity

```text
PART 14: Global search, saved views, task table preferences, My Work, workspace list preferences, customisable dashboards, activity feed.
Read: backend/src/modules/{productivity-views,user-context,dashboards,activity,analytics}, docs/architecture/FRONTEND_ARCHITECTURE.md.

NEW OPERATIONS (41)
Search/Views:  GET /search · POST/GET /workspaces/{workspaceId}/views · GET/PATCH/DELETE /views/{viewId} · POST /views/{viewId}/duplicate
               PATCH /workspaces/{workspaceId}/views/reorder · GET /workspaces/{workspaceId}/views/preset/{presetKey} · GET /views/{viewId}/tasks
               GET/PUT /workspaces/{workspaceId}/task-table-preferences
Context:       GET /me/my-work · GET /me/organizations · GET /me/workspaces · PUT /me/workspaces/{workspaceId}/preference
               PUT /me/workspaces/reorder · GET /me/dashboards/resolve
Dashboards:    GET .../dashboards/{overview|catalog|widgets/catalog|layout|action-center|telemetry|resolve}
               PUT .../dashboards/layout · POST .../dashboards/layout/reset
               POST .../dashboards/action-center/{actionKey}/snooze · .../dismiss · POST .../action-center/restore
               GET/PATCH/DELETE /dashboards/{dashboardId} · POST /dashboards/{dashboardId}/widgets · PATCH/DELETE /dashboard-widgets/{widgetId}
Activity:      GET /workspaces/{workspaceId}/activity · .../activity/counts · .../activity/{activityId} · .../activity/export
Insights:      GET /workspaces/{workspaceId}/analytics/insights

SCREENS AND UX
- Global search (header action and a deep link): debounced, scoped to the workspace, grouped results (tasks, projects, ideas, people…), recent searches stored locally per account and workspace (no secrets).
- Saved views: list in the Tasks tab, create/edit filters (the server-supported filter model only), duplicate, reorder, presets.
- My Work: cross-workspace overview (respect that switching workspace is explicit; rows show their workspace).
- Workspace switcher: pin/favourite and reorder (preference + reorder endpoints), with unread badges (from Part 13).
- Dashboard: extend the Part 9 home with an action center (snooze/dismiss/restore), widget catalog, add/remove/reorder widgets, and layout reset. Render unknown widget types with a safe fallback card.
- Activity feed screen with filters and counts; export is online only.

OFFLINE: cached reads for views, My Work, dashboard and activity; view edits are online only.
TESTS: tests/unit/part14/*.
```

---

### Part 15: Profile, Registration, Native Onboarding & Account Security

```text
PART 15: Close MOB2-001 (native onboarding + registration) and finish Account Security.
Read: docs/security/{MULTI_LOGIN_AUTHENTICATION,AUTHENTICATION,OTP_INTEGRATION}.md, docs/architecture/ONBOARDING.md, docs/design/AUTHENTICATION_UX.md, ADR-009, backend/src/modules/{auth,users,onboarding,people (account-activation)}.

NEW OPERATIONS
Registration:   POST /auth/register · /auth/register/verify · /auth/register/complete
                POST /auth/register/email-start · /auth/register/email-verify · /auth/register/phone-send · /auth/register/phone-verify
Password reset: POST /auth/password/forgot · /auth/password/forgot/verify · /auth/password/reset
Session:        POST /auth/logout-all · GET /auth/me · GET /auth/challenges/{challengeId}
Activation:     POST /account-activation/preview · /start · /verify   (an admin-created account activates on the phone)
Profile:        GET/PATCH /users/me · POST /users/me/avatar/upload
Onboarding:     POST /users/me/onboarding · POST /me/onboarding/{welcome|workspace|join|business|profile|team|first-action|skip}
                GET /me/onboarding/checklist · POST /me/onboarding/checklist/dismiss
Security:       GET /account/security-events · POST /account/identifiers/resolve · DELETE /account/identifiers/{type}
                PATCH /account/login-methods/{method} · DELETE /account/google
                POST /account/mfa/totp · /account/mfa/totp/confirm · /account/mfa/totp/disable · POST /account/mfa/recovery-codes
SKIP (legacy aliases or web-only redirects): /auth/send-otp, /auth/verify-otp, /auth/resend-otp, /auth/google/start, /auth/google/callback, /auth/google/link/start.

SCREENS AND UX
- Registration paths the backend enables (/auth/providers already read): phone (WhatsApp OTP) and email, with terms/privacy consent, country picker, and resend cool-downs taken from the server.
- Forgot/reset password with OTP challenge status polling (challenges/{id}).
- Native onboarding wizard replacing the "continue on web" gate: each step drives the server state machine (never skip steps on the client). Includes the post-onboarding checklist card on home.
- Profile screen: name, avatar upload (image picker adapter, PROPOSED), timezone, locale.
- Security: TOTP setup (QR plus a copyable secret, verify code), recovery codes shown once with a copy/share warning, disable MFA with step-up, login methods toggles, Google unlink, identifier removal (blocked if it is the last one), security events list, "sign out all devices".
- Activation deep link: atmp://activate?token=… → preview → OTP → set password.

SECURITY: recovery codes and TOTP secrets are never persisted and never logged; screenshots are blocked on those screens (FLAG_SECURE / iOS overlay).
TESTS: tests/unit/part15/* (wizard state machine, MFA flow); live: register with a fictitious number → onboarding → profile edit → TOTP enable/disable.
```

---

### Part 16: People, Members, Invitations, Teams & Departments (admin)

```text
PART 16: Workspace people administration for managers/admins on mobile.
Read: docs/product/{PEOPLE_MANAGEMENT,INVITATION_FLOW,DEPARTMENTS,USER_ROLES}.md, backend/src/modules/{workspaces (members),people,invitations,teams,departments}.

NEW OPERATIONS (49)
Members:  GET /workspaces/{workspaceId}/members · PATCH/DELETE .../members/{memberId} · PATCH .../members/{memberId}/role · POST .../members/bulk
          POST .../members/{memberId}/{suspend|reactivate|deactivate|convert-guest} · GET .../members/{memberId}/impact
          PUT .../members/{memberId}/module-access
People:   GET .../people/presets · POST .../people/check-identity · POST .../people/accounts · POST .../people/accounts/bulk
          POST .../people/accounts/{memberId}/{activate|resend} · PATCH .../people/accounts/{memberId}/contact
          PUT .../people/{memberId}/departments · PUT .../people/{memberId}/projects · PATCH .../people/{memberId}/access
          POST .../people/{memberId}/password-reset-request
Invites:  POST /workspaces/{workspaceId}/invitations/bulk · POST .../invitations/import-csv · PATCH /invitations/{invitationId}
          POST /invitations/{invitationId}/{retry|extend} · GET /invitations/token/{token}
          POST/GET /organizations/{organizationId}/invitations
          (SKIP PATCH /invitations/{id}/delivery-status: it is a provider callback.)
Teams:    POST /teams/{teamId}/{archive|restore} · POST /teams/{teamId}/members · DELETE/PATCH /teams/{teamId}/members/{memberId}[/role]
Depts:    GET /workspaces/{workspaceId}/departments/summary-stats · POST /departments/{departmentId}/{archive|restore|manager}
          DELETE /departments/{departmentId}/members/{userId} · PATCH .../members/{userId}/role
          GET /departments/{departmentId}/{tasks|reports|activity} · GET/PUT /departments/{departmentId}/structure
Hierarchy: GET /workspaces/{workspaceId}/org-chart · GET/PUT /workspaces/{workspaceId}/members/{userId}/reporting

SCREENS AND UX
- Extend the Part 3 directory: member detail with role, status, departments, projects, module access, manager/reporting line, and an impact preview before suspend/deactivate/remove.
- "Add person" flow: identity check → create account or invite → share an activation/invite link (system share sheet). Bulk add from a list (CSV import is online only and uses a document picker, PROPOSED).
- Invitation management: pending list, resend/retry/extend/revoke/edit role, and an invite link preview screen for tokens opened by deep link.
- Teams and departments: manage members/roles/manager, archive/restore, department dashboard (tasks/reports/activity).
- Org chart: collapsible tree, accessible list fallback, pinch-zoom optional.
All admin actions are gated by capabilities and confirm destructive steps with the impact data from the server.
TESTS: tests/unit/part16/*; live: add person → activate → assign department → suspend → reactivate.
```

---

### Part 17: Workspace, Organization, Roles & Audit Administration

```text
PART 17: Workspace lifecycle and settings, organizations, roles/permissions, team access, auth policy, audit log.
Read: docs/architecture/ORGANIZATION_WORKSPACE_ARCHITECTURE.md, docs/security/{RBAC_ARCHITECTURE,AUTHORIZATION,TENANT_ISOLATION}.md, ADR-010, backend/src/modules/{workspaces,organizations,rbac,saas (team-access),audit}.

NEW OPERATIONS (52)
Workspaces: POST/GET /workspaces · GET/PATCH/DELETE /workspaces/{workspaceId} · GET .../overview
            POST .../{archive|restore|duplicate|transfer-ownership|leave} · POST .../branding/logo/upload
            GET/PATCH .../settings · POST .../settings/module-impact · GET/PATCH .../subscription
            GET/PUT .../auth-policy · GET .../auth-policy/status · GET .../permission-matrix
Orgs:       POST/GET /organizations · GET/PATCH /organizations/{organizationId} · POST .../{archive|restore|transfer-ownership|leave}
            GET .../members · PATCH .../members/{memberId}/role · POST .../members/{memberId}/{suspend|reactivate} · DELETE .../members/{memberId}
            GET/POST /organizations/{organizationId}/workspaces
RBAC:       GET /permissions · GET/POST /organizations/{organizationId}/roles · PATCH/DELETE .../roles/{roleId}
            PATCH/DELETE /workspaces/{workspaceId}/roles/{roleId} · POST .../roles/{roleId}/{duplicate|reset|assign-members}
            GET /workspaces/{workspaceId}/members/{memberId}/effective-permissions · PUT .../members/{memberId}/permission-overrides
Team access: GET/PUT /workspaces/{workspaceId}/team-access · GET .../team-access/members/{memberId}
Audit:      GET /workspaces/{workspaceId}/audit-logs

SCREENS AND UX
- Create workspace (personal/team/business as allowed), workspace settings (general, branding logo, modules with the module-impact preview before turning a module off), archive/restore/duplicate/transfer/leave with typed confirmation.
- Organization screens: details, members, workspaces, roles. Organization capability is still settled by the read itself (MOB3-004).
- Roles editor: permission groups from GET /permissions, read-only for system roles, duplicate/reset/assign; per-member effective permissions with overrides (explain where each grant comes from).
- Auth policy (MFA required, allowed login methods) with a status read; warn when the change would lock out the current user.
- Audit log: filterable, paged, read-only.
After any role/permission change, revalidate workspace context (permissions.revoked realtime event + workspaceContext.revalidate()).
TESTS: tests/unit/part17/*; live: create workspace → change settings → create role → override → audit entry is visible.
```

---

### Part 18: Clients & Client Portal

```text
PART 18: Client management (internal users) and the client-portal experience (external client role).
Read: backend/src/modules/clients, docs/product/USER_ROLES.md (client/guest), FEATURE_MATRIX.md.

NEW OPERATIONS (29)
Internal: GET/POST /workspaces/{workspaceId}/clients · GET/PATCH .../clients/{clientId} · POST .../clients/{clientId}/archive
          POST .../clients/{clientId}/contacts · DELETE .../contacts/{contactId}
          GET /projects/{projectId}/clients · POST .../clients/attach · POST .../clients/invite · PATCH/DELETE .../clients/{projectClientId}
          POST /projects/{projectId}/client-invitations/{invitationId}/{resend|revoke}
          POST /projects/{projectId}/client-approvals · POST .../client-approvals/{approvalId}/resubmit
Portal:   GET /client-invitations/token/{token} · POST .../accept
          GET /client-portal/projects · GET /client-portal/projects/{projectId}
          POST .../task-requests · POST .../comments · POST .../files · GET .../files/{fileId}/download
          POST .../approvals/{approvalId}/decide · PATCH .../preferences
          GET /client-portal/notifications · GET/PATCH /client-portal/profile

SCREENS AND UX
- Internal: Clients list/detail, contacts, a project → Clients tab (attach, invite, permissions, resend/revoke), send deliverables for client approval and resubmit.
- Client role: when /me/context says the user is a client, show a reduced navigator (Portal Projects · Requests · Approvals · Notifications · Profile) with no internal tabs. Project view, task request form, comments, file upload/download, approve/reject with comment.
- Deep link: atmp://client-invite?token=… → preview → sign-in/registration → accept.
TESTS: tests/unit/part18/* (client navigator gating); live: invite client → accept → request → approval decide.
```

---

### Part 19: Workspace Configuration

```text
PART 19: Task settings, statuses, custom fields, capacity, time-entry approvals, ideas admin. Mostly admin, plus personal preferences.
Read: docs/architecture/CUSTOM_FIELDS_AND_DUE_TIME.md, backend/src/modules/{task-settings,task-statuses,custom-fields,workload,time-tracking,ideas}.

NEW OPERATIONS (59)
Task settings: GET .../task-settings · GET .../task-settings/effective · PATCH .../task-settings/{reminders|approval|checklists|filters-defaults|personal-preferences|workload|time-tracking}
               GET .../task-settings/reminders/estimate · (SKIP POST .../reminders/dispatch-due: an ops trigger)
               GET/POST .../task-settings/approval-rules · PATCH .../approval-rules/reorder · POST .../approval-rules/{ruleId}/simulate
               PATCH/DELETE /task-settings/approval-rules/{ruleId}
               GET .../task-settings/due-time · PUT .../due-time/workspace · PUT .../due-time/personal · GET .../predefined-filters
               GET/POST .../task-settings/time-tracking-rules · PATCH/DELETE /task-settings/time-tracking-rules/{ruleId}
               GET/PUT/DELETE .../task-settings/overrides · GET .../task-settings/audit-logs
Statuses:      POST /workspaces/{workspaceId}/task-statuses · PATCH/DELETE /task-statuses/{statusId}
Custom fields: POST/GET /workspaces/{workspaceId}/custom-fields · GET .../custom-fields/context · PUT .../custom-fields/order
               POST /custom-fields/{fieldId}/{duplicate|archive|restore} · PATCH/DELETE /custom-fields/{fieldId}
Capacity:      GET/PATCH /workspaces/{workspaceId}/capacity · GET/PUT .../workload/capacity · POST .../workload/evaluate-assignment
Time:          GET /time-tracking/active/all · GET /workspaces/{workspaceId}/time-entries · POST /time-entries/{entryId}/decision
Ideas admin:   GET/PUT .../ideas/preferences · POST .../ideas/bulk · POST .../ideas/stages · PUT .../ideas/stages/order
               PATCH/DELETE .../ideas/stages/{stageId} · GET .../ideas/{ideaId}/voters · GET .../ideas/{ideaId}/attachments/{assetId}/download
               PUT .../ideas/{ideaId}/review/reviewer

SCREENS AND UX
- Settings → Tasks: grouped sections; every section shows its effective value and where it comes from (workspace vs personal override).
- Personal preferences (due time, filters, task defaults) for every user; workspace sections only with permission.
- Status manager (category-safe: deleting a status asks for a replacement if the API requires one).
- Custom field builder for all 14 types (reuse the Part 4 type matrix), options editor, reorder, archive/restore.
- Capacity: member capacity editor; use evaluate-assignment in the Part 10 MemberPicker to warn about overload before assigning.
- Time approvals: manager queue of time entries with approve/reject, plus a "who is tracking now" list.
- Ideas admin: stages board config, bulk actions, voters list, reviewer assignment.
TESTS: tests/unit/part19/*.
```

---

### Part 20: Approval Workflow & Rule Administration, Workspace Notification Rules

```text
PART 20: Admin configuration for the Approval Engine and workspace notifications. The approval inbox and actions already exist (Part 8).
Read: docs/architecture/APPROVAL_ENGINE.md, NOTIFICATION_MANAGEMENT_SYSTEM.md, backend/src/modules/{approvals,notifications (workspace)}.

NEW OPERATIONS (60)
Workflows: POST/GET /workspaces/{workspaceId}/approval-workflows · GET/PATCH /approval-workflows/{workflowId}
           POST /approval-workflows/{workflowId}/{duplicate|activate|deactivate|archive} · POST .../approval-workflows/simulate
           GET/PATCH /workspaces/{workspaceId}/approval-settings
Rules:     GET/POST /workspaces/{workspaceId}/approval-rules · PATCH .../approval-rules/order · GET .../approval-rules/{options|templates|executions}
           POST .../approval-rules/{validate|simulate} · GET/PATCH /approval-rules/{ruleId} · GET /approval-rules/{ruleId}/versions/{version}
           POST /approval-rules/{ruleId}/{duplicate|publish|enable|disable|archive|restore} · POST .../versions/{version}/restore
Audit/reports: GET /workspaces/{workspaceId}/approval-audit · GET .../approval-reports/{key} · GET .../approval-reports/{key}/csv
Workspace notifications: GET/PUT .../notifications/settings · PUT .../notifications/events
           POST .../notifications/events/{reset-defaults|enable-all-eligible|disable-all-optional}
           GET .../notifications/{preview-effective|recipients-catalog|usage|audit-logs|deliveries}
           GET/POST .../notifications/rules · PUT .../rules/reorder · POST .../rules/test · PUT/DELETE .../rules/{ruleId}
           POST .../rules/{ruleId}/duplicate · PATCH .../rules/{ruleId}/status
           GET/POST .../notifications/escalations · PUT/DELETE .../escalations/{id}
           GET/POST .../notifications/templates · POST .../templates/preview · DELETE .../templates/{templateId}
           POST .../notifications/deliveries/{deliveryId}/retry

SCREENS AND UX
- Mobile-appropriate admin: lists, detail, enable/disable/publish, simulate ("who would approve this task?"), version history with restore. A full multi-stage rule builder: build it as a step-by-step form from the options endpoint; if the condition model is too deep for mobile, offer read and edit of simple rules and link out to the web for complex ones, and write that decision down in DECISIONS.
- Approval audit and reports (CSV shared as text, as in Part 9).
- Workspace notification settings: event toggles, rules with a test, escalations, templates with preview, delivery log with retry, usage.
TESTS: tests/unit/part20/*; live: create rule → simulate → publish → task triggers approval.
```

---

### Part 21: Reports Engine, Report Builder & HR Records

```text
PART 21: Saved/scheduled reports, standard reports, report builder, templates, insights drill-down, AI report building, employee records, attendance admin.
Part 9 already did: report center list, generate, download, AI summary. Do not redo those.
Read: docs/architecture/REPORT_CENTER.md, docs/product/AI_IDEAS_REPORTS.md, backend/src/modules/{reports,hr}.

NEW OPERATIONS (68)
Engine:    GET .../reports/{overview|metadata|tasks|employees|departments|projects|time-logs|approvals|standard|definitions}
           POST .../reports/{run-adhoc|export-adhoc} · GET .../reports/shared/{shareToken}
           POST/GET .../reports · GET/PATCH/DELETE .../reports/{reportId} · POST .../reports/{reportId}/{duplicate|share|schedules|run|export}
           GET .../reports/{reportId}/exports/{downloadToken}/download
           GET .../reports/schedules · GET .../schedules/{scheduleId}/deliveries · POST .../schedules/{scheduleId}/run · PATCH/DELETE .../schedules/{scheduleId}
Center:    GET .../report-builder/{filter-options|preferences|audit} · POST .../report-builder/preview · PUT .../report-builder/preferences
           POST .../report-insights/query/{view} · POST .../report-insights/query/drill
           GET .../generated-reports/summary · POST .../generated-reports/{id}/{duplicate|regenerate|cancel|archive|restore|share|favourite}
           DELETE .../generated-reports/{id}/share/{grantId} · DELETE .../generated-reports/{id}/favourite
           GET/POST .../report-templates · GET/PATCH/DELETE .../report-templates/{id} · POST .../report-templates/{id}/{duplicate|favourite|generate}
           DELETE .../report-templates/{id}/favourite
AI:        POST .../ai/reports/{transcribe|transcribe/upload|build|analyze}   (reuse the Part 8 audio + AI components)
HR:        GET/POST /workspaces/{workspaceId}/employees · PATCH .../employees/{employeeId}
           GET/POST .../employees/{employeeId}/documents · GET .../documents/{documentId}/download · DELETE .../documents/{documentId}
           POST .../attendance/manual · POST .../attendance/{recordId}/approve

SCREENS AND UX
- Standard reports gallery (tasks, people, departments, projects, time, approvals) with filters, rendered with the Part 9 chart kit; drill-down into rows.
- Saved reports: create from builder (step form: source → filters → group → output), run, export (CSV now; PDF/XLSX need react-native-blob-util, MOB9-002), share, schedule (cron presets the server accepts), delivery history.
- Generated-report lifecycle actions, favourites, templates.
- "Ask AI for a report" by voice/text → build → preview → save.
- HR: employee directory with profile fields, documents (upload via picker, download via secureDownload), manual attendance entry and attendance approvals for managers. Leave/attendance stay where Part 9 put them.
TESTS: tests/unit/part21/*; live: run a standard report → save → schedule → run now → delivery listed.
```

---

### Part 22: Billing, Subscription & AI Usage (workspace owner)

```text
PART 22: Workspace billing, modular subscription, manual payments, AI credits/usage/limits.
Read: docs/product/{MODULAR_BILLING,AI_CONTROL_CENTER,SAAS_PLATFORM}.md, backend/src/modules/{saas (billing),ai}.

OWNER DECISION FIRST (STOP and ask before building checkout):
Apple App Store (3.1.1) and Google Play billing rules restrict in-app purchase of digital subscriptions outside store billing.
Options: (a) read-only billing on mobile + "Manage on web" (safest), (b) a B2B/"reader"-style exception if it applies, (c) store IAP (needs backend work).
Until a decision is recorded in DECISIONS.md, build option (a): all reads, invoices/receipts and AI usage; no checkout/quote/payment-submission UI.

NEW OPERATIONS (63)
Billing reads: GET /workspaces/{workspaceId}/billing · .../billing/wallet · .../billing/payments/{paymentId} · .../billing/invoices/{invoiceId}/pdf
               GET .../billing/modular · .../billing/modular/seats · .../modular/receipts/{id}/pdf · .../modular/methods/{id}/qr
               GET .../modular/submissions/{id}/proof · GET /public/plans
Billing writes (only after the owner decision): POST .../billing/{quote|checkout|seats/quote|seats/checkout|seats/reduce|wallet/checkout|change|trial|cancel|resume}
               PATCH .../billing/details · POST .../billing/modular/{quote|checkout|renewal/quote|renewal|trial|schedule|seats}
               POST .../modular/orders/{paymentId}/cancel · POST .../modular/orders/{paymentId}/submissions
AI usage:      GET .../ai/billing/{usage|activity|credits|invoices|requests|export} · POST .../ai/billing/requests · POST .../ai/billing/requests/{id}/cancel
AI control:    GET .../ai/control · .../ai/control/my-limits · .../ai/control/explain/{userId} · .../ai/control/{usage|usage/breakdown|requests|credits|addons}
               PUT .../ai/control/rules · DELETE .../ai/control/rules/{id} · POST/PUT/DELETE .../ai/control/limits[/{id}]
               POST .../ai/control/addons/request · POST .../addons/orders/{id}/cancel · POST .../ai/control/alerts/{id}/acknowledge
AI engine:     GET .../ai/models · GET .../ai/requests
               (PUT .../ai/settings, PUT/DELETE .../ai/key, POST .../ai/key/test answer 403 AI_MANAGED_BY_PLATFORM since AIB-004: show read-only; do not build editors.)
               POST .../ai/extract, .../ai/transcribe[/upload]: generic; bind only if a screen needs them.

SCREENS AND UX
- Billing overview: plan/modules, seats used/total, renewal date, wallet, invoices and receipts (PDF via secureDownload, or blocked by MOB9-002), payment status.
- "My AI limits" for every user (my-limits); the AI usage dashboard (credits, spend in INR as the server returns it, per-feature breakdown) for admins; credit/add-on requests if permitted.
- Never compute prices on the client: show the server's quote values exactly, including tax lines.
TESTS: tests/unit/part22/*.
```

---

### Part 23: Integrations, Support & Affiliates

```text
PART 23: Integrations Hub (personal + workspace), support tickets, affiliate program.
Read: docs/product/INTEGRATIONS_HUB.md, backend/src/modules/{integrations-hub,saas (support, affiliates)}.

NEW OPERATIONS (53)
Personal:  GET /me/integrations/google-calendar · POST .../google-calendar/connect · PATCH .../google-calendar/{id}/settings
           POST .../google-calendar/{id}/resync · GET .../google-calendar/{id}/history
           POST /me/integrations/connections/{id}/test · PATCH .../connections/{id}/enabled · DELETE /me/integrations/connections/{id}
Workspace: GET .../integrations/{catalog|connections|activity|usage|messages|mcp-executions|mcp-ai-tools|mcp-server/tokens}
           GET/DELETE .../integrations/connections/{id} · GET .../connections/{id}/jobs · POST .../connections/{id}/test · PATCH .../connections/{id}/enabled
           POST .../integrations/smtp · PUT .../smtp/{id} · POST .../smtp/{id}/test-email
           POST .../integrations/whatsapp · PUT .../whatsapp/{id} · GET .../whatsapp/{id}/{webhook|templates|mapping}
           POST .../whatsapp/{id}/templates/sync · PUT .../whatsapp/{id}/mapping
           POST .../messages/{messageId}/retry
           POST .../integrations/mcp · PUT .../mcp/{id} · POST .../mcp/{id}/{oauth/start|discover|execute|ai-invoke}
           GET .../mcp/{id}/capabilities · PATCH .../mcp/{id}/capabilities/{capId} · POST .../mcp-executions/{execId}/decision
           POST/DELETE .../integrations/mcp-server/tokens[/{tokenId}]
Support:   GET/POST /support/tickets · GET /support/tickets/{id} · POST /support/tickets/{id}/messages
           GET /workspaces/{workspaceId}/support/access · POST .../support/access/{grantId}
Affiliate: GET /affiliate · POST /affiliate/register · POST /affiliate/attribute · POST /affiliate/payouts

SCREENS AND UX
- Personal Google Calendar: connect through the system browser (OAuth via the backend's start URL; the redirect comes back to a Universal Link), sync settings, resync, history, disconnect.
- Workspace integrations (admin): catalog, connection health/test/enable, activity, message log with retry, MCP execution approvals (approve/deny pending tool calls; useful on mobile).
- Credential forms (SMTP/WhatsApp/MCP): allowed, but secrets are write-only (never shown back), masked input, no clipboard logging. If a form is too heavy, read-only plus "configure on web" is acceptable; record it in DECISIONS.
- MCP server tokens: create → show ONCE → copy → never stored on the device.
- Support: ticket list/create/thread with attachments; grant/revoke support access to the workspace.
- Affiliate: register, referral link share, stats, payout request.
TESTS: tests/unit/part23/*.
```

---

### Part 24: Release Hardening & Native Readiness

```text
PART 24: Make the app shippable. No new feature screens.
Read: .ai/KNOWN_ISSUES.md (all MOB* BLOCKED items), mobile-frontend/tests/device/README.md, docs/development/{DEPLOYMENT_STRATEGY,ENVIRONMENTS}.md, SECURITY.md.

WORK
1. Generate the ios/ and android/ RN 0.76 native projects (MOB3-001); link the audio recorder (MOB8-003) and SQLite/WatermelonDB storage (replacing the AsyncStorage fallback).
2. Turn PROPOSED adapters into real libraries ONLY where approval is recorded: Firebase messaging (Part 13), blob-util (MOB9-002), document/image picker, geolocation, date-time picker (MOB9-006). Others stay fail-closed.
3. Version gate: GET /system/info (and /health/ready for diagnostics) → "update required" screen when the server says the client is too old (only if the server exposes it; otherwise PROPOSE the field).
4. TLS pinning material, Google OAuth client IDs, Universal Links / App Links association files, push entitlements (MOB2-002 iOS vault USER_PRESENCE review).
5. Device QA checklist on real devices: themes, safe areas, large text, VoiceOver/TalkBack, reduced motion, 1k-row lists at 60 fps, offline → online replay, sign-out purge, workspace switching under load.
6. Performance: bundle size budget, Hermes profiling, list virtualisation audit, image caching.
7. Crash/analytics: only if a vendor is approved (PROPOSED); never send PII.
8. Store readiness: app icons, splash, privacy manifest (iOS), data safety form (Android), permission usage strings, release signing docs (no secrets in the repo).
9. Fix the owner-facing contract issues the mobile side found: MOB3-002/003/005/007, MOB8-001/002 (backend patches only with the owner's go-ahead).
VERIFY: native debug and release builds on both platforms, the device checklist, and live QA against staging when an origin and QA accounts are supplied.
```

---

## 6. Excluded from mobile (and why)

| Excluded | Ops | Reason |
| --- | --- | --- |
| Platform Administration | 131 | Super-admin console (tenants, plans, revenue, verifications); web `/super-admin` only |
| Platform AI Control Center + Platform AI Engine | 78 | Provider keys, model catalog, pricing; platform owner only |
| Platform Notification Management | 36 | Platform-wide channels and templates |
| Platform Integrations Hub | 7 | Platform-level provider policies |
| Notification webhooks (`/webhooks/notifications/*`) | 3 | Provider → server callbacks |
| `PATCH /invitations/{id}/delivery-status` | 1 | Delivery provider callback |
| `POST /mcp` | 1 | Machine-to-machine MCP server endpoint |
| `POST .../task-settings/reminders/dispatch-due` | 1 | Operations trigger |
| Health `/health`, `/health/live` | 2 | Infrastructure probes (`/health/ready` + `/system/info` used in Part 24 diagnostics only) |
| Auth aliases `/auth/send-otp`, `/auth/verify-otp`, `/auth/resend-otp` | 3 | Legacy aliases of `/auth/otp/*`, already bound (MOB3-002) |
| `/auth/google/start`, `/auth/google/callback`, `/auth/google/link/start` | 3 | Web redirect flow; mobile uses `/auth/google/native` + link challenge |

If the owner later wants a **mobile super-admin companion** (e.g., approve manual payment verifications on the go), add it as Part 25 with read-mostly scope.

---

## 7. Suggested schedule and parallelism

Parts share `src/config/api.ts`, `src/access/capabilities.ts`, `src/navigation/registry.ts` and `.ai/*`, so **run them one at a time**. If you must parallelise, these pairs touch different feature folders and can run in separate git worktrees, with a merge of the shared files afterwards: 18 ∥ 19, 21 ∥ 23. Never run two parts that both depend on Part 10's pickers before Part 10 is merged.

| Order | Part | Size (new ops) | Hard blockers |
| --- | --- | --- | --- |
| 1 | 10 Task edit & collaboration | ~38 | File picker (PROPOSED) for uploads only |
| 2 | 11 Advanced task features | ~36 | Geolocation (PROPOSED) for location only |
| 3 | 12 Projects | ~74 | none |
| 4 | 13 Notifications & push | 27 | Firebase approval for real push |
| 5 | 14 Search, views, dashboards | 41 | none |
| 6 | 15 Profile, registration, onboarding, security | ~39 | Image picker for avatar |
| 7 | 16 People admin | ~49 | Document picker for CSV |
| 8 | 17 Workspace/org/roles admin | 52 | none |
| 9 | 18 Clients & portal | 29 | none |
| 10 | 19 Workspace configuration | ~59 | none |
| 11 | 20 Approval & notification admin | 60 | none |
| 12 | 21 Reports & HR | 68 | blob-util for PDF/XLSX |
| 13 | 22 Billing & AI usage | 63 | **Owner decision on store billing policy** |
| 14 | 23 Integrations, support, affiliates | 53 | OAuth redirect Universal Link |
| 15 | 24 Release hardening | — | Xcode/Android SDK, staging origin, QA accounts |
