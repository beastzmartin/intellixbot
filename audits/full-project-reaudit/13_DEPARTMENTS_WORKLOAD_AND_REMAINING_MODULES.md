# 13 — Departments, Workload and Remaining Modules

> **Audit Scope**: Departments (`departments`), Workload & Capacity (`workload`), Dashboards (`dashboards`), Analytics (`analytics`), Reports & Exports (`reports`, `report-access`), Ideas (`ideas`, `idea-conversion`), Global Search (`productivity-views`), Activity Logs (`activity-feed`), Notifications (`notification-engine`, `push-transport`), and Supporting Modules.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-003`, `PHX-004`, `PHX-007`, `PHX-008`, `PHX-037`, `PHX-039`.

---

## 1. Module Coverage & Architectural Assessment

Supporting operational modules aggregate tasks, employees, files, and analytics across the workspace. Precisely because they act as **cross-cutting aggregators**, any omitted project/task/team filter in these modules turns into a **confidential-data side channel** bypassing private project or scoped RBAC restrictions!

This audit uncovered **two P0 critical leaks (`PHX-003`, `PHX-004`)**, **two P1 leaks/injection flaws (`PHX-007`, `PHX-008`)**, and **two P2 defects (`PHX-037`, `PHX-039`)** in these aggregator modules:
- **`PHX-003` (P0)**: `departments.service.ts:1223-1365` (`getDepartmentTasks`, `getDepartmentReports`) omits project and task visibility scoping, exposing `PRIVATE`/`RESTRICTED` project tasks through the department lens.
- **`PHX-004` (P0)**: `workload.service.ts:28-56,183-217` (`workloadLimit`/`getWorkspaceWorkload`) aggregates tasks across `PRIVATE`/`RESTRICTED` projects without filtering project membership.
- **`PHX-007` (P1)**: `productivity-views.service.ts:570-580,672-685` (`searchWorkspace`) leaks unattached `projectId: null` items and internal task attachments to restricted/external viewers.
- **`PHX-008` (P1)**: `activity-feed.service.ts:952-1023,1055` (`exportActivity`) lacks PII export authorization, exposes phone/email columns, and omits CSV formula-injection escaping.
- **`PHX-039` (P2)**: `reports.service.ts:524-537,571-596` (`getSharedReportByToken`) omits checking `visibility === 'PRIVATE'` on saved-report token links.
- **`PHX-037` (P2)**: Dual reporting subsystems coexist (`Reports` / `ProductivityViews` vs `Analytics` / legacy report services), fragmenting UX and permission checks.

Positive verified items:
- `NotificationEngineService` uses clean `directMap` dispatch checks (`notification-engine.service.ts:258-340,814-914`).
- `DashboardsService` (`70-160`), `AnalyticsService.getOperationalInsights` (`595-695`), `ReportsController` (`140-215`), and `IdeaConversionService` (`205-270`) show historical remediation fixes verified in Report `03` (including dashboard creation permission enforcement replacing the historical viewer-bypass bug).

---

## 2. Detailed Findings

### PHX-003 — `getDepartmentTasks` & `getDepartmentReports` leak private/restricted project tasks
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: Departments (`departments`)
- **Affected platform**: Backend (exposed to Web & Mobile UI)
- **Exact file path**: `backend/src/modules/departments/departments.service.ts`
- **Exact line numbers**: `1223-1365`
- **Relevant function or component**: `DepartmentsService.getDepartmentTasks`, `DepartmentsService.getDepartmentReports`
- **Root cause**: Task and report aggregation filters by `departmentId` and `workspaceId` without intersecting the caller's visible project set or `task-read-policy` visibility filter.
- **Current behavior**: Any workspace user allowed to view a department's tasks or department reports sees confidential task titles, statuses, and metrics belonging to `PRIVATE` or `RESTRICTED` projects they are excluded from.
- **Expected behavior**: Filter all queried tasks in `getDepartmentTasks` and `getDepartmentReports` through `ProjectAccessService` / `task-read-policy` visibility criteria for the caller's role and project memberships.
- **Affected roles**: Department Members, External/Restricted Viewers, Employees outside confidential projects.
- **Required conditions**: A `PRIVATE` or `RESTRICTED` project creates tasks tagged with/assigned under a department visible to non-project-members.
- **Business impact**: Confidential executive, HR, or client project tasks inside `PRIVATE` projects leak across the entire department.
- **Security impact**: Cross-project confidential data exposure (Authorization Bypass).
- **Founder explanation**: Even if a project is marked Private so only the CEO and Finance can see it, anyone in the same department who opens the Department Tasks or Department Reports tab can see those private project tasks.
- **Safe local verification procedure**: Create a `PRIVATE` project with a confidential task assigned inside Department D; log in as a standard employee in Department D (not a project member) and call department tasks/reports endpoints.
- **Recommended fix**: Reuse `ProjectAccessService.buildReadableTaskWhere(...)` / `task-read-policy.helper.ts` in both `getDepartmentTasks` and `getDepartmentReports`.
- **Regression tests required**: Integration test asserting confidential `PRIVATE`/`RESTRICTED` project tasks are excluded from department task lists and report counts for non-members.
- **Dependencies**: Align with `PHX-002` and `PHX-004`.
- **Previously reported**: Yes (Department-level leaks in historical audit).
- **Current verification status**: `NOT FIXED` / `PARTIALLY FIXED` (leaks remain active at `1223-1365`).

---

### PHX-004 — `workload` endpoint aggregates tasks from `PRIVATE`/`RESTRICTED` projects without project visibility filter
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: Workload & Capacity (`workload`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/workload/workload.service.ts`
- **Exact line numbers**: `28-56,183-217`
- **Relevant function or component**: `WorkloadService.workloadLimit`, `WorkloadService.getWorkspaceWorkload`
- **Root cause**: Queries aggregate user task assignments across the workspace (`:183-217`) without filtering out tasks belonging to `PRIVATE`/`RESTRICTED` projects inaccessible to the caller (or respects only workspace/dept level, missing project visibility).
- **Current behavior**: Users viewing Workload / Capacity inspect task loads and project references originating from private/restricted projects they do not belong to.
- **Expected behavior**: Apply the caller's project/task readability filter (`ProjectAccessService` / `task-read-policy`) before counting or listing tasks in workload responses.
- **Affected roles**: Team Leads, Members, Viewers with access to Workload views.
- **Required conditions**: Employees hold tasks in both public and `PRIVATE`/`RESTRICTED` projects.
- **Business impact**: Exposure of confidential project activity and sensitive executive/M&A/HR task allocations via capacity views.
- **Security impact**: Private project visibility bypass.
- **Founder explanation**: Opening the team Workload chart reveals confidential work assigned inside private projects to anyone allowed to view workload.
- **Safe local verification procedure**: Assign confidential tasks inside a `PRIVATE` project to Employee E; query `getWorkspaceWorkload` as non-project-member Manager M and inspect returned task items/counts.
- **Recommended fix**: Intersect `tasks` query filter in `WorkloadService` with the shared `task-read-policy` visible-project/task clause.
- **Regression tests required**: Integration tests validating `PRIVATE`/`RESTRICTED` tasks never appear or leak titles/details in unauthorized workload queries.
- **Dependencies**: Coordinates with `PHX-002` and `PHX-003`.
- **Previously reported**: Yes (Workload data leaks in historical audit).
- **Current verification status**: `NOT FIXED`.

