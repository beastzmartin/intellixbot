# ATMP Mobile — Parts 1–4 and 8–12

Bare React Native 0.76 app (iOS + Android). Part 1 is the foundation (transport,
vault, biometric lock, refresh, branding, Graphite). Part 2 is sign-in, MFA, the
phone gate, step-up and the onboarding gate. Part 3 adds the app shell:
workspace context, switching, dual-scoped RBAC, directories, invitations and
Account Security. Part 4 is the Core Task Engine: seven productivity views,
full create/detail/edit path, subtasks, checklists, labels, relations, directed
dependencies, 14 custom field types, timezone-safe deadline input, and time
tracking with AppState reconciliation. Part 8 adds the Enterprise Approval Engine,
Workflow Automation Management, Ideas Management & Idea-to-Task Conversion, and
Advanced AI Assistant & Voice Task Creation, alongside persistent offline storage/outbox
sync, authenticated `/realtime` Socket.IO WebSocket client, native audio adapter,
and scope-checked deep linking (`atmp://`, `https://app.atmp.io`).
All of it is bound to `../contracts/api/openapi.json`.

> Parts 1–2 were first written in a separate folder without access to the
> contract. They were moved here on 2026-12-03 and every binding was corrected
> against the contract and the backend source (see *Part 2 corrections*).

## Commands

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Strict TypeScript (`exactOptionalPropertyTypes`, no `any`) |
| `npm run lint` | ESLint (`src/api/generated/openapi.ts` is excluded) |
| `npm test` | Unit tests + (skipped unless configured) live integration tests |
| `npm run test:integration` | Live contract checks (see `tests/integration/README.md`) |
| `npm run generate:api` | Regenerate `src/api/generated/openapi.ts` from the contract |
| `npm run check:api-drift` | Fail if the generated types no longer match the contract |
| `npm run sync:permissions` / `check:permissions-drift` | Mirror / verify the backend `PermissionKey` registry |
| `npx react-native bundle --platform ios\|android --dev false --entry-file index.js --bundle-output <file>` | Production JS bundle |

Verification on 2026-12-03 (macOS, Part 8 update): Part 8 + touched files TS 0 errors and ESLint 0 errors (Part 4 pre-existing untouched task screen TS errors remain outside `TasksHomeScreen.tsx`); unit/integration/contract suites **286/286** passed (22/23 suites pass, 1 skipped live contract suite / 4 skipped tests; Part 8 adds 99 tests across 6 suites in `tests/unit/part8/`); API drift OK; permission drift OK (230 keys); iOS and Android release bundles built (`2,680,683` B / `2,689,176` B).
**Native builds not run**: `ios/` and `android/` native projects were never generated (Part 1) and this
machine has no Xcode, CocoaPods, JDK or Android SDK. See *Blocked*.

## Part 8 Modules & Contract Matrix

See [docs/PART8_CONTRACT_MATRIX.md](./docs/PART8_CONTRACT_MATRIX.md) for the complete endpoint-to-feature matrix, RBAC mapping, offline rules, and documented backend gaps.

