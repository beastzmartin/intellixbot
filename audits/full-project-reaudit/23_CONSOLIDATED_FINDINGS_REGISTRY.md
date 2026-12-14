# 23 — Consolidated Findings Registry

> **Deduplication Policy**: Every unique technical/security/product defect observed across Reports `03`–`22` is mapped to a single canonical `PHX-###` ID.  
> **Machine-Readable Exports**: [findings-registry.json](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/findings-registry.json) | [findings-registry.csv](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/findings-registry.csv)  
> **Total Canonical Findings**: **`39`** (`10` P0 Critical, `21` P1 High, `8` P2 Medium, `0` standalone P3).

---

## Summary Counts by Severity

| Severity | Count | Key Themes |
|---|---|---|
| **P0 — Critical** | **10** | Cross-workspace `duplicateTask`, Subtask private leak, Department/Workload private leaks, 60 ms throttle collapse, Task proof/approval bypass, Payroll `P2002` crash, Payroll retro/reversal SoD bypass, Expense/Benefit `decideLinkedApproval` bypass & race |
| **P1 — High** | **21** | HR doc write scope, unvalidated task FKs, Search null-project/internal attachment leak, Activity CSV PII+formula injection, Time entry scope/immutability, Personal template ownership, Role/Org cache & rank/delegation bugs, `EXTERNAL_CLIENT` scope omission, Seat limit bypass, Auth resend/OAuth nonce, `NODE_ENV` dev default, Client portal replay, Checklist assignee/team scope, Recruitment/Exit/Careers portal bugs, WA `slice(-10)` opt-out collision, Redis 3-retry quit, DB `Cascade` + `787` unindexed FKs, Infra/CI/healthcheck gaps, Web CSV `401`, Mobile native blockers & iOS `'APNS'` mismatch |
| **P2 — Medium** | **8** | Shared Google quota, `RESTRICTED` project list/detail + permanent creator, `16` Float attendance/HRMS columns & orphan location retention, SSRF DNS TOCTOU + MCP CORS, AI float math & disabled-module automations, Web dep/Cloudflare 10 TS errors + `TaskDetailDrawer` alerts, Non-RFC errors/Slack claim/40+ nav/mobile lint/skipped suites, Private report shareToken bypass |

---

## Master Registry Table