---

### PHX-007 — Global search (`searchWorkspace`) leaks unattached `projectId: null` list items and internal task attachments
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Global Search (`productivity-views`)
- **Affected platform**: Backend (exposed to Web & Mobile Command Palette / Search)
- **Exact file path**: `backend/src/modules/productivity-views/productivity-views.service.ts`
- **Exact line numbers**: `570-580,672-685`
- **Relevant function or component**: `ProductivityViewsService.searchWorkspace`
- **Root cause**: Search queries on lists (`projectId: null`) and task attachments omit external-client/restricted-user boundaries (`EXTERNAL_CLIENT`, guest, and private-attachment flags).
- **Current behavior**: Restricted users or external clients running global workspace search discover internal lists without a project (`projectId: null`) and internal-only task attachment records.
- **Expected behavior**: Apply strict actor visibility filtering (especially excluding unattached internal lists and internal attachments for `EXTERNAL_CLIENT`, `GUEST`, and non-authorized members).
- **Affected roles**: External Clients, Guests, Restricted Members.
- **Required conditions**: Workspace has internal `projectId: null` lists or internal attachments matching query term.
- **Business impact**: Leakage of internal task files and company operational lists to external clients/guests via Global Search.
- **Security impact**: Search-index / cross-role data leakage.
- **Founder explanation**: An invited outside client typing words into the top search bar can uncover internal company file attachments and standalone task lists that were never shared with them.
- **Safe local verification procedure**: Seed an internal attachment and `projectId: null` task list containing keyword `"Confidential"` in Workspace A; search `"Confidential"` as `EXTERNAL_CLIENT` and inspect hits.
- **Recommended fix**: Exclude `projectId: null` results for non-internal roles (`EXTERNAL_CLIENT`, `GUEST`, `PROJECT_COLLABORATOR`), and enforce `assertTaskReadable` / internal-comment-attachment rules across all search result branches.
- **Regression tests required**: Integration tests verifying `EXTERNAL_CLIENT` and `GUEST` receive 0 results for internal attachments and unattached lists in `searchWorkspace`.
- **Dependencies**: Sync with `PHX-014` (`EXTERNAL_CLIENT` missing from `restricted-scope.service.ts`).
- **Previously reported**: Yes (Remaining Modules / Search Scope Audit).
- **Current verification status**: `PARTIALLY FIXED`.

