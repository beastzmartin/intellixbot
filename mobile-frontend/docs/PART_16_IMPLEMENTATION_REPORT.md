# Part 16 (repo unit 16) — People Administration

**Date:** 2026-12-04 · **Branch:** `feat/mobile-app` (uncommitted) · **App folder:** `~/Documents/Task Management System ` (trailing space)
**Delivery stage:** new Part 5 of 10, second half. **Builds on:** Part 3 directory, Part 8 invitations, unit 15 activation.

Sources read: `backend/src/modules/{workspaces (members), people, invitations, teams, departments, approvals/hierarchy}`,
`people.constants.ts` (account presets), `rbac/constants/permissions.constant.ts` (`ALL_WORKSPACE_MODULES`).
Every operation is checked against `contracts/api/openapi.json` (`tests/unit/part16/contract-part16.test.ts`, 49 bindings).
Shapes were confirmed on an isolated live API first. Schemas drop share tokens, token hashes, provider ids and inviter phone numbers.

## 1. Id discipline

The server mixes ids, so every binding in `features/people/api.ts` names the one it takes, and a contract test checks the parameter names:

| Id | Meaning | Routes |
| --- | --- | --- |
| `memberId` | workspace membership (`PersonRow.id`) | `members/{memberId}/*`, `people/{memberId}/*`, `people/accounts/{memberId}/*` |
| `userId` | account (`PersonRow.userId`) | `members/{userId}/reporting`, `departments/{d}/members/{userId}[/role]`, team add body |
| `teamMemberId` | TeamMember row | `teams/{t}/members/{teamMemberId}[/role]` |

The live test asserts a created person's `memberId ≠ userId`, and that department members are listed by `userId`.

## 2. Contract matrix

| Method & path | Capability (backend check) | Mobile entry | Verified |
| --- | --- | --- | --- |
| GET `/workspaces/{w}/members` | — | Bound only (the directory uses `/people`) | Contract |
| PATCH/DELETE `…/members/{memberId}` · PATCH `…/role` · POST `…/bulk` · `…/{suspend,reactivate,deactivate,convert-guest}` · GET `…/impact` · PUT `…/module-access` | `people.edit/role/suspend/deactivate/remove/impact/moduleAccess` | Person → Administration | Live (impact, suspend, reactivate) + probe (bulk, role, deactivate, remove) |
| GET `…/people/presets` · POST `…/check-identity` · `…/accounts` · `…/accounts/bulk` | `people.add` (`invitation.create`) | Directory → Add people | Live (identity, create, idempotent repeat, bulk dry run) |
| POST `…/accounts/{memberId}/{activate,resend}` · PATCH `…/contact` | `people.edit` / `people.resendActivation` / `people.editPending` | Pending person → Activation actions | Probe + Unit |
| PUT `…/people/{memberId}/{departments,projects}` · PATCH `…/access` · POST `…/password-reset-request` | `people.departments` / `people.edit` | Person → Departments, Projects, Sign-in access, Ask to reset password | Live (departments) + probe |
| POST `…/invitations/bulk` · `…/import-csv` · PATCH `/invitations/{id}` · POST `…/{retry,extend}` · GET `/invitations/token/{token}` | `invitations.*`, `people.import` | Add people (several / CSV), Sent invitations → Manage, invite links | Live |
| POST/GET `/organizations/{o}/invitations` | `invitations.organization` (settled by the read, MOB3-004) | Directory → Organization invitations | Contract + Unit (QA workspaces have no organization) |
| POST `/teams/{t}/{archive,restore}` · POST `…/members` · DELETE/PATCH `…/members/{teamMemberId}[/role]` | `teams.*` (organization) | Team → Team administration | Contract + Unit (MOB16-003) |
| GET `…/departments/summary-stats` · POST `/departments/{d}/{archive,restore,manager}` · DELETE/PATCH `…/members/{userId}[/role]` · GET `…/{tasks,reports,activity}` · GET/PUT `…/structure` | `departments.*`, `hierarchy.manage` | Department → Administration, People / Tasks / Reports / Activity, Positions | Live (structure via org chart) + probe |
| GET `/workspaces/{w}/org-chart` · GET/PUT `…/members/{userId}/reporting` | `hierarchy.read`, `hierarchy.person`, `hierarchy.manage` | Directory → Org chart; Person → Reporting line | Live |

