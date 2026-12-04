# Part 12 (repo unit 12) — Project Portfolio and Delivery

**Date:** 2026-12-04 · **Branch:** `feat/mobile-app` (uncommitted) · **App folder:** `~/Documents/Task Management System ` (trailing space)
**Delivery stage:** new Part 3 of 10. **Builds on:** Part 10 task screens/pickers/create sheet, Part 11 file and offline patterns, Part 9 chart kit.

Sources read: `backend/src/modules/{projects,folders,task-lists}`, `approvals/hierarchy` (approval structure), ADR-011.
`docs/product/FEATURE_MATRIX.md` has **no Projects section** (only FT-AI-03); the backend source is the reference (MOB12-001).
Every operation below is checked against `contracts/api/openapi.json` (`tests/unit/part12/contract-part12.test.ts`, 79 tests,
76 bindings); no OpenAPI ↔ backend drift was found. Response shapes were confirmed by a probe against an isolated live API
before the schemas were written (`src/features/projects/schemas.ts`); schemas drop file storage keys / providers /
checksums and workspace-member internals.

Carried forward: no device file picker (DEC-132) or geolocation (DEC-136); no blob module for non-image/text previews (MOB9-002);
no native builds/devices (MOB3-001); browser preview launcher denied by macOS.

---

## 1. Contract matrix

Base `/api/v1`. PC = `projects.controller.ts`, FC = `folders.controller.ts`, TL = `task-lists.controller.ts`, H = `hierarchy.controller.ts`.
"Gate" = workspace capability **and** the server's per-project `currentUserPermissions` (logic.ts `canProject`).

