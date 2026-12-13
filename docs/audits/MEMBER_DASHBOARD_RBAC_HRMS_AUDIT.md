# Member Dashboard, RBAC and HRMS Visibility — Audit + Fix Prompt (2026-12-10)

> **Status (2026-12-10, later the same day):** the fix prompt below was carried out (`DEC-337`): A1–A6 and C6 fixed, C1–C5 and B2–B3 checked (no change needed), A7 / B1 / B5 left for the owner or another session. See `.ai/KNOWN_ISSUES.md` §93.

Read-only audit of `backend/`, `web-frontend/`, `mobile-frontend/` on `feat/mobile-app` (working tree, uncommitted changes included). No code changed. Nothing was checked in a browser or on a device; findings come from reading the code.

---

## 1. What a Member gets today

**Dashboard** (backend `dashboards/constants/dashboard-registry.constant.ts`, `resolveDashboardsForContext`): a plain MEMBER lands on **`MY_WORK`**.

- Default widgets: `personal_focus_kpis`, `my_work_queues`, `my_time_tracker`, `my_checklists`, `my_attendance_card`
- Optional widgets: `project_health_list`, `task_completion_trend`
- Quick actions: create task, my tasks, checklists, add idea, calendar, request leave, check in/out, view projects
- A member who manages someone (`managedTeamScope` not empty) or manages a project also gets `MANAGER_OVERVIEW` or `PROJECT_MANAGER_OVERVIEW`.

