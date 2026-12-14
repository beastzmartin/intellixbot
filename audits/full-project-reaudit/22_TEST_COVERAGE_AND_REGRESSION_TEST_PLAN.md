# 22 — Test Coverage and Regression Test Plan

> **Audit Scope**: Verification of existing automated tests across `backend/`, `web-frontend/`, and `mobile-frontend/`, identification of blind spots and skipped suites, and the mandatory regression test plan required prior to release (`§33` / `§35` / `§36 Q15`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`

---

## 1. Executed Test & Static Check Ledger (Observed Directly)

| Target | Command Executed | Outcome | Exact Numbers / Failures / Skips Observed | Blind Spots & Notes |
|---|---|---|---|---|
| **Backend Schema** | `npx prisma validate` | **PASS** | `exit 0` (`398` models valid) | Schema syntax valid; does not test DB index perf or cascade behavior |
| **Backend `tsc` (default heap)** | `npx tsc --noEmit` | **FAIL (OOM)** | V8 heap out of memory (`exit 134`) | Fails without `NODE_OPTIONS=--max-old-space-size=3072` |
| **Backend `tsc` (3072MB heap)** | `NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit` & `-p tsconfig.build.json` | **PASS** | `0` errors (`BUILD_TSC_EXIT:0`, `ALL_TSC_EXIT:0`) | Requires increased memory flag locally & in Docker (`Dockerfile:27`) |
| **Backend Unit Suites** | `NODE_OPTIONS=--max-old-space-size=3072 npx jest --testPathPattern=test/unit --passWithNoTests --maxWorkers=3` | **PASS** | **`105` suites passed (`105` total), `1,217` tests passed (`1,217` total), `0` failed, `0` skipped** (`748.562s`) | Force-exited worker due to open handles/timers (`--detectOpenHandles` needed); relies heavily on mocks & `DevFallbackStore` |
| **Backend Integration** | `NODE_OPTIONS=--max-old-space-size=3072 npm run test:integration -- --passWithNoTests --runInBand` | **PASS** | **`7` suites passed (`7` total), `33` tests passed (`33` total), `0` failed, `0` skipped** (`676.799s`) | Exercises service specs cleanly (`auth`, `organizations`, `invitations`, `health`, `workspaces`, `session`, `projects-tasks`), mostly mocked/local without live multi-tenant PG cluster stress |
| **Backend E2E / Live DB / Lint** | `test:e2e`, `npm run lint` | **NOT EXECUTED** | Not run in read-only audit | Live multi-container E2E HTTP suite against real PG+Redis not verified |
| **Web Unit Tests** | `cd web-frontend && npm test` | **PASS** | **`317` passed, `0` failed, `0` skipped across `70` suites** (`5001.9ms`) | Unit/helper mocks pass; does not execute full browser E2E flows (`PHX-035` 401 undetected) |
| **Web TypeScript** | `cd web-frontend && npx tsc --noEmit` | **FAIL** | **`10` TS2307 errors across `5` files** | Missing `@opennextjs/cloudflare` (`open-next.config.ts:4`) + stale `.next*`/`private/tmp` typegen files |
| **Mobile Drift & Static Checks** | `check:permissions-drift`, `check:api-drift`, `npm run typecheck`, `swiftc -parse`, `node -c` | **PASS** | `320` permissions aligned; OpenAPI synced; `0` TS errors; Swift & Expo plugin syntax clean | Validates static contracts, not native runtime execution |
| **Mobile Jest Suites** | `cd mobile-frontend && npm test` | **PASS WITH SKIPS** | **`90` suites passed (`12` skipped), `90` of `102` total; `1,383` tests passed (`72` skipped), `1,455` total** (`24.802s`) | **`12` suites (`72` tests) skipped**; runs in Node Jest with mocked native bridge (`0` real Android/iOS runtime verification) |
| **Mobile ESLint** | `cd mobile-frontend && npx eslint src tests` | **FAIL** | **`890` problems (`2` errors, `888` warnings)** | `import/order` errors in `AttendanceHomeScreen.tsx:66` & `attendance-security.test.ts:4` |
| **Mobile Physical Device Builds** | Gradle APK / Xcode IPA | **NOT EXECUTED** | `0` native binary builds run | Blocked by `PROPOSED` native SDKs (`PHX-036`) |

---

## 2. Why Existing Tests Missed Current Critical Bugs

1. **Extensive Mocking & In-Memory Fallbacks (`DevFallbackStore`)**: Backend unit & integration tests mock Prisma or fall back to `DevFallbackStore`, missing PostgreSQL `@@unique` collisions (`PHX-024`), `onDelete: Cascade` deletions (`PHX-033`), and missing composite indexes (`PHX-033`).
2. **Isolation of Service Calls from Real Security Matrices**: Tests checked individual service read policies (e.g., `dashboards-authorization.unit.spec.ts`), missing aggregator paths (`DepartmentsService` `PHX-003`, `WorkloadService` `PHX-004`, `duplicateTask` `PHX-001`, `task-read-policy` direct subtask IDs `PHX-002`, and `updateTask` disabling proof fields `PHX-021`).
3. **Config/Environment Unit Gaps**: No test asserted that `@nestjs/throttler` TTL (`PHX-012`) operates in milliseconds (`60000`) rather than `60` ms, or that missing `NODE_ENV` fails closed (`PHX-018`).
4. **Silent Skips & Missing CI Matrix (`PHX-034`, `PHX-038`)**: CI omitted `web-frontend` (`10` TS errors), `mobile-frontend` (`2` ESLint errors, `12` skipped Jest suites), and real PostgreSQL/Redis containers.

---

## 3. Mandatory Pre-Release Regression Test Suite (§36 Q15)

| Test Category | Target Defect IDs | Required Concrete Test Cases |
|---|---|---|
| **Multi-Tenant & Cross-Project IDOR Suite (Live PG)** | `PHX-001`, `PHX-002`, `PHX-003`, `PHX-004`, `PHX-006`, `PHX-007` | Synthetic Tenant A & Tenant B tests: `duplicateTask` foreign `targetTaskListId` `403/404`; direct subtask ID inside `PRIVATE` parent `403`; dept/workload excludes `PRIVATE`/`RESTRICTED`; global search hides `projectId: null` & internal attachments from `EXTERNAL_CLIENT`; all task foreign keys validate `workspaceId` |
| **RBAC, Role Escalation & Seat Quota Suite** | `PHX-013`, `PHX-014`, `PHX-015`, `PHX-016`, `PHX-017`, `PHX-019` | `EXTERNAL_CLIENT` restricted-scope tests; `actorRank === 0` escalation tests; org perm cache invalidation timing tests; capped-seat `reactivateMember` & `convertGuestToMember` rejection tests; parallel OTP resend race test; OAuth missing-nonce rejection test |
| **Task Governance, Checklists & Client Approvals** | `PHX-009`, `PHX-010`, `PHX-020`, `PHX-021`, `PHX-022`, `PHX-023` | Assignee `403` attempting to disable `requiresCompletionProof`/`Location`/`ClientApproval`; `duplicateTask` triggers `approvalGate.created`/`assign`; concurrent `client-portal.decideApproval` replay returns `409`; checklist proof rejects non-assignee when `!requiresApproval`; `listReviewQueue` `TEAM` boundary test; time-entry post-approval `409`; `PERSONAL` template owner check |
| **HRMS & Payroll Real-DB Suite** | `PHX-005`, `PHX-024`, `PHX-025`, `PHX-026`, `PHX-027`, `PHX-028`, `PHX-033` | 2nd / off-cycle / post-reversal payroll run in same `periodKey` finishes with distinct `payslipNumber` (no `P2002`); retro & reversal SoD `403` on self-approval; concurrent expense approval single-winner test; `Employee`/`Workspace` hard delete blocked by `onDelete: Restrict`; careers portal returns `404` for suspended workspaces; Float -> Decimal parity math assertions |
| **Security, CSV, SSRF, WhatsApp & Infra Chaos** | `PHX-008`, `PHX-011`, `PHX-012`, `PHX-018`, `PHX-029`, `PHX-030`, `PHX-031`, `PHX-032`, `PHX-039` | Throttle blocks request N+1 within 60s window; `exportActivity` CSV neutralizes `=+\-@\t\r` formulas; WhatsApp `STOP` isolated between `+1...1234567890` and `+91...1234567890`; `guardedFetch` two-phase DNS rebinding test; disabled module skips `AutomationRuntimeService`; Redis reconnect after container restart; `/health/ready` returns 503 when PG/Redis stopped |
| **Web E2E & Build Matrix** | `PHX-035`, `PHX-037` | `npx tsc --noEmit` exits `0`; Playwright E2E clicking Adjustment CSV Export & Import Template download returning `200` CSV (no `401` and zero `alert()` popups) |
| **Mobile CI & Physical Hardware Protocol** | `PHX-036`, `PHX-038` | `npx eslint src tests` exits `0`; `0` skipped Jest suites; signed APK/IPA build + Android/iOS device matrix verifying Push delivery, QR scan, Background GPS survival, and Offline replay sync |