| ID | Sev | Module | Platform | Finding Title | Report Ref | Status |
|---|---|---|---|---|---|---|
| **PHX-001** | **P0** | Tasks | Backend | `duplicateTask` accepts foreign `targetTaskListId` across workspaces (`tasks.service.ts:5649-5685`) | `04`, `06` | Open (New) |
| **PHX-002** | **P0** | Tasks | Backend | `assertTaskReadable` omits parentTask check on direct subtask ID access (`task-read-policy.helper.ts:234-240,264-305`) | `03`, `04`, `06` | Partially Fixed |
| **PHX-003** | **P0** | Departments | Backend | `getDepartmentTasks` & `getDepartmentReports` leak private/restricted project tasks (`1223-1365`) | `03`, `04`, `13` | Not Fixed |
| **PHX-004** | **P0** | Workload | Backend | `workload` aggregates tasks from `PRIVATE`/`RESTRICTED` projects without project visibility check (`28-56,183-217`) | `03`, `04`, `13` | Not Fixed |
| **PHX-005** | **P1** | HR Employees | Backend | `uploadEmployeeDocument` & `deleteEmployeeDocument` omit `getVisibleEmployeeIdsForScope` (`513-539,565-588`) | `03`, `04`, `08` | Partially Fixed |
| **PHX-006** | **P1** | Tasks / Settings | Backend | Unvalidated foreign relation IDs across task mutations and task settings (`tasks.service.ts`, `task-settings.service.ts`) | `03`, `04`, `06` | Partially Fixed |
| **PHX-007** | **P1** | Search | Backend | `searchWorkspace` leaks `projectId: null` lists and internal task attachments (`570-580,672-685`) | `03`, `04`, `13` | Partially Fixed |
| **PHX-008** | **P1** | Activity Feed | Backend | `exportActivity` omits PII export permission, includes phone/email, lacks CSV formula neutralization (`952-1023,1055`) | `04`, `13` | Open (New) |
| **PHX-009** | **P1** | Time Tracking | Backend | `listTaskTimeEntries` lacks full scope filtering and entries remain editable post-approval (`655-657,801-832,928-941`) | `03`, `06`, `07` | Partially Fixed |
| **PHX-010** | **P1** | Task Templates | Backend | `deleteTaskTemplate` lacks creator check for `PERSONAL` templates (`707-722`) | `03`, `06` | Not Fixed |
| **PHX-011** | **P2** | Location Intel | Backend | Global cross-tenant Google Maps quota counter allows noisy-neighbor DoS (`157-163`) | `03`, `09` | Not Fixed |
| **PHX-012** | **P0** | Rate Limiting | Backend | Global throttle TTL configured as `60` ms instead of `60000` ms (`app.config.ts:17`, `.env.example:18`) | `05`, `10`, `11`, `15` | Open (New) |
| **PHX-013** | **P1** | RBAC & Roles | Backend | Reset role permission flaw, `actorRank === 0` skip, org delegation scope, missing org cache eviction | `03`, `05` | Partially Fixed |
| **PHX-014** | **P1** | RBAC Scope | Backend | `EXTERNAL_CLIENT` omitted from restricted-scope enforcement (`restricted-scope.service.ts:4,29-42`) | `05` | Open (New) |
| **PHX-015** | **P1** | Workspaces / Billing | Backend | `reactivateMember` bypasses seat limit on `SUSPENDED`; `convertGuestToMember` skips owner/seat/override guards | `03`, `05`, `14` | Partially Fixed |
| **PHX-016** | **P1** | Orgs & Invites | Backend | Missing org cache eviction, suspended org check, and active invite role overwrite (`organizations`/`invitations`) | `03`, `05` | Partially Fixed |
| **PHX-017** | **P1** | Auth | Backend | OTP resend race condition (`challenge.service.ts:260-276`) & optional Google OAuth nonce (`google-oauth.service.ts:267-269`) | `05` | Open (New) |
| **PHX-018** | **P1** | Config & Security | Backend | `NODE_ENV` defaults to `development`, relaxing env validation, `secret-box`, SSRF guard, and platform admin checks | `05`, `12`, `21` | Open (New) |
| **PHX-019** | **P2** | Projects | Backend | `RESTRICTED` project list/detail visibility mismatch + permanent unrevokable `createdBy` override (`622-634,724-753`) | `03`, `06` | Partially Fixed |
| **PHX-020** | **P0** | Tasks & Approvals | Backend | `duplicateTask` bypasses `approvalGate.created`/`assign` & drops subtasks/proofs; non-atomic creation hold (`1099-1237,5660-5785`) | `03`, `06` | Not Fixed |
| **PHX-021** | **P0** | Tasks & Governance | Backend | Assignee can turn off `requiresCompletionProof`, `requiresLocationVerification`, `requiresClientApproval` via `updateTask` (`3620-3669`) | `06`, `09` | Open (New) |
| **PHX-022** | **P1** | Client Portal | Backend | `decideApproval` omits terminal status lock (`PENDING`), allowing replayable client sign-offs (`799-839`) | `06` | Open (New) |
| **PHX-023** | **P1** | Checklists | Backend | `submitItemProof` skips `assignedUserId` check when `!requiresApproval`; `listReviewQueue` omits team scope (`1730-1744,2559-2566`) | `03`, `06` | Partially Fixed |
| **PHX-024** | **P0** | HRMS Payroll | Backend/DB | `HrmsPayslip @@unique([workspaceId, payslipNumber])` collides (`P2002`) on 2nd/off-cycle/post-reversal run (`2032`) | `08`, `15` | Open (New) |
| **PHX-025** | **P0** | HRMS Payroll | Backend | Retro adjustment & reversal allow preparer (`HRMS_PAYROLL_PREPARE`) self-approval/auto-finalize without SoD (`2421-2705`) | `08`, `14` | Open (New) |
| **PHX-026** | **P0** | HRMS Expenses/Perf | Backend | Expenses, benefits, and performance bypass `decideLinkedApproval`, swallow submit errors, and race (`AUD-03`/`05`/`06`) | `03`, `08`, `14` | Not Fixed |
| **PHX-027** | **P1** | HRMS Recruit/Exit | Backend | Requisition/offer/exit lack SoD, transition guards & scope; public careers exposes non-`ACTIVE` workspaces | `03`, `08` | Partially Fixed |
| **PHX-028** | **P2** | Attendance/HRMS/Loc | Backend/DB | `16` `Float` attendance/leave/retro columns cause precision drift; `LocationRetentionService:69` misses orphan `LocationPoint`s | `03`, `07`, `08`, `09` | Not Fixed |
| **PHX-029** | **P1** | WhatsApp | Backend | `applyInbound` STOP/START matches by `endsWith: from.slice(-10)` (`776-778`) + 3 split webhook controllers | `11` | Open (New) |
| **PHX-030** | **P2** | Network / MCP | Backend | `guardedFetch` omits IP pinning (DNS-rebinding TOCTOU) (`net-guard.ts:160-176`) & `McpServerController` unconstrained CORS | `12` | Open (New) |
| **PHX-031** | **P2** | AI & Automations | Backend | AI nano billing converts via `::float8`/`* 1e9`; `AutomationRuntimeService` (`208-305`) executes rules for disabled modules | `10`, `12`, `14` | Open (New) |
| **PHX-032** | **P1** | Redis | Backend | `RedisService` (`28-33`) stops reconnecting permanently after 3 retries in production (`AUD-07`) | `03`, `15`, `21` | Not Fixed |
| **PHX-033** | **P1** | Database Schema | PostgreSQL | `onDelete: Cascade` on payroll/audit/AI ledgers + `787` FK `*Id` columns lacking leading `@@index`/`@@unique` | `08`, `14`, `15` | Open (New) |
| **PHX-034** | **P1** | Infra & CI/CD | DevOps | `Dockerfile:62` checks `/live` not `/ready`; `deploy-backend.sh` lacks rollback; single-VPS SPOF; CI skips Web/Mobile/DB/Redis | `03`, `15`, `21` | Not Fixed |
| **PHX-035** | **P1** | Web Attendance | Web UI | `AdjustmentLedgerPanel:51` & `ImportWizardPanel:161` use `localStorage.getItem('token')` (empty) -> `401` on export/import downloads | `07`, `16` | Open (New) |
| **PHX-036** | **P1** | Mobile Native | Mobile/Backend | Android FCM & QR ML Kit `PROPOSED`; iOS Swift emits `'APNS'` rejected (`APNS_DIRECT_NOT_SUPPORTED`); 0 real device builds | `03`, `07`, `09`, `17` | Not Fixed |
| **PHX-037** | **P2** | Web Platform | Web UI | Web Next 14 vs 16 skew + missing `@opennextjs/cloudflare` (`10` TS errors), dead `api-client.ts`, `3,787`L `TaskDetailDrawer` w/ `6` `alert()`, dual engines | `13`, `14`, `16`, `19` | Open (New) |
| **PHX-038** | **P2** | Governance/UX/Lint | All | Non-RFC-7807 errors (`AUD-10`), false Slack claim (`featureParityRegistry:331`), `40+` nav items, 2 Mobile ESLint errors, 12 skipped suites | `03`, `17`, `19` | Not Fixed |
| **PHX-039** | **P2** | Reports | Backend | `getSharedReportByToken` omits `visibility === 'PRIVATE'` check (`524-537,571-596`) | `04`, `13` | Open (New) |
