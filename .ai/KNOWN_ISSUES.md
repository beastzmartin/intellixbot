## 62. Automation Studio Part 4 — advanced builder and lifecycle (2026-12-05)

- **AUTO-ADV-001** (`INFO`): the worst-case run cost adds alternative (exclusive) branches together, so it can overstate a run and refuse a budget that would in fact always suffice. Conservative by design (DEC-240); refine with per-branch maxima if owners hit it.
- **AUTO-ADV-002** (`INFO`): versions published before Part 4 keep their stored hash (old formula); history/compare recompute with the semantic hash, so a stored hash and `semanticHash` may differ for old rows.
- **AUTO-ADV-003** (`OPEN`): mobile has read-only helpers (`basicEditBlockers`, `outlineDefinition`) but no Studio screens; a later mobile part should render them and keep advanced graphs read-only.
- **AUTO-ADV-004** (`OPEN`): the canvas has no multi-select, copy/paste or edge re-routing; edges are drawn bottom-to-top curves and can cross steps in dense graphs ("Arrange" helps).
- **AUTO-ADV-005** (`INFO`): `next dev` adds its dist dir to `web-frontend/tsconfig.json` `include`; revert it after an isolated preview (done for this part).
- **AUTO-ADV-007** (`FIXED`): lease recovery reset a step to READY before closing the dead worker's attempts, so a worker claiming it in between had its new attempt marked ABANDONED (seen once in the runtime suite); now one atomic statement.
- **AUTO-ADV-008** (`INFO`, pre-existing): `saas-platform.e2e-spec.ts` suspension test uses jest's default 5 s timeout and can time out when the machine is loaded; passes alone.
- **AUTO-ADV-006** (`OPEN`, carried): `next build` still blocked by pre-existing `src/app/notifications/page.tsx` errors (AUTO-UI-003; HRMS payroll errors no longer reproduce on this branch: 11 errors, all in that file).

## 61. Automation Studio Part 3 — dashboard and simple builder (2026-12-05)

- **AUTO-UI-001** (`DEFERRED`, Part 5): no "task becomes overdue" trigger exists (`task.overdue` is only a reminder notification); the journey uses "Status changed" + "due date before now".
- **AUTO-UI-002** (`DEFERRED`, Part 7): no starter-template catalog for automations; the builder offers none.
- **AUTO-UI-003** (`OPEN`, pre-existing on this branch): web `src/app/notifications/page.tsx` (syntax) and `src/app/hrms/payroll/*`, `components/hrms/PayrollSubNav.tsx` (33 type errors) block `next build`; automation files type-check clean.
- **AUTO-UI-004** (`INFO`): no built-in role reads automations without managing them; a read-only viewer is a custom role (tests create "Automation reader").
- **AUTO-UI-005** (`INFO`): `npm run openapi:export` with `TS_NODE_TRANSPILE_ONLY=true` drops the `channel` path parameter of two platform notification routes; those two entries were restored from HEAD.
- **AUTO-UI-006** (`OPEN`): rule search/filter pages in memory over at most 2000 rules per workspace; move module/owner filtering into SQL if workspaces grow past that.

## 60. Automation Studio Part 2 — runtime and wallet holds (2026-12-05)

- **AUTO-RT-001** (`PROPOSED`, owner): DEC-230 Central Wallet contract needs owner approval; until then only sandbox chargeability policies exist (tests) and no production paid capability is available.
- **AUTO-RT-002** (`OPEN`): `MeteringService.record` → `WalletsService.charge` (WhatsApp, report exports, `automation_runs` when a rate is active) and admin adjustments do not respect holds; they can take money a hold counted on, and a later commit then returns `INSUFFICIENT_AT_COMMIT` (step billing REVIEW). Route those through `CentralWalletService` in Part 6.
- **AUTO-RT-003** (`INFO`): "two workers" are two worker ids with separate connections in one process; not exercised as two OS processes.
- **AUTO-RT-004** (`OPEN`): no for-each iteration yet (`iteration_key` always empty); fan-out is parallel edges (≤ 10).
- **AUTO-RT-005** (`OPEN`, pre-existing): funds notices use `usage.limit_approaching`, whose template renders "Usage Alert:  at %" with the variables `MeteringService.notifyOwner` passes.
- **AUTO-RT-006** (`OPEN`, pre-existing): `billing.*` permissions are gated by the workspace's explicit `enabledModules` list; when it lacks `billing` (as in the test fixture) even the owner is denied billing.view/manage.
- **AUTO-RT-007** (`INFO`, pre-existing): `WalletsService.open` inserts `updated_at = now()`, stored in the session time zone (not UTC). Raw SQL in the runtime passes UTC explicitly (a JS Date parameter is shifted by the session zone; found and fixed in Part 2).
- **AUTO-RT-008** (`OPEN`): no web/mobile screens for drafts, publishing or runs yet (types regenerated only); classic engine issues AUTO-002…005 unchanged.
- **AUTO-RT-009** (`INFO`): loading `backend/.env` with `-r dotenv/config` for unit runs sets `NODE_ENV=development` and breaks `tasks.service.spec.ts`; use it only for E2E runs.