- **Module A — Enterprise Approval Engine (`src/features/approvals/`)**: Approval Inbox (`AWAITING_MY_APPROVAL`, `SUBMITTED_BY_ME`, `CHANGES_REQUESTED`, `APPROVED`, `REJECTED`, `HISTORY`), Detail + native `ApprovalStageTimeline` (sequential/parallel/conditional/blocked/external), `ApprovalDecisionSheet` (`APPROVE`, `REJECT`, `REQUEST_CHANGES`), `ApprovalHandoverSheet` (delegate/escalate), `TaskApprovalSection` embedded on `TaskDetailScreen`, HTTP 409 conflict reconciliation, and policy-gated FIFO offline decision outbox.
- **Module B — Workflow Automation Management (`src/features/automations/`)**: `AutomationsListScreen` (Active/Paused/All), `AutomationDetailScreen` with visual `WorkflowNodeGraph` (`WHEN`/`IF`/`THEN`/`AND` + safe fallback for future node types), online-only Activate/Pause/Archive with confirmation, `AutomationSimulateScreen` (`POST /automations/simulate`), and `AutomationExecutionsScreen` with expandable step logs.
- **Module C — Ideas & Idea-to-Task Conversion (`src/features/ideas/`)**: `IdeasHomeScreen` (`ALL`/`SKETCHPAD`/`OPEN`/`TEAM` spaces, search, sort, local offline drafts), `QuickIdeaCaptureSheet` (text, voice transcription, optional AI structuring preserving user text on error), `IdeaDetailScreen` (inline edit, vote, follow, comments, review decision, `IdeaAiEnhanceSheet` with explicit confirmation), and `IdeaConvertScreen` (single-task `/convert` or multi-task AI plan -> `AiTaskCreator` -> `/link-tasks`, enforcing approval + `PRIVATE` share confirmation).
- **Module D — AI Assistant & Voice Task Creation (`src/features/ai/`)**: `AiTaskCreatorScreen` (`GET /tasks/ai/context`, voice recording/upload transcription, natural-language task drafts, inline editing, regeneration, server validation, idempotent batch create) and `AiAssistantScreen` (`/ai/generate`, `/summarize`, `/rewrite`, `/translate`, read-only `/ai` & `/ai/billing` allowance telemetry without provider keys).
- **Infrastructure (`src/infrastructure/`)**: `offline/` (scope-keyed AsyncStorage persistence behind `PersistentStorageAdapter`, FIFO outbox, NetInfo sync engine), `realtime/` (lightweight Engine.IO v4 / Socket.IO `/realtime` WebSocket client with `eventId` LRU 500 dedupe), `audio/` (`AudioRecorderAdapter` failing closed with `AUDIO_RECORDER_UNAVAILABLE` until native linking), and `deep-linking/` (`atmp://` & `https://app.atmp.io` scope-checked parser).

## API conventions

- **Prefix resolved once.** `config/api.ts` `getApiBase()` = `${API_BASE_URL}/api/v1`. All paths are
  relative; `rawRequest` throws on a path that repeats `/api/v1`.
- **Native platform.** Sign-in calls send `clientPlatform: IOS | ANDROID`, otherwise the server keeps the
  refresh token in an HttpOnly cookie only (`publicTokens`).
- **Generated request types.** Bodies use `Schemas['…Dto']` from the generated file. The generator runs on a
  normalised copy of the spec because 4 operationIds are duplicated (MOB3-002).
- **Runtime response schemas.** Most operations declare no response schema, so `src/api/responses.ts`
  holds zod schemas confirmed against the backend source. Parsing rejects mismatches and strips unknown
  fields (for example invitation `tokenHash`, `shareToken`, member phone numbers in team payloads).
- **RFC 7807.** `problem-details.ts` parses `code`, `detail`, `fieldIssues`. 403
  `PHONE_VERIFICATION_REQUIRED` → account-wide phone gate. 403 `REAUTH_REQUIRED` → step-up for that one
  action only. Any other 403 → denied (and the scope is revalidated).

## Verified endpoint inventory

Credential: `JWT` = `Authorization: Bearer` (security `JWT-Auth`); `—` = public. Scope travels only in the
path. No tenant headers are sent (the backend also accepts `x-workspace-id`, but the contract does not declare it).

### Context and selection