---

### PHX-008 — Activity CSV export omits PII export permission, includes phone/email, and lacks CSV formula escaping
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Activity Feed (`activity-feed`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/activity-feed/activity-feed.service.ts`
- **Exact line numbers**: `952-1023,1055`
- **Relevant function or component**: `ActivityFeedService.exportActivity`
- **Root cause**: Export endpoint does not require an explicit PII/export permission, serializes user email and phone fields into CSV rows, and outputs raw cell strings without neutralizing leading `=`, `+`, `-`, `@`, `\t`, `\r` formula characters.
- **Current behavior**: Non-privileged activity readers can exfiltrate employee/user phone & email PII in CSV dumps, and malicious display names/descriptions beginning with `=CMD(...)` trigger Excel/Sheets CSV formula injection when opened by admins.
- **Expected behavior**: Enforce explicit export/PII permission (`ACTIVITY_EXPORT` / `REPORTS_EXPORT`), omit unnecessary PII (`phone`, `email`) unless authorized, and neutralize CSV formula prefixes before quoting.
- **Affected roles**: Company Admins/HR opening exported CSVs (victims of formula injection); any user with activity view exporting PII.
- **Required conditions**: User updates their display name or activity text with a formula prefix and admin runs `exportActivity`.
- **Business impact**: Unauthorized employee PII exfiltration and workstation spreadsheet command execution/data exfiltration via Excel formulas.
- **Security impact**: PII Exposure + CSV Formula Injection (`CWE-1236`).
- **Founder explanation**: Activity CSV exports include staff emails and phone numbers without an explicit export permission, and fail to neutralize spreadsheet formulas (`=SUM...`) that could run dangerous commands when opened in Excel.
- **Safe local verification procedure**: Set a synthetic task title/note to `=1+1` and inspect exported bytes returned by `exportActivity` for an unescaped `=1+1` cell and unredacted phone/email columns.
- **Recommended fix**: Require explicit export permission on controller/service, drop phone/email from standard activity CSVs, and pass all exported string cells through a shared CSV sanitizer (`'` prefix on `^[=+\-@\t\r]`).
- **Regression tests required**: Unit tests verifying formula-prefix sanitization (`=`, `+`, `-`, `@`, `\t`) and integration test verifying `403` without export permission.
- **Dependencies**: Audit other CSV exporters (`hrms-employees.service.ts`, `AdjustmentLedgerPanel`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-039 — Shared report token lookup (`getSharedReportByToken`) omits `visibility === 'PRIVATE'` check
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Reports (`reports`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/reports/reports.service.ts`
- **Exact line numbers**: `524-537,571-596`
- **Relevant function or component**: `ReportsService.getSharedReportByToken`
- **Root cause**: When resolving a saved report by share token (`shareToken`), the lookup fails to check whether the report's `visibility` was subsequently restricted to `PRIVATE` (or verify caller ownership when `PRIVATE`).
- **Current behavior**: A previously issued share token continues serving a report even after the owner switches its visibility setting to `PRIVATE`.
- **Expected behavior**: Reject token-based access whenever `report.visibility === 'PRIVATE'` unless the caller is the authenticated owner (or require token revocation/rotation upon switching to `PRIVATE`).
- **Affected roles**: Report Creators, Workspace Members, Unauthenticated/Token Holders.
- **Required conditions**: Report previously had an active `shareToken` and owner changes visibility to `PRIVATE`.
- **Business impact**: Reports believed to be made private remain accessible via historical share URLs.
- **Security impact**: Stale share-token authorization bypass.
- **Founder explanation**: If you create a shareable link for a report and later switch that report to "Private", anyone who still has the old link can still open it.
- **Safe local verification procedure**: Generate a shared report token, update the saved report's visibility to `PRIVATE`, and request `getSharedReportByToken` with the token.
- **Recommended fix**: Enforce `if (report.visibility === 'PRIVATE' && report.createdById !== actorUserId)` rejection in `getSharedReportByToken` AND clear/revoke `shareToken` whenever visibility transitions to `PRIVATE`.
- **Regression tests required**: Integration test ensuring old `shareToken` returns `403`/`404` after toggling saved report visibility to `PRIVATE`.
- **Dependencies**: Coordinates with `PHX-037` dual report cleanup.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

## 3. Verification Status Summary
- All `departments`, `workload`, `dashboards`, `analytics`, `reports`, `ideas`, `productivity-views`, `activity-feed`, and `notifications` core paths inspected.
- Multiple historical dashboard/analytics bugs were verified fixed (documented in Report `03`), while aggregator scope leaks `PHX-003`, `PHX-004`, `PHX-007` remain high-priority blockers.