## 57. HRMS Part 03 — Payroll & Compensation Engine (2026-12-05)

- **PAY-001** (`INFO` — deferred verification): Live signed-in web browser walkthrough across `/hrms/payroll/*`, native mobile device walkthrough (`HrmsPayslipsScreen`, `HrmsExpensesScreen`), and live PostgreSQL HTTP E2E specs exercising the full payroll run lifecycle (`DRAFT -> CALCULATED -> PENDING_APPROVAL -> APPROVED -> LOCKED -> FINALIZED -> REVERSED`) and PDF binary downloads have not yet been executed. All domain math, statutory calculators, verification gate, maker-checker, RBAC isolation, web route guards, and mobile capability/schema contracts are verified by automated unit tests (`54/54` backend, `204/204` web, `4/4` mobile).
- **PAY-002** (`DEPLOYMENT`): Migration `20261228000000_hrms_payroll_compensation` is verified on disposable PostgreSQL 16 DB `task_management_hrms_test` (all 46 migrations clean); run `npx prisma migrate deploy` against `task_management_dev` before starting local dev servers.
- **PAY-003** (`INTENTIONAL` / `PROPOSED`): Live banking salary disbursement is intentionally disabled; only sanitized bank transfer advice CSV exports and manual UTR payment reconciliation are supported until a separately configured, authorized banking integration is approved (DEC-220).
- **PAY-004** (`MOBILE`): Mobile receipt binary upload and direct PDF payslip download/share remain follow-ups pending approved native document/file-sharing modules (DEC-132 / MOB9-002); mobile currently supports masked/revealed published payslip breakdowns, expense claim submission/approval, and active loan balance tracking.

## 56. Automation Studio Part 1 — foundation (2026-12-05)

- **AUTO-BLK-001** (`BLOCKED`, dependency: owner-approved Central Wallet Architecture): no document found; wallet charges usage after the work (`MeteringService.record` → `WalletsService.charge`, `INSUFFICIENT` only logged), no reservations, no reconciliation job, `usage_rates.currency` never compared with wallet currency, AI credits are a separate ledger (USD nanos). All `PER_USE` automation capabilities stay `UNAVAILABLE`; WhatsApp channel refused for automations (DEC-215).
- **AUTO-BLK-002** (`BLOCKED`): the Automation Studio pack's Part 5 domain list is not in the repo; the fallback domain list was audited instead.
- **AUTO-002** (`OPEN`, owner Part 3): `AutomationsService.handleDomainEvent` drops every event for the same task + trigger within 1.5 s (`recentExecutions`), including distinct events such as two quick status changes. Not changed in Part 1 because emitters were not all verified; the Studio worker dedups by `execution_key`.
- **AUTO-003** (`OPEN`, owner Part 3): the automation outbox handler catches rule errors, so failed rules are recorded (execution + `automation.failed`) but never retried by the outbox.
- **AUTO-004** (`OPEN`): `ASSIGN_USER` `ROUND_ROBIN` is least-open-tasks selection, not rotation, and `pg_advisory_xact_lock` errors are swallowed.
- **AUTO-005** (`OPEN`, owner Part 3): trigger `options` (e.g. `toStatus`) are stored but never evaluated by the classic engine.
- **AUTO-006** (`OPEN`, owner Part 2): web `/automations` form is basic (free-text status value, round robin without department picker, simulation needs a task picker); the API client now uses the real routes and payload shape.
- **AUTO-007** (`INFO`): the backfill (`AutomationFoundationService.backfillDefinitions`) has no CLI script yet; run it from a Nest context. Rules it lists in `withIssues` keep running unchanged on the classic engine.
- **Environment**: during verification another session's in-progress `notification-event-registry.ts:1355/1374` (`'WORKSPACE_OWNERS'`) temporarily broke `tsc`/ts-jest for 38 suites; it was fixed by that session before the final run (`tsc` 0, all suites re-run). Web `src/app/notifications/page.tsx` (another session) still has JSX syntax errors; web type check was run excluding it.