**Role permissions** (`rbac/constants/permissions.constant.ts` ~L1954–2026, `WORKSPACE_ROLE_PERMISSIONS[MEMBER]`): tasks, projects (read), comments, attachments, time tracking, attendance view/create, leave view/create, calendar, approvals read/submit/**decide/delegate**, ideas (incl. promote/schedule), own reports (incl. delete), AI use, members list read, **and 18 `hrms.*` permissions**.

---

## 2. Issues found

### A. HRMS is visible to members (top priority)

| # | Problem | Where |
|---|---|---|
| A1 | MEMBER gets 18 `hrms.*` permissions by default (`hrms.view`, `hrms.directory.view`, `hrms.org.view`, `hrms.documents.view`, `hrms.leave.view/apply`, `hrms.shifts.view`, `hrms.workforce.request`, `hrms.policies.view`, `hrms.payslips.self`, `hrms.expenses.apply`, `hrms.onboarding/performance/learning/assets/offboarding.view`, `hrms.helpdesk.submit`, `hrms.grievances.submit`). So the HRMS module switcher, "HRMS Dashboard", "My HR Portal", Directory, Org chart, etc. appear for members. | `backend/src/modules/rbac/constants/permissions.constant.ts` ~L1955–1972 |
| A2 | Removing `hrms.*` alone will **not** hide HRMS: several HRMS nav items accept non-HRMS keys that members have — `hrms-leave` (`leave.view`), `hrms-shifts` (`attendance.view`), `hrms-approvals` (`approval.read`). | `backend/src/modules/user-context/constants/navigation-registry.constant.ts` ~L634–697 |
| A3 | `hrmsAvailable` is "any HRMS nav item is visible". With A2 it stays `true` for members, so the module switcher (web + mobile) keeps showing HRMS. | same file, `resolveAuthorizedNavigation` ~L985 |
| A4 | Role sync is add-only: `syncRolePermissions` upserts and never removes. Existing workspaces keep the 18 HRMS keys on MEMBER unless they are listed in `RETIRED_ROLE_PERMISSIONS[MEMBER]`. Custom roles copied from MEMBER and per-member overrides keep them too. | `backend/src/modules/rbac/services/rbac-seed.service.ts` |
| A5 | Mobile capabilities fall back to attendance/leave keys inside the HRMS group (`hrms.shifts` ← `attendance.view`, `hrms.leaveApply` ← `leave.create`, `hrms.workforceRequest` ← `attendance.create`). Today only `navigationHrmsAvailable === false` hides them; one server bug and they come back. | `mobile-frontend/src/access/capabilities.ts` ~L467–488 |
| A6 | Web HRMS pages are allowed by permission only (`/hrms` ← `hrms.view`). After A1 they close, but the HRMS layout has no module-level gate of its own; also deep links / notifications pointing to `/hrms/*` for members need a clean "not available" state, not a 403 page. | `web-frontend/src/lib/workspace/route-access.ts` L32–54, `app/hrms/layout.tsx`; mobile `infrastructure/deep-linking/deepLinkParser.ts`, `navigation/targetRoutes.ts` |
| A7 | **Owner decision needed:** where does employee self-service go once HRMS is hidden? Leave apply and check-in already exist under Attendance (`leave.create`, `attendance.create`). Payslips, expense claims, HR helpdesk/grievance and policy reading have no home outside HRMS. | — |

### B. Member dashboard

| # | Problem | Where |
|---|---|---|
| B1 | "My tasks" means different things: Home counts owned **or** assigned, Tasks tab "My Tasks" lists assigned only (`UIX-024`, only the label was changed). | `dashboard-statistics.service.ts` ~L2047 |
| B2 | Quick actions `request_leave` and `check_in_out` are in the MY_WORK preset; confirm they hide when the Attendance/Leave module is off or the member's module access is off (web `DashboardQuickActions.tsx`, mobile Home). | registry + web/mobile Home |
| B3 | Optional widget `project_health_list` must show only the member's own/assigned projects — verify scope for MEMBER (no workspace-wide totals). | `dashboards.service.ts` widget data |
| B4 | Mobile Home hero switches to "My HR Portal" when the active module is HRMS — will disappear with A3, but the Home must fall back to Tasks if a stored `lastModule = hrms` is no longer allowed (web `ModuleContext.tsx`, mobile `contextStore.ts`). | web + mobile |
| B5 | Dark-mode defects on member screens: `UIX-027` (Directory rows white), `UIX-028` (Today attendance card clock/buttons). | mobile |
| B6 | `UIX-026`: demo data shows "Checked in" while break-start says no active check-in. | demo generator |

### C. RBAC for members — needs a decision or a check

| # | Problem | Where |
|---|---|---|
| C1 | `approval.decide` + `approval.delegate` on MEMBER: server must allow deciding only where the member is the assigned approver, and delegating only their own step. Verify; add tests. | approvals service |
| C2 | `reports.delete`, `reports.archive` etc. on MEMBER: must be OWN reports only. Verify scope. | reports service |
| C3 | `idea.promote` / `idea.schedule`: a member must not create a project through "promote" (MEMBER has no `project.create`). Verify. | ideas service |
| C4 | `workspace.members.read`: members can list all workspace members. Check which fields come back (phone, e-mail) and mask them for members. | workspaces / people services |
| C5 | Web `/settings/tasks` opens for anyone with `task.create` (members). The page is read-only for non-managers; decide whether members should see it at all. | `route-access.ts` L86, `app/settings/tasks/page.tsx` L68 |
| C6 | `NAV-WORKLOAD-WEB`: web gates Workload on `workload.view`, backend asserts `workload.read`. | `route-access.ts` L79 and 3 other web files |
| C7 | `hrms-approvals` nav item is shown to anyone with `approval.read` (all members). | navigation registry ~L686 |

### D. Not RBAC, but blocks "everything working"

- Nothing from 2026-12-10 is committed/pushed/deployed; live VPS runs older code, so live users still see "Request payload validation failed" until deploy.
- `DEVDB-001`: dev DB has 6 pending migrations (first one destructive) — owner decision.
- `OPENAPI-TAGS-001`: tag-only contract drift waiting for its owner.
- Working tree mixes several sessions' uncommitted change sets — commit by file/hunk.

---

## 3. Single fix prompt (paste into a new session)

```text
Work in "/Users/muzammil/Documents/Task Management System " (folder name ends with a space), branch feat/mobile-app.
Follow AGENTS.md: read AGENTS.md, PROJECT.md and .ai/{MEMORY,CONTEXT,RULES,PROGRESS,CURRENT_TASK,HANDOFF}.md first,
and docs/audits/MEMBER_DASHBOARD_RBAC_HRMS_AUDIT.md (this audit). Check for other running sessions in this folder
before editing; the working tree holds other sessions' uncommitted work — touch only the files you need and do not
revert anyone else's changes. Server is the source of truth; clients only mirror it.

GOAL: A plain Member (system role MEMBER, no extra grants) never sees HRMS anywhere — web, mobile, module switcher,
nav, Home, More hub, deep links, notifications — and every Member permission is correct and tested. Admins/HR roles
and custom roles that are explicitly granted HRMS keep it.

OWNER DECISION (already made unless told otherwise): Member self-service stays outside HRMS — leave apply and
check-in/out live under Attendance (leave.create, attendance.create). Payslips / expense claims / HR helpdesk for
members are NOT shown for now. If you think a "My Profile → Payslips" entry is needed, stop and ask; do not build it.

1. BACKEND RBAC (backend/src/modules/rbac)
   a. Remove every hrms.* key from WORKSPACE_ROLE_PERMISSIONS[MEMBER] (permissions.constant.ts ~L1955–1972).
   b. Add the same keys to RETIRED_ROLE_PERMISSIONS[MEMBER] so rbac-seed removes them from existing workspaces'
      MEMBER role on next boot (sync is add-only otherwise).
   c. Write a report-only script (dry run by default, --apply flag) that lists custom roles and per-member
      overrides that still grant hrms.* to people whose base role is MEMBER. Do not change custom roles
      automatically; print them for the owner.
   d. Review C1–C3 of the audit: approval.decide/delegate only for the assigned approver's own step; reports.*
      write/delete only on OWN reports; idea.promote cannot create a project without project.create. Fix and test
      any gap you find. Do not remove these keys from MEMBER unless the server cannot scope them.
   e. C4: for callers without employees.view, member lists return name/avatar/role/department only — mask phone
      and e-mail. Add a test.

2. BACKEND NAVIGATION (backend/src/modules/user-context/constants/navigation-registry.constant.ts)
   a. hrmsAvailable must require: workspace not PERSONAL, not guest/client, module 'hrms' enabled, member module
      access hrms !== false, AND (isOwner OR effective permission 'hrms.view'). Not "any HRMS item visible".
   b. Remove non-HRMS fallback keys from HRMS items: hrms-leave (drop 'leave.view'), hrms-shifts (drop
      'attendance.view'), hrms-approvals (drop 'approval.read', 'leave.approve' stays only if HR uses it), and
      make every HRMS item also require 'hrms.view'.
   c. /me/context: if a stored lastModule is 'hrms' and HRMS is no longer available, return 'tasks'
      (resolveValidActiveModule already does this — add a test for the member case).
   d. Any notification/deep-link target that points to /hrms/* for a member must resolve to an allowed screen.

3. BACKEND DASHBOARD
   a. MY_WORK quick actions request_leave / check_in_out only when the attendance/leave module is enabled for the
      workspace and for the member and the member has leave.create / attendance.create.
   b. Verify project_health_list and task_completion_trend for a MEMBER return only their own/assigned data.
   c. B1: decide one "My tasks" definition in one place (recommend: assigned to me) and use it for the Home count
      and the Tasks tab; keep the label honest.

4. WEB (web-frontend)
   a. route-access.ts: every /hrms/* rule also requires 'hrms.view'; /workload uses 'workload.read' (fix
      NAV-WORKLOAD-WEB in route-access.ts, lib/navigation/navigation-fallback.ts,
      components/dashboards/DashboardQuickActions.tsx, app/projects/[projectId]/page.tsx).
   b. ModuleSwitcher / Sidebar / MobileNav / ModuleContext: rely only on server hrmsAvailable; if a saved module is
      hrms and it is not available, switch to tasks without a flash of HRMS UI.
   c. /hrms/* opened directly by a member shows the standard "not available in your role" state (RouteAccessGate),
      no API calls to /hrms endpoints first (check the network tab: zero 403s).
   d. C5: hide "Task settings" from members' nav; keep the read-only page only if the owner wants it.
   e. Quick actions on the dashboard follow 3a.

5. MOBILE (mobile-frontend)
   a. access/capabilities.ts: HRMS-group capabilities use only hrms.* keys (remove attendance.view, leave.create,
      attendance.create, leave.view fallbacks from hrms.shifts, hrms.leaveApply, hrms.workforceRequest, hrms.leave).
      Leave apply / check-in for members go through the attendance capabilities. Run check:permissions-drift.
   b. Module switcher in TenantRootTopBar, Home hero ("My HR Portal"), More hub and deep links (deepLinkParser.ts,
      navigation/targetRoutes.ts) show no HRMS entry for a member; a stored lastModule 'hrms' falls back to Tasks.
   c. Fix UIX-027 and UIX-028 (dark mode) while you are on these screens.

6. TESTS (must be added, not only run)
   - Backend: MEMBER effective permissions contain no hrms.* after seed (incl. an existing role that had them);
     resolveAuthorizedNavigation for MEMBER → no hrms group, hrmsAvailable false; HR_ADMIN / owner → true;
     member with an explicit custom-role hrms.view → true; approval/report/idea scope tests from 1d; member list
     masking from 1e; dashboard quick-action gating.
   - Web: route-access unit tests for /hrms/* and /workload as MEMBER; ModuleSwitcher hides HRMS.
   - Mobile: capability tests for every hrms.* capability as MEMBER → denied; More hub / Home render tests.
   - Run: backend tsc + targeted jest (6 GB heap, -w 2) incl. module-switch-rbac-hardening.spec.ts and
     part1-role-dashboard-navigation.spec.ts; web tsc + npm test; mobile typecheck, eslint, jest,
     check:permissions-drift, check:api-drift. If DTOs/controllers change, run openapi:export.

7. LIVE CHECK (isolated, never production): backend on its own test DB and port, web + mobile web preview.
   Sign in as owner, HR admin and a plain member (390×844 for mobile, light and dark). For the member: no HRMS in
   switcher, sidebar, Home, More, search; /hrms URLs show the "not available" state; 0 console errors; 0 HTTP 4xx
   on the member's screens. Screenshots for proof.

8. Do NOT: deploy, push, touch production, run prisma migrate on task_management_dev (DEVDB-001), add libraries,
   or change OTP/auth. Commit only your own files on feat/mobile-app when the owner asks.

9. After the work, update .ai/PROGRESS.md, CURRENT_TASK.md, DECISIONS.md (new DEC for "Members never see HRMS"),
   KNOWN_ISSUES.md (close fixed items, list what remains), NEXT_STEPS.md, HANDOFF.md and CHANGELOG.md, and list
   any custom roles from step 1c that the owner must review.
```