| Verb | Path (`/api/v1` +) | operationId | Cred | Scope / params | Response (backend) | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/me/context` | UserContextController_getContext | JWT | — | `user`, `activeContext{activeWorkspaceId,lastActiveRestored,personalWorkspaceId,permissionRevision}`, `activePermissions[]` (for the active workspace only), `organizations[]`, `workspaces[]` (type, status, isPersonal, organization, role, signInRequirements), `pendingInvitations[]` | Server-selected default = `activeWorkspaceId` when `lastActiveRestored` |
| POST | `/me/context/switch-workspace` | UserContextController_switchWorkspace | JWT | body `{workspaceId}` | `{success, activeWorkspaceId, workspace, effectivePermissions[]}` | **Server-stored selection.** Contract body omits required `workspaceId` (MOB3-003). Errors: 404 WORKSPACE_NOT_FOUND, 403 WORKSPACE_ACCESS_DENIED / GUEST_ACCESS_EXPIRED / WORKSPACE_SUSPENDED / PERSONAL_WORKSPACE_PRIVATE, sign-in policy 403 |
| GET | `/workspaces/{workspaceId}/permissions` | WorkspacesController_getWorkspacePermissions | JWT | path | `string[]` | Read-only grants for revalidation when another device moved the stored selection |
| GET | `/workspaces` | WorkspacesController_listWorkspaces | JWT | — | array | Not used: `/me/context` returns the same set plus eligibility |
| GET | `/organizations` | OrganizationsController_listUserOrganizations | JWT | — | array | Not used: `/me/context.organizations` |

`/workspaces` and `/organizations` are unpaginated arrays; the app reads choices from `/me/context` and
never treats absence from a list as revocation without a canonical read.

### Directory

| Verb | Path | operationId | Permission (backend check) | Params | Response |
| --- | --- | --- | --- | --- | --- |
| GET | `/workspaces/{workspaceId}/people` | PeopleController_list | `employees.view` + `workspace.members.read` (scope-filtered) | `tab=all`, `search`, `page` (1-based), `limit` ≤ 100 | `{items, total, page, limit, counts}` |
| GET | `/workspaces/{workspaceId}/people/{memberId}` | PeopleController_detail | same | — | member + departments, projects, reportingManager, tasks.total |
| GET | `/workspaces/{workspaceId}/departments` | DepartmentsController_listDepartments | `departments.view` | `search`, `status`, `limit`, `offset` | `{data, meta{total,limit,offset}}` |
| GET | `/departments/{departmentId}` | DepartmentsController_getDepartment | `departments.view` on its workspace | — | department (+ `workspaceId`, checked against scope) |
| GET | `/departments/{departmentId}/members` | DepartmentsController_listMembers | `departments.view` | — | array |
| GET | `/organizations/{organizationId}/teams` | TeamsController_listTeams | `team.read` **organization scope** | none (unpaginated) | array |
| GET | `/teams/{teamId}` | TeamsController_getTeam | `team.read` organization scope | — | team + members (`organizationId` checked against scope) |

Contract marks every People query parameter `required`; the backend treats them as optional (MOB3-005).

### Invitations

| Verb | Path | operationId | Who | Notes |
| --- | --- | --- | --- | --- |
| GET | `/me/invitations` | UserContextController_getPendingInvitations | recipient account | Addressed to the verified phone/email; PENDING/SENT/DELIVERED, unexpired |
| POST | `/invitations/{id}/accept` | InvitationsController_acceptInvitation | recipient | body `AcceptInvitationDto {}`. Errors INVITATION_EXPIRED, INVITATION_<STATUS>, INVITATION_ALREADY_PROCESSED (409), INVITATION_TOKEN_REQUIRED (open links; not offered on mobile) |
| POST | `/invitations/{id}/decline` | InvitationsController_declineInvitation | recipient | INVITATION_NOT_DECLINABLE |
| GET | `/workspaces/{workspaceId}/invitations?status=ALL` | InvitationsController_listWorkspaceInvitations | `invitation.read` | `status` is required by the contract |
| POST | `/workspaces/{workspaceId}/invitations` | InvitationsController_createWorkspaceInvitation | `invitation.create` (+ delegation ceiling) | Sends `assignDirectlyIfExisting:false`. Response `shareToken`/`inviteUrl` are never parsed. Errors: already a member (400), SUBSCRIPTION_SEAT_LIMIT_REACHED, CANNOT_INVITE_TO_PERSONAL_WORKSPACE, INVITATION_RATE_LIMIT_EXCEEDED (429) |
| POST | `/invitations/{id}/resend` | InvitationsController_resendInvitation | `invitation.resend` | Rate-limited per actor + scope; refused for ACCEPTED/REVOKED |
| POST | `/invitations/{id}/revoke` | InvitationsController_revokeInvitation | `invitation.revoke` | INVITATION_NOT_REVOCABLE |
| GET | `/workspaces/{workspaceId}/roles` | RbacController_listWorkspaceRoles | `workspace.roles.read` | Role picker; hidden without the grant |

Not on mobile in Part 3: organization invitations, bulk/CSV, extend, retry delivery, edit.

### Account Security (signed-in account only)

| Verb | Path | operationId | Recent auth | Notes |
| --- | --- | --- | --- | --- |
| GET | `/account/security` | AccountSecurityController_overview | — | identities, methods, password, google, mfa, `recentAuth{satisfied, options}` |
| GET | `/auth/sessions` | AuthController_listSessions | — | `isCurrent` marks this device |
| DELETE | `/auth/sessions/{id}` | AuthController_revokeSession | not required by server | REAUTH_REQUIRED still handled |
| POST | `/auth/sessions/revoke-others` | AuthController_revokeOthers | — | |
| PUT | `/account/password` | AccountSecurityController_setPassword | **yes** | 403 REAUTH_REQUIRED → step-up |
| POST | `/account/reauthenticate/otp` | AccountSecurityController_stepUpOtp | — | Part 2 step-up: `{channel}` |
| POST | `/account/reauthenticate` | AccountSecurityController_reauthenticate | — | `{password}` / `{challengeId, otp}` / `{code}` / `{recoveryCode}` → `recentAuth` |
| POST | `/account/identifiers`, `/account/identifiers/verify` | AccountSecurityController_startIdentifier / verifyIdentifier | yes | In-session phone gate |

Web-only for now (not built on mobile): MFA enrol/disable, recovery codes, login-method toggles, identifier
changes outside the phone gate, Google disconnect.

### Reused from Parts 1–2

`GET /public/site` (PublicController_site, public; returns `appName`, `logoUrl` (the brief calls it
`siteLogo`), `tagline`), `GET /me/onboarding` (OnboardingController_state; `required` is the completion
decision), `POST /auth/refresh`, `POST /auth/logout`, and the sign-in operations listed in `config/api.ts`.

### Realtime

Part 3 opens **no** Socket.IO connection and no subscription on `/realtime`. Part 6 owns that transport.

## Part 3 architecture (handoff for Part 4)

**Shell entry point:** `src/navigation/index.tsx` `RootNavigator`. Gates: session → phone gate →
onboarding (`required`) → workspace context. Tenant routes live in a `Stack.Group` keyed
`${accountId}:${epoch}`.

**Workspace context:** `src/features/workspaces/contextStore.ts` (`workspaceContext` singleton in
`features/workspaces/index.ts`). States: `idle | loading | ready | choose | no-workspace | switching | error`.
A `ConfirmedScope` (`accountId, workspaceId, organizationId, grants, epoch, …`) is committed only from a
server answer. Switches are serialised, lost responses are reconciled with `GET /me/context`, and every
change bumps `epoch` and aborts the old scope's requests.

**Scoped requests and queries** (`src/api/scoped.ts`):

```ts
const scope = useScope();                         // from the tenant tree, never stale mid-render
const tasks = useScopedPagedList({
  scope,
  key: ['tasks', filter],                         // prefixed with [accountId, workspaceId, organizationId]
  enabled: useCapability('tasks.read') === 'allowed',
  pageSize: 50,
  loadPage: (page, signal) => loadTasksPage(scope, filter, page, signal), // uses scopedRead()
});
await scopedWrite(scope, path, schema, {method: 'POST', body}); // never aborted once sent; reports stillCurrent
```

`scopedRead` returns `null` for a stale scope or a late response; callers drop it. The cache is emptied on
every scope change and on sign-out/lock.

**Permission hook:** `usePermission(key)` (workspace grant) and `useCapability(id)` (capability from
`src/access/capabilities.ts`), both returning `'unresolved' | 'allowed' | 'denied'`. Keys are the backend's
230 `PermissionKey` values (`permissionKeys.generated.ts`). Organization capabilities are never derived;
they are settled by the authorised read (`organizationAnswers`).

**Typed route registration:** add a stack param list and a `TenantTabParamList` entry in
`navigation/types.ts`, add the capability to `CAPABILITIES`, then add the tab to `TENANT_TABS` in
`navigation/TenantNavigator.tsx` with `anyOf: ['tasks.read']`. Detail routes carry the scope ids they were
opened for and must refuse params that do not match `useScope()` (see `DetailScreens.tsx`).

**Step-up:** `stepUpBroker.request({action, target})` (`features/auth/stepUp.ts`) shows the native sheet
(`StepUpHost`, mounted at the root) and resolves `'verified' | 'cancelled'`. Callers re-check and ask the
person to confirm again; nothing is replayed automatically.

**Tab order:** Workspace, Directory, Account (the mobile spec leaves it open). Directory appears only when
People or Departments is allowed, or Teams has been confirmed allowed.

**Offline (before Part 6):** no persistence. Rows already on screen for the same account and scope stay
visible with an offline note; a new screen offline shows the offline state. Selection, invitations,
membership and security changes are online only.

## Part 4 — Core Task Engine (2026-12-03)

### Seven productivity views

| View | Source | Capability gate |
| --- | --- | --- |
| My Tasks | `GET /me/tasks?filter=` (today/upcoming/overdue/all) | `tasks.read` |
| Today | same with `filter=today` | `tasks.read` |
| Upcoming | same with `filter=upcoming` | `tasks.read` |
| Overdue | same with `filter=overdue` | `tasks.read` |
| Inbox | `GET /workspaces/{id}/inbox` | `tasks.inbox` |
| Archive | `GET /workspaces/{id}/tasks/archived` | `tasks.archiveView` |
| Trash | `GET /workspaces/{id}/tasks/trash` | `tasks.trashView` |

### Task operation inventory

| Operation | Verb | Path | Capability |
| --- | --- | --- | --- |
| List (query) | POST | `/workspaces/{id}/tasks/query` | `tasks.read` |
| Create (unified) | POST | `/workspaces/{id}/tasks/unified` | `tasks.create` |
| Detail | GET | `/tasks/{taskId}` | `tasks.read` |
| Update | PATCH | `/tasks/{taskId}` | `tasks.update` |
| Complete | POST | `/tasks/{taskId}/complete` | `tasks.complete` |
| Reopen | POST | `/tasks/{taskId}/reopen` | `tasks.reopen` |
| Archive | POST | `/tasks/{taskId}/archive` | `tasks.archive` |
| Restore (archived) | POST | `/tasks/{taskId}/restore` | `tasks.restore` |
| Trash | DELETE | `/tasks/{taskId}` | `tasks.trash` |
| Restore (trash) | POST | `/tasks/{taskId}/trash/restore` | `tasks.restore` |
| Create subtask | POST | `/tasks/{taskId}/subtasks` | `tasks.create` |
| Fetch checklists | GET | `/tasks/{taskId}/checklists` | `tasks.read` |
| Create checklist | POST | `/tasks/{taskId}/checklists` | `checklist.edit` |
| Toggle checklist item | PATCH | `/checklist-items/{id}/toggle` | `checklist.toggle` |
| Add checklist item | POST | `/checklists/{id}/items` | `checklist.edit` |
| List workspace labels | GET | `/workspaces/{id}/labels` | `tasks.read` |
| Set task labels | PUT | `/tasks/{taskId}/labels` | `labels.attach` |
| List relationships | GET | `/tasks/{taskId}/relationships` | `tasks.read` |
| Add relationship | POST | `/task-relationships` | `relations.manage` |
| Remove relationship | DELETE | `/task-relationships/{id}` | `relations.manage` |
| List dependencies | GET | `/tasks/{taskId}/dependencies` | `tasks.read` |
| Add dependency | POST | `/task-dependencies` | `dependencies.manage` |
| Remove dependency | DELETE | `/task-dependencies/{id}` | `dependencies.manage` |
| Task field form | GET | `/tasks/{taskId}/custom-fields/form` | `tasks.read` |
| Applicable fields | GET | `/workspaces/{id}/custom-fields/applicable` | `tasks.read` |
| Set field values (batch) | PUT | `/tasks/{taskId}/custom-fields` | `tasks.update` |
| Set single field value | PUT | `/tasks/{taskId}/custom-fields/{fieldId}` | `tasks.update` |
| Clear field value | DELETE | `/tasks/{taskId}/custom-fields/{fieldId}` | `tasks.update` |
| Resolve due time | GET | `/workspaces/{id}/task-settings/due-time/resolve` | `tasks.read` |
| List time entries | GET | `/tasks/{taskId}/time-entries` | `time.read` |
| Active timer | GET | `/time-tracking/active` | `time.read` |
| Start timer | POST | `/time-tracking/start` | `time.track` |
| Stop timer | POST | `/time-tracking/stop` | `time.track` |
| Manual time entry | POST | `/tasks/{taskId}/time-entries` | `time.track` |
| Update time entry | PATCH | `/time-entries/{id}` | `time.track` |
| Delete time entry | DELETE | `/time-entries/{id}` | `time.track` / `time.manageOthers` |

Create operations use a stable UUID v4 `idempotencyKey` generated on open and reused across retries.

### Custom field type matrix (14 types)

| # | Type | Input mode | Picker | Multiline | Display decode |
| --- | --- | --- | --- | --- | --- |
| 1 | TEXT | text | — | — | raw value |
| 2 | TEXTAREA | text | — | ✓ | raw value |
| 3 | NUMBER | numeric | — | — | raw value |
| 4 | CURRENCY | decimal-pad | — | — | raw value |
| 5 | PERCENTAGE | decimal-pad | — | — | raw value |
| 6 | DATE | — | ✓ | — | raw value (YYYY-MM-DD) |
| 7 | DATETIME | — | ✓ | — | raw value (ISO 8601) |
| 8 | CHECKBOX | — | ✓ (Switch) | — | true→Yes / false→No |
| 9 | SELECT | — | ✓ | — | option.label by key |
| 10 | MULTI_SELECT | — | ✓ | — | comma-joined labels |
| 11 | MEMBER | — | ✓ | — | raw (userId) |
| 12 | MULTI_MEMBER | — | ✓ | — | raw (JSON array) |
| 13 | LABEL | — | ✓ | — | raw (JSON array of labelIds) |
| 14 | URL | url | — | — | raw value |

### Part 4 architecture (handoff for Part 5+)

- **Tasks tab** registered in `TENANT_TABS` with `anyOf: ['tasks.read']` and a `TasksStack` covering
  `TasksHome` → `TaskDetail`. The `TasksHomeScreen` renders a segmented 7-view picker and swaps content.
- **Create flow:** `CreateTaskSheet` (native bottom sheet) generates a UUID v4 idempotency key on open,
  debounces drafts to `saveTaskDraft`, shows RFC 7807 `fieldIssues` inline, and guards dismissal when the
  title is non-empty.
- **Deadline:** `DeadlinePicker` reads the workspace default time from `resolveDueTime`, presents YYYY-MM-DD /
  HH:MM / all-day toggle / IANA timezone picker, stores wall-clock + zone (UTC conversion on the server).
- **Time tracking:** `TimeTrackingSection` ticks every second from server `startedAt` (never from local start),
  reconciles on `AppState` foreground transition, and shows a cross-workspace hint when the active timer
  belongs to another task. Enforces one timer per workspace/member (server 409 `TIMER_ALREADY_RUNNING`).
- **Zero Socket.IO:** Part 4 opens no connection to `/realtime`. Part 6 owns sync.

## Part 2 corrections made in this move

- Every sign-in path carried `/api/v1` twice (`BASE` + transport prefix) → fixed and guarded.
- Request bodies rebound to the generated DTOs (`phoneNumber`, `otp`, `identifier`, `mfaToken`,
  `phoneVerificationToken`, `linkToken`, `clientPlatform`).
- Response handling rebuilt on the real variants (`LoginSuccess`, `LoginMfaRequired`,
  `LoginPhoneGateRequired`, `RegistrationRequired`, Google `LINK_REQUIRED`/`REGISTER`).
- Refresh parsed `{session:{id}, tokens:{accessToken, refreshToken, expiresInSeconds}}` (was `{tokens, sessionId}`).
- Step-up rebound to `/account/reauthenticate(/otp)`; `REAUTH_REQUIRED` no longer unmounts the app.
- In-session phone gate rebound to `/account/identifiers` (the web sends people to Account the same way).
- Onboarding read `onboardingCompleted` (absent) unauthenticated and failed open; it now reads `required`
  with the access token and shows a retry surface. The "Continue" button that submitted empty steps was removed.
- Provider discovery showed every method when it failed; it now shows none.
- Branding read `siteLogo`; the server field is `logoUrl`.
- Theme API misuse and non-existent typography variants across 15 screens (the code never type-checked).
- `package.json`: jest key typo, missing babel preset/module resolver/RN CLI, and caret ranges that resolved
  to gesture-handler 2.33 (incompatible with RN 0.76); all dependencies are now pinned exactly.

## Part 9 — Dashboards, analytics, workload, attendance, leave & reports (2026-12-03)

Full report, endpoint inventory, realtime events and offline matrix: [`docs/PART_09_IMPLEMENTATION_REPORT.md`](docs/PART_09_IMPLEMENTATION_REPORT.md).

- New destinations are in the Workspace stack, listed on the Workspace home under **Insights** and **Attendance & leave**; tabs are unchanged.
- Read-only offline snapshots: `src/infrastructure/offline/useCachedScopedQuery.ts` (always labelled with `SyncNotice`).
- Check-in/out, leave decisions, report generation, downloads and AI summaries are online only.
- Live checks: `tests/integration/live-part9.test.ts` (same env vars as `live-contract.test.ts`; optional `MOBILE_QA_WORKSPACE_ID`).

## Part 10 (repo unit 10) — Task editing, pickers & collaboration (2026-12-03)

Full report with the contract matrix, offline matrix, realtime events and closure evidence: [`docs/PART_10_IMPLEMENTATION_REPORT.md`](docs/PART_10_IMPLEMENTATION_REPORT.md).

- Task screen: **Edit** (`editor/EditTaskSheet.tsx`, save rules in `editor/editSave.ts`), tabs Details / Comments / Files / Activity, watchers, duplicate, reparent, label manager. Moves go through `POST /tasks/{id}/move` (DEC-134).
- Shared pickers: `pickers/OptionPickerSheet.tsx`, `pickers/TaskPickerFields.tsx` (one create-context read per scope + project).
- Bulk: `views/BulkSelection.tsx` with `collab/bulkOutcome.ts` + `collab/bulkRunner.ts` (per-task outcomes from server evidence, DEC-135).
- Offline: outbox kinds `task.comment` and `task.patch` only (DEC-133, `collab/taskOfflineService.ts`).
- Files: `infrastructure/files/filePicker.ts` fails closed until a picker is approved (DEC-132); previews via `infrastructure/downloads/secureAttachment.ts`.
- Live checks: `tests/integration/live-part10.test.ts` (`MOBILE_API_URL`, `MOBILE_QA_PHONE`, `MOBILE_QA_OTP`; localhost only unless `MOBILE_QA_ALLOW_REMOTE=1`).

## Part 11 (repo unit 11) — Recurring work, proof and checklists (2026-12-03)

Report: [`docs/PART_11_IMPLEMENTATION_REPORT.md`](docs/PART_11_IMPLEMENTATION_REPORT.md).

- Completion is readiness-first: `detail/CompletionSheet.tsx` with `ProofPanel` and `LocationPanel` (DEC-138); location adapter `infrastructure/location/locationAdapter.ts` fails closed (DEC-136, PROPOSED).
- Repeat and reminders: `detail/ScheduleSection.tsx` (`collab/recurrenceForm.ts`, `collab/completionRules.ts`).
- Checklists: `structure/ChecklistsSection.tsx` + `ChecklistItemPanel.tsx`; review queue `views/ChecklistReviewScreen.tsx`; offline kinds `checklist.toggle` / `checklist.reorder` (DEC-137).
- Templates: `views/TaskTemplatesScreen.tsx`; resolve-before-create in `CreateTaskSheet` (DEC-139).
- Live checks: `tests/integration/live-part11.test.ts` (adds `MOBILE_QA_PHONE_2` for the worker account).

## Part 12 (repo unit 12) — Project portfolio and delivery (2026-12-04)

Report: [`docs/PART_12_IMPLEMENTATION_REPORT.md`](docs/PART_12_IMPLEMENTATION_REPORT.md).

- `src/features/projects/`: `api.ts` (76 bindings), `schemas.ts`, `logic.ts` (tree / move rules, portfolio views, comment merge, event routing, impact), `projectOfflineService.ts`.
- Screens: `ProjectsHomeScreen` (Workspace → Projects), `ProjectFormSheet`, `ProjectDetailScreen` with tabs in `tabs/`.
- Gating: workspace capability AND per-project `currentUserPermissions` (DEC-140); access re-check on open (DEC-142); offline kinds `project.comment`, `milestone.status` (DEC-141).
- Live checks: `tests/integration/live-part12.test.ts` (`MOBILE_QA_PHONE`, `MOBILE_QA_PHONE_2`).

## Part 5 (repo units 15–16) — Sign-up, onboarding, account security, people administration (2026-12-04)

Reports: `docs/PART_15_IMPLEMENTATION_REPORT.md`, `docs/PART_16_IMPLEMENTATION_REPORT.md`.

- `src/features/auth/accountFlows/`: registration, recovery, activation and invitation preview (`coordinator.ts`, tokens private; sessions via `authCoordinator.continueWith`, DEC-143/144). Links: `atmp://activate?token=…`, `atmp://invite?token=…`, `https://app.atmp.io/activate|invitations/accept?token=…`.
- `src/features/onboarding/`: server-driven wizard (`wizard.ts`, `screens/OnboardingWizardScreen.tsx`, DEC-145) and `ChecklistCard.tsx` on the workspace home.
- `src/features/account/`: `security.ts`, `mfaFlow.ts`, Profile, Two-factor, Security history, contact change sheet; `src/infrastructure/security/screenPrivacy.ts` (DEC-146).
- `src/features/people/`: admin bindings with named ids (memberId / userId / teamMemberId, DEC-147), `logic.ts` (member gates, impact, bulk / CSV, org tree), admin panels under Directory detail screens, Add people, Org chart, Organization invitations, invitation Manage sheet.
- Shared form kit: `src/components/forms.tsx`.
- Live checks: `tests/integration/live-part15.test.ts` (`MOBILE_QA_REG_PHONE`), `live-part16.test.ts` (`MOBILE_QA_PHONE` admin, `MOBILE_QA_PHONE_2` new person).