## 55. Organizational Hierarchy Remediation — Prompt 7 Notes (2026-12-05)

- **Mobile Pre-existing ESLint Style Warnings & Unrelated File Errors**: `npx tsc --noEmit` now passes with **0 errors**, and all Prompt 7 changes introduce zero new ESLint issues; pre-existing ESLint `import/order` and `@typescript-eslint/explicit-function-return-type` findings remain untouched on lines owned by earlier sessions (`TenantNavigator.tsx` lines 10/42–44 location imports, `tracking-engine.test.ts`).
- **Live Mobile Suites (`12 skipped`)**: All **59/59** mocked/offline mobile suites (**1,044 tests**) pass after the final edit; the **12** live-backend suites (**72 tests**) remain skipped when executed standalone without a running backend test server (`Prompt 8` covers live integration verification).
- **Web ESLint**: `web-frontend/` still has no ESLint script configured (`npm run typecheck` **0** errors and `npm test` **35/35 suites, 198/198 PASS**).

## 54. Organizational Hierarchy Remediation — Prompt 6 Notes (2026-12-05)

- **Legacy v1 Approvals Retirement Blocker (`HIER-029`)**: `ApprovalRulesService.inventoryLegacy` exposes exact workspace counts (`legacyWorkflows`, `legacyRules`, `pendingV1TaskRequests`, `activeV1IdeaRequests`, `historicalV1TaskRequests`, `safeToRetireV1`). Because `NotificationRecipientService` still maintains an `engineVersion < 2` workflow-stage fallback, `IDEA` checkpoints still execute on v1 workflows, and historical closed `engineVersion = 1` rows exist until migrated/archived, `safeToRetireV1` intentionally remains `false` so v1 compatibility cannot be dropped silently mid-flight.
- **`approvals.e2e-spec.ts` line 900 (`403` vs `409`) & `tasks-postgres.e2e-spec.ts` line 285**: Unchanged from Prompt 4/5 (`approvals` **53/54** with both legacy-carryover tests PASS; `tasks-postgres` **8/9** with unrelated Auth `PHONE_REGISTRATION_ONLY` at line 285).
- **Deployment reminder (`task_management_dev`)**: Migrations `20261223000000_hierarchy_graph_constraints` (Prompt 5) and `20261224000000_team_workspace_unification` (Prompt 6) are deployed on `_test` DBs (`task_management_test`, `task_management_hierarchy_test`, `task_management_ai_test`); run `npx prisma migrate deploy` against `task_management_dev` before starting local dev servers.

## 53. Location Intelligence — Google Maps (2026-12-05)

