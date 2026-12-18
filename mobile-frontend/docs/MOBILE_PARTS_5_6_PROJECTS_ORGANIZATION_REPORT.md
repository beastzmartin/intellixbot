# Mobile Parts 5 & 6 — Projects, Organizations, Departments, Teams & People

Date: 2026-12-18 (after Mobile Parts 1–4 and the Web workload-confirmation follow-up). Uncommitted, not
pushed, not deployed, **not run on any device** (no Android SDK, Xcode or CocoaPods; preview blocked by
macOS folder access).

## Follow-up done first: Web workload confirmation (DEC-457)

`tasksApi.updateTask`, `replaceTask` and `assignUsers` now go through `withWorkloadConfirmation`: a
CONFIRM workload policy answer (`WORKLOAD_CONFIRMATION_REQUIRED`) asks the person once and resends with
`overrideOverloadWarning: true`; task edits that change assignees send `false` first, so the Web edit
bypass noted in Parts 3 & 4 is closed. BLOCK is never overridable. Files:
`web-frontend/src/lib/tasks/workload-confirmation.ts` (new), `web-frontend/src/lib/api/tasks.api.ts`,
test `web-frontend/tests/unit/workload-confirmation.test.ts` (3/3). Web typecheck 0; Web suite 372/373
(the failure is the pre-existing `phx024-payroll-payslips` filename test, unrelated).

## Audit findings re-checked (stale)

The audit says native folder UI, organization, department and team interfaces are missing. Current
source already has: project Structure tab (folders, nested folders, task lists, move, create/rename),
Milestones tab (create, edit, reorder, dependencies, milestone tasks), People, Files, Discussion,
Activity/Reports tabs, project create/edit sheet with templates, project board and timeline views;
Directory with People / Departments / Teams segments, department and team detail screens, department and
team admin panels (archive/restore, members, roles, manager), org chart, add people, workspace and
organization invitations, person admin panel. Folder authorization (`SEC-01`), task-list authorization
(`SEC-02`) and department analytics privacy (`SEC-03/04`) were fixed in Part 2 with PostgreSQL tests.

## Part 5 — Projects

| Area | Status |
| --- | --- |
| Directory: All, Mine, Active, Overdue, Starred, Done, Archived | working |
| Managed by me, Recently viewed, Client, Internal, On hold | **added** (server quick filters / status) |
| List, board, timeline views; summary KPIs; star | working |
| Page size | **fixed**: explicit limit 100 and a "first 100 shown" notice (was silently capped) |
| Create/edit (name, key, description, dates, priority, visibility, template) | working |
| Folders, nested folders, task lists, move | working (server enforces SEC-01/02) |
| Milestones + dependencies; timeline | working |
| People (members, roles), files, discussion, activity | working |
| Project workload tab | Web only (mobile links to Workload) |
| Duplicate / save as template / export | Web only |
| Archive / restore | working; delete per server policy |
| Portfolio health | uses server summary; no new authoritative health status invented |

Not changed: the Projects list still renders all rows of a page in one scroll view rather than a
virtualized list (fine at ≤100 rows; worth changing with real pagination).

## Part 6 — Organization, departments, teams, people

### Added
- **Organization hub** (More → People → Organization): profile and counts, visible workspaces, members
  with search and paging, suspend / reactivate / remove with confirmations (online only, server
  re-checks; owner protected), shortcuts to Departments, Teams, Org chart and Invitations. Shown only in
  organization workspaces; hidden once the server has refused `organization.read`. Role changes,
  ownership transfer, workspace creation and organization settings stay on Web.

### Bug fixed (backend privacy)
- `GET /organizations/:id` returned the owner's **phone number** to anyone with `organization.read`
  (ordinary members). Removed from that response (owner id, name, avatar remain). Web does not read it
  there. PostgreSQL test added. The members endpoint still includes phone numbers (it needs
  `organization.members.read`); the mobile schema drops them before display.

### Verified, not changed
Departments directory and detail, department membership and manager assignment, teams directory and
detail with members and roles, org chart, people directory and person profile, invitations with seat and
phone-verification rules (server-side). Team-manager scope: covered by the existing Part 2 PostgreSQL
suite (OWN/TEAM/DEPARTMENT scopes); not re-tested in this pass.

## Shared backend changes
| Change | Compatibility |
| --- | --- |
| `OrganizationsService.getOrganization` no longer selects `owner.phoneNumber` | narrower response; no known consumer |

## Tests
| Suite | Result |
| --- | --- |
| Backend PG `mobile-p56-organization-privacy-postgres` (new) | 2/2 |
| Mobile `mobile-p56-projects-organization.test.tsx` (new) | 6/6 |
| Web `workload-confirmation.test.ts` (new) | 3/3 |
| Mobile full suite | 101 suites, 1,473 tests passed, 0 failed |
| Mobile tsc / ESLint errors; backend tsc | 0 / 0; 0 |
| Android / iOS builds, devices | not run |

## Remaining
1. Device QA of project and organization screens.
2. Real pagination (offset) for projects, virtualized list.
3. Project duplication/template/export and project workload on mobile.
4. Organization role changes and ownership transfer on mobile (needs the org role catalogue endpoint).
5. Members endpoint: consider dropping phone numbers server-side too (check Web admin use first).