| Method & path | Controller · DTO | Schema | Gate | Mobile entry | Offline | Verified |
| --- | --- | --- | --- | --- | --- | --- |
| GET `/workspaces/{w}/projects` | PC listProjects · ProjectListQueryDto (`quickFilter`, `sortBy`, **`sortDirection`**, `search`, `includeArchived`) | `ProjectListSchema` | `projects.read` | Portfolio | Cached snapshot | Live (+ `sortOrder` → 400) |
| POST `/workspaces/{w}/projects` | PC createProject · CreateProjectDto (+ `templateId`) | id | `projects.create` | Portfolio → New project | Online | Live |
| GET `/workspaces/{w}/projects/summary` | PC | `ProjectSummarySchema` | `projects.read` | Portfolio cards | Cached | Live |
| GET `/workspaces/{w}/project-templates` | PC → collaboration.listTemplates | `ProjectTemplatesSchema` | `projects.create` | Form → template | Online | Live |
| GET `/projects/permission-matrix` | PC | `PermissionMatrixSchema` | read | Bound (role help) | Online | Unit |
| GET `/projects/{p}` | PC getProject | `ProjectDetailSchema` (+ `currentUserPermissions`) | `projects.read` | Project detail (re-read on every open) | Cached; purged on 403/404 | Live |
| PATCH `/projects/{p}` | PC · UpdateProjectDto | id | `projects.update` + edit_project | Overview → Edit | Online | Unit |
| PATCH `/projects/{p}/access` | PC · UpdateProjectAccessDto | — | manage_settings | People → Access | Online; project re-read after | Live |
| GET `/projects/{p}/overview` · `/workload` · `/reports` · `/activity` | PC | overview / workload / reports / activity schemas | read / view_reports / `projects.activity` | Overview, Activity tab (chart kit) | Online | Live (overview) + Unit |
| GET `/projects/{p}/export` | PC exportProjectData | `ProjectExportSchema` (summary only) | `projects.export` + view_reports | Overview → Export (share text, ≤512 KB) | Online only | Unit |
| GET `/projects/{p}/impact` | PC getDeleteImpact | `ProjectImpactSchema` | delete_project | Read before delete, and again on confirm | Online | Live |
| POST/DELETE `/projects/{p}/bookmark` | PC | `{bookmarked}` | read | Star (portfolio, overview) | Online | Probe |
| POST `/projects/{p}/progress/manual` · GET `/progress/history` | PC · ManualProgressUpdateDto | id / history | edit_project | Overview → progress | Online | Probe + Unit |
| GET `/projects/{p}/eligible-assignees` | PC | `EligibleAssigneesSchema` | read | People → "Can be assigned" (task pickers use create-context `?projectId`, the same list) | Online | Live |
| GET/POST `/projects/{p}/notification-preferences` | PC | `NotificationPrefsSchema` | read | Overview → My notifications | Online | Probe |
| POST `/projects/{p}/archive` · `/restore` | PC | id | `projects.archive` / `projects.restore` + archive_project | Overview | Online | Live |
| POST `/projects/{p}/duplicate` · `/templates` | PC · DuplicateProjectDto / SaveProjectTemplateDto | id | `projects.create` / edit | Overview | Online | Probe |
| DELETE `/projects/{p}` | PC deleteProject | Ack | `projects.delete` + delete_project | Overview → Delete (impact preview; changed impact → new decision) | Online | Unit |
| GET/POST `/projects/{p}/members` · PATCH `…/members/{u}/role` · `…/permissions` · DELETE `…/members/{u}[?transferTasksToUserId]` · GET `…/members/history` | PC → collaboration | members / history | manage_members | People | Online; project re-read after | Live (add, remove with transfer) |
| GET/POST `/projects/{p}/departments` · DELETE `…/{d}` | PC | departments | manage_members | People → Departments | Online | Unit |
| GET/POST `/projects/{p}/task-groups` · POST `…/reorder` · PATCH/DELETE `…/{g}` | PC | task groups | manage_groups | Tasks tab → groups (Up/Down) | Online | Probe + Unit |
| GET/POST `/projects/{p}/milestones` · POST `…/reorder` · PATCH/DELETE `…/{m}` · POST `…/{m}/tasks` · POST/DELETE `…/{m}/dependencies[/{dep}]` | PC | `MilestonesSchema` | manage_milestones | Milestones tab | List cached; **status queued** | Live (create, assign task) + Unit |
| GET/POST `/projects/{p}/files` · GET `…/{f}/download` · PATCH/DELETE `…/{f}` · POST `…/{f}/versions` | PC (JSON + `contentBase64`, 25 MB) | `ProjectFilesSchema` | manage_files (download: view) | Files tab (versions, secure preview) | Online only | **Live: v2 uploaded and downloaded** |
| GET/POST `/projects/{p}/comments` · PATCH/DELETE `…/{c}` · POST `…/{c}/reactions` · `…/{c}/pin` · POST `…/comments/mark-read` | PC | `ProjectCommentsSchema` | read / author | Discussion tab | Cached; **posting queued** | Live (post, pin, react, unread → read, dedupe) |
| GET/POST `/projects/{p}/task-lists` · GET/PATCH/DELETE `/task-lists/{l}` · POST `…/move` · `…/reorder` | TL | `TaskListRowSchema` | `taskLists.*` + create_edit_tasks | Tasks tab | Online only | **Live: move updates both parents** |
| GET/POST `/projects/{p}/folders` · GET/PATCH/DELETE `/folders/{f}` · POST `/folders/{f}/move` | FC | `FolderSchema` | `folders.*` + create_edit_tasks | Tasks tab | Online only | Live (cycle refused) |
| GET/PUT `/projects/{p}/approval-structure` | H · ProjectApprovalStructureDto | `ApprovalStructureSchema` | `canManage` from server | People → Approval structure | Online | Probe + Unit |

## 2. What a project manager can do

- **Workspace → Projects** (new "Work" section on the Workspace home; no new tab): summary cards, search, quick filters
  (all, mine, active, overdue, starred, done, archived), sort, star, **List / Board / Timeline** (board by server status,
  timeline from server start/due dates only), New project with optional template.
- **Project detail** tabs: Overview · Tasks · Milestones · People · Files · Discussion · Activity (+ reports and workload).
- **Tasks**: folder → list → task tree from server parent/order ids; create folder/list; Up/Down reorder; "Move to…" offering
  only valid destinations (no cycles, depth ≤ 5, not the current parent, never the Inbox); after a move both parents are re-read
  and the server's answer confirms the new parent; open a list to see its tasks (Part 10 task screens) and add a task into it;
  task groups with Up/Down, archive, delete.