- **LIG-001** Google rendering with a real key is not verified (no key provided). Verified in the browser with a deliberately invalid key on the disposable DB: the browser key is handed out only when Google is the map, Google's script loads, the refusal switches every map on the page to the basic map with a message, Google search and estimated routes are hidden after the failure, and the workspace kill switch stops all Google loading (`map-config` returns no key). Unit-tested: key never includes server/mobile keys, Places/Routes gating, daily caps, route caching and exclusion from totals. Between a Google map appearing and Google refusing a key (a few seconds) the place search can show briefly.
- **LIG-002** The existing Google Maps integration connection test (`platform-integrations.service.ts`) calls `maps.googleapis.com/directions/v2:computeRoutes`; the Routes API host is `routes.googleapis.com`. Not changed here (not this module's file); Location Intelligence uses the correct host.
- **LIG-003** Part 01 task location picker keeps its own canvas and public Nominatim search; Google Places there would need a Google map in that picker (terms).
- **LIG-004** Raw reading dots on the Google map are thinned to about 1500 per view; the timeline still lists every reading.
- **LIG-005** Mobile has no map; `react-native-maps` and Static Maps are PROPOSED (DEC-200).
- **LIG-006** Map loads are counted when `map-config` hands out the key (one per page open), not per tile; Google's own console is the billing source of truth.

## 51. Location Intelligence & Workforce Tracking (2026-12-05)

- **LI-001** Real background tracking is not possible: no native module (`AtmpLocation.startUpdates` PROPOSED, DEC-192); the app records only in the foreground and reports `BACKGROUND_UNAVAILABLE`.
- **LI-002** PostGIS, time partitioning, MapLibre and a routing provider are PROPOSED (DEC-191); reports are computed on read (31-day dashboard, 92-day export, 20k readings per person per request; larger ranges are refused or marked truncated).
- **LI-003** The QA walkthrough ran on the 08:43 backend build; the later fix that stops counting `BUFFERED` readings as "flagged" is unit-tested but not seen in the browser (the shared backend tree did not compile at the time because of another session's in-progress files).
- **LI-004** No estimated routes: gaps are drawn as dashed "no data" connectors only.
- **LI-005** Geofence events are evaluated only for readings newer than the person's last processed reading; readings arriving out of order (second device) are stored and shown in history but do not create entry/exit events.
- **LI-006** Mobile has no map, playback or reports (web only); the team list on mobile is status-only.
- **LI-007** The live-signal throttle is per server instance (no Redis coordination).
- **LI-008** Battery level is not reported by the app (no battery API without a native module); fields exist and the UI shows "Not reported".
- **LI-009** Super Admin page not walked through in the browser (needs a platform admin grant); its API is exercised only for "normal users are refused".
- **LI-010** Part 01's saved-location search calls the public `nominatim.openstreetmap.org` directly from the browser (pre-existing); the platform geocoding setting here does not cover it yet.



## 50. HRMS Part 02 Workforce Management (2026-12-05)
- **Live HTTP/PG E2E & Interactive Walkthrough Deferred**: Part 02 workforce unit tests (25/25 backend, 198/198 web, 3/3 mobile), typechecks, OpenAPI export, and mobile drift checks are verified; live authenticated browser/mobile walkthroughs and HTTP-level PG integration tests for the new workforce endpoints have not yet been executed against running servers.
- **Concurrent Dirty Tree Errors Outside HRMS Scope**: Unrelated pre-existing/concurrent-session TypeScript errors exist in `backend/` (`AuthorizationService` callers and `tasks.service.ts:2624`) and `web-frontend/src/app/notifications/page.tsx`. Those files were left untouched.
- **Dev Database Migration**: `20261224000000_hrms_workforce_management` was deployed and verified on `task_management_hrms_test`; run `npx prisma migrate deploy` against `task_management_dev` before starting local backend dev servers.

## 49. Independent HRMS Module (2026-12-05)

- **HRMS-001** (`OPEN`) Live signed-in browser walkthrough of `/hrms`, `/hrms/directory`, `/hrms/employees/[employeeId]`, `/hrms/org-chart`, `/hrms/documents`, `/hrms/settings`, and Super Admin `HRMS after expiry` setting has not yet been executed (light/dark, 375px & desktop).
- **HRMS-002** (`OPEN`) Native iOS/Android runtime check for mobile HRMS screens (`HrmsHomeScreen`, `HrmsDirectoryScreen`, `HrmsEmployeeProfileScreen`, `HrmsOrgChartScreen`, `HrmsDocumentsScreen`) is pending native project setup; mobile document file upload/binary download relies on the pending document-picker / blob native modules (DEC-132 / MOB9-002).
- **HRMS-003** (`OPEN`) Dedicated PostgreSQL HTTP E2E spec for `/workspaces/:workspaceId/hrms/*` endpoints (checkout → entitlement unlock → employee/doc CRUD → expiry policy) is not yet written; migration deployment & zero schema drift were verified on `task_management_hrms_test` and core business logic is covered by `backend/test/unit/hrms.spec.ts` (13/13), `web-frontend/tests/unit/hrms.test.ts` (4/4), and `mobile-frontend/tests/unit/hrms.test.ts` (3/3).
- **HRMS-004** (`INFO`) Full `backend/` `tsc` currently reports 20 unrelated errors in `AuthorizationService` callers and `tasks.service.ts:2624` from concurrent uncommitted edits in other sessions; all HRMS and HRMS-touched files compile with 0 errors.

## 48. Unified billing (2026-12-05)

- **BILL-001** (`OPEN`) Mobile billing is read-only (no checkout, payment proof, seats or details) pending the owner's store-billing decision (Part 22).
- **BILL-002** (`OPEN`) Mobile cannot save invoice/receipt PDFs (binary download is MOB9-002); it lists them and points to the web.
- **BILL-003** (`OPEN`) Not built in this pass: new billing notification events (low wallet balance, seat exhaustion — existing `billing.*`, `subscription.expiring`, `ai.credits_low` remain); Super Admin console changes (existing billing, plans, modules, verifications, AI pages were reused unchanged); grandfathering/effective-date display for price changes beyond what the modular engine already snapshots.
- **BILL-004** (`INFO`) Workspace AI invoice downloads now need `billing.invoices.download` or `billing.manage` (was `billing.view`); the data migration grants the new key wherever `billing.view` was granted.

## 48. Organizational Hierarchy Remediation — Prompt 4 Notes (2026-12-05)

- **`approvals.e2e-spec.ts` line 900 (`403` vs `409`)**: After enforcing `assertTaskReadable(..., TASK_ASSIGN)` and `TASK_ASSIGN` `TEAM` scope in `TasksService.assignUsers`, `mia` (`MANAGER` with `TEAM` scope in department `Delivery`) receives `403` when attempting `POST /tasks/${id}/assignees` with `{ userIds: [u.evan.id] }` because `id` was created by `owner` (`departmentId: null`) assigned to `emma`, and `evan` is neither a direct report nor in `mia`'s department. Additionally, tests at lines 683 & 692 hit Jest 60s timeouts during sequential multi-suite load on the 8 GB host; `continues after a server stopped between approval and completion` (line 703) now **PASSES** via `resolveCompletedTaskView`.
- **`tasks-postgres.e2e-spec.ts` line 285 (unrelated pre-existing failure)**: 8/9 task/bulk/assignment/completion cases pass; line 285 (`creates new accounts from a mobile number only`) fails because `AuthService.registrationRequired` returns `registrationToken` / `VERIFY_PHONE_OTP` rather than rejecting with `PHONE_REGISTRATION_ONLY`.
- **`ai-task-creator.e2e-spec.ts` environment/contention note**: `task_management_ai_test` needed `prisma migrate deploy` (all 39 migrations now deployed); subsequent full-file re-run hit 180s `beforeAll` timeout while an unrelated concurrent `billing-permissions-postgres.e2e-spec.ts` run contended on CPU/swap on the 8 GB host (AI draft validation & MCP parity are covered live on PG in `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` 3/3 PASS).

## 52. Organizational Hierarchy Remediation — Prompt 5 Notes (2026-12-05)

- **Shared fixture raw Prisma department seed drift**: `backend/test/fixtures/hierarchy-rbac.fixture.ts` populates `Employee.departmentId` without matching `WorkspaceMembership.departmentId` / `DepartmentMember` rows for 4 baseline actors, which `GET /workspaces/:wsId/hierarchy/consistency-report` accurately reports (`invalidDepartmentRefs: 4`) while a freshly API-provisioned workspace reports `healthy: true` (`0` anomalies across all 7 categories).
- **Default `PUBLIC` project visibility for `MANAGER` (`teamAccess.projects.leads = 'ASSIGNED'`)**: `ProjectAccessService.seesAssignedOnly` intentionally restricts `MANAGER` (`leads`) to `PUBLIC` projects they created, participate in, manage a linked department for, or hold explicit `ProjectMember` rows on — even when `TASK_READ` is `TEAM` scope — preserving project-boundary isolation unless the manager is a member of that project or has a direct task/department link.
- **Prompt 4 `tasks.service.ts` / `AuthorizationService` restoration**: An external concurrent file overwrite briefly degraded `AuthorizationService` and truncated `tasks.service.ts` (`HRMS-004` above); both files were cleanly reconstructed from `HEAD` + session Prompt 1–5 edits and verified (`npx tsc --noEmit` 0 errors, 56/56 unit suites, 7/7 integration suites, `tasks-postgres` 8/9, `approvals` 53/54, and 7/7 core PG E2E suites).
- **Deployment reminder (`task_management_dev`)**: Migration `20261223000000_hierarchy_graph_constraints` is deployed on `_test` DBs (`task_management_test`, `task_management_hierarchy_test`, `task_management_ai_test`); run `prisma migrate deploy` against `task_management_dev` before booting local dev API servers.