Skipped: `PATCH /invitations/{id}/delivery-status` (provider callback). A test fails if it gets bound.

## 3. What an administrator can do

- **Add one person**: check the contact → create an account (preset from the server, only presets the admin may grant) or invite an existing account → send the activation on WhatsApp/email, or **share the link through the system share sheet** (never shown or stored). A retried tap reuses the same idempotency key (live: second call → `ALREADY_PROCESSED`).
- **Add several**: one line per person, local checks per line (duplicates, bad contacts, 100-row cap), a server **dry run**, then create.
- **CSV import**: picker (when available) or paste; preview mirrors the server's reader (header names, no quoted fields), only valid rows are sent.
- **Per member**: change role, departments (role + primary), direct projects (inherited ones untouched), sign-in methods and access end date, module access, reporting line and designation, password-reset request; suspend / deactivate / remove **after an impact preview that must name the same member** (optional hand-over of open tasks and projects); reactivate. Pending accounts: resend (WhatsApp / email / share), activate now, change contact.
- **Invitations**: edit, extend, retry delivery (shares the reissued link), revoke; invitation link preview.
- **Departments**: archive/restore, make manager, change member role, remove member, approval positions, tasks / reports / activity.
- **Teams**: archive/restore, add member, leader/member, remove.
- **Org chart**: collapsible department tree (expand/collapse all, open a department) and a flat list that spells out each person's department and manager (the accessible alternative).
- After every change, the person, people lists, departments and org chart are re-read. If the change touched the signed-in account, the workspace scope is revalidated. Any 403 also revalidates (access changed mid-session).

## 4. Access, gates and offline

| Case | Behaviour |
| --- | --- |
| Limited role | `memberActions` offers nothing without grants; Directory hides Add people / Org chart. Live: a fresh EMPLOYEE's capabilities (from the server's own `effectivePermissions`) are denied for `people.add/edit/suspend`, `hierarchy.read`, `directory.people`, and the server answers 403 for presets, impact and org chart. |
| Owner / yourself | No role, status or module-access changes offered (the server refuses too). |
| Pending states | `DRAFT`, `PENDING_VERIFICATION`, `ACTIVATION_EXPIRED` get activation actions only. `EXPIRED` (access ran out) gets access/deactivate, not reactivate. The live run found `PENDING_VERIFICATION`, which the first version missed. |
| Mid-session change | Live: member reads projects (200) → admin suspends after the impact preview → member's next read is refused → admin reactivates → member reads again (200). |
| Offline | Every administrative and credential write is online only (no outbox kind added). Reads use the existing memory cache. |

## 5. Checks (shared gate; see the unit 15 report for the full table)

`npm test` **836 passed** (unit 16: 2 suites, **71 tests**); typecheck/lint baseline unchanged; drift OK; bundles iOS 3,437,137 B /
Android 3,445,687 B. Live `tests/integration/live-part16.test.ts` **6/6** on `task_management_mobile15_test` with separate admin and
member sessions: identity → create → **activate (preview, code, accept with the one-off token, normal sign-in)** → limited-role
denials → department assigned (department lists the account id) → org chart and reporting → **impact → suspend → member denied →
reactivate → member allowed** → invitation edit / extend / retry / preview / revoke (old link 404, reissued link shows REVOKED) →
CSV import and bulk dry run.

## 6. Handoff to workspace and role administration (new Part 6, repo units 17–18)

- **Reuse**: `features/people/api.ts` style (named ids, `dto<T>()` for the generator's nullable-string artefact), `components/forms.tsx`, `afterMemberChange()` (cache drop + scope revalidation), `peopleError()`.
- **Roles**: unit 16 only changes a member's role to an existing assignable role (`GET /workspaces/{w}/roles`). Role editing, duplication, reset, permission overrides and effective permissions belong to unit 17. `PUT …/permission-overrides` and `GET …/effective-permissions` are not bound yet.
- **Module access**: the per-member switch list uses `ALL_WORKSPACE_MODULES` minus billing/integrations; workspace-level module toggles and the module-impact preview are unit 17.
- **Organization**: organization capabilities are still settled by the read (MOB3-004); teams and organization invitations follow that rule. Organization member management (`/organizations/{o}/members/*`) is unit 17.
- **Open items**: MOB16-001…004 (`.ai/KNOWN_ISSUES.md` §33).