## Part 4 (repo units 13–14) — Notifications, search and the daily workspace (2026-12-04)

Reports: `docs/PART_13_IMPLEMENTATION_REPORT.md`, `docs/PART_14_IMPLEMENTATION_REPORT.md`.

- `src/features/notifications/`: inbox, settings, announcements, `notificationCenter` (server counts + live refresh), `pushRegistration` (DEC-150), offline read / archive (DEC-149).
- `src/infrastructure/push/pushAdapter.ts`: fail-closed native push adapter (PROPOSED module).
- `src/navigation/openTarget.ts` + `features/workspaces/openAcrossWorkspaces.ts`: one router for every tap, explicit workspace switch (DEC-151).
- `src/features/daily/`: search, My Work, saved views, dashboard + action center, activity (DEC-152, DEC-153).
- Live checks: `tests/integration/live-part13.test.ts` (`MOBILE_QA_PHONE`, `MOBILE_QA_PHONE_2`), `live-part14.test.ts` (`MOBILE_QA_PHONE`).

## Blocked

| Item | Blocked by |
| --- | --- |
| iOS / Android native builds, device checks (themes, safe areas, large text, VoiceOver/TalkBack, reduced motion, long lists, fps) | Native projects not generated (Part 1) and no Xcode / CocoaPods / JDK / Android SDK on this machine. See `tests/device/README.md` |
| Live integration + staging verification | No staging origin or QA accounts supplied; local QA backend launch denied by macOS folder permissions |
| Activation device session | Backend gives activation no refresh token (MOB15-001); the app accepts the invitation, then asks the person to sign in |
| Screenshot blocking, QR code, photo / CSV picking | PROPOSED native modules (DEC-146, MOB15-002/003, DEC-132) |
| Push notifications | PROPOSED native messaging module (DEC-150, MOB13-001) |
| Organization-scope grants | No contract operation returns them (MOB3-004) |
| TLS pinning material, Google OAuth client IDs | Unchanged from Part 1 |