- **Milestones**: create, Up/Down, status (complete-anyway when the server refuses for open tasks), dependencies, add tasks, delete.
- **People**: members (add, role, custom permissions, remove with task hand-over, history), departments, access (visibility,
  assignment policy), project-specific eligible assignees, approval structure roles.
- **Files**: versions grouped, open any version securely (image/text in-app), describe, delete; upload/new version when a picker exists.
- **Discussion**: pins, reactions, @mentions, edit/delete own, unread markers then mark-read, offline queue.
- **Lifecycle**: archive, restore, duplicate, save as template, export (share), delete after impact preview.
- **Links**: `atmp://projects`, `atmp://projects/{id}`, `…/{id}/milestones|files|discussion` (and `https://app.atmp.io/workspaces/{w}/…`), gated like every tenant link.

## 3. Access and offline

| Case | Behaviour |
| --- | --- |
| Opening a project (tap or link) | Memory cache dropped first; GET `/projects/{id}` always asked. 403/404 → "You no longer have access" and this project's saved snapshots (`project:`, `project-milestones:`, `project-comments:`) are deleted. |
| Access / role / member events | `project.access.changed`, `project.role.changed`, `project.member.added` force a fresh detail read before restricted tabs render again. |
| Offline | Portfolio, summary, project detail, milestones and discussion show the last answer, labelled stale. |
| Queued writes | Only **project comments** and **milestone status** (DEC-141). Replay reads first: an identical comment already posted → done; milestone changed by someone else since → conflict, never overwritten; 403 (revoked) → failed. |
| Online only | Structure (folders, lists, groups, moves, reorders), files, members, access, lifecycle, export. |

## 4. Realtime (verified against emitters)

`project.created`, `project.status.changed`, `project.completed`, `project.member.added`, `project.role.changed`,
`project.access.changed`, `project.comment.created`, `project.comment.mention` (resourceType `project`, resourceId = projectId,
comment events carry `commentId`) and `milestone.completed` (resourceType `milestone`, `data.projectId`). The screen joins
`project:{id}`; events only invalidate REST reads; the discussion merges by comment id, so a duplicate socket event cannot
duplicate an entry.

## 5. Checks (from `mobile-frontend/`, after the final code edit)

| Check | Result |
| --- | --- |
| `npm run typecheck` | 0 errors in `src/`; 7 pre-existing in Part 8 / Part 4 test fixtures (unchanged). |
| `npm run lint` | 0 errors in `src/` and new tests; 16 pre-existing in `tests/unit/tasks/schemas.test.ts` (unchanged). |
| `npm test` | 38 suites passed, 5 skipped (live suites without credentials); **684 passed**, 33 skipped. Unit 12: 2 suites, **107 tests** (contract 79, projects 28). |
| API / permission drift | OK / OK (230 keys) |
| Release JS bundles | iOS **3,245,781 B**, Android **3,254,312 B**, exit 0 |
| Native / devices / browser preview | Not run (MOB3-001; preview launcher denied) |
| Live `tests/integration/live-part12.test.ts` | **7/7** on isolated DB `task_management_mobile12_test` (API :4310), owner + invited member (fictitious numbers). |

Live journey: create from portfolio (templates read, `sortOrder` refused with 400 / `sortDirection` accepted) → private project
hidden from the member → member added and sees it with member permissions → assignment policy `PROJECT_MEMBERS_ONLY` reflected
in eligible assignees → milestone, two folders, list, task in list, task assigned to milestone → **list moved: gone from the old
folder, present in the new one, server answer names the new parent** → folder-into-itself refused → discussion post with mention,
pin, reaction, unread → mark-read → **two answers merged: one entry** → **file v1 + v2 uploaded, v2 downloaded as `text/plain`
with v2 content** → archive → restore → impact counts → **member removed (tasks handed to owner) → GET project and comments 403/404**.

## 6. Blockers and prerequisites

MOB12-001…007 in `.ai/KNOWN_ISSUES.md` §31. Device file upload for project files needs the PROPOSED picker (DEC-132); the base64
reader (`readPickedFileBase64`) is unit-tested only for the size refusal. Native projects/toolchain (MOB3-001).
