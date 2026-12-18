# 03 — Business Flow Map (End-to-End Verification)

> **Project**: Intellix.Bot — Project Phoenix Phase 01  
> **Branch / Revision**: `fix/bugs-and-misc-improvements` @ `47d2774edf20eac70ac8e0eb294bf5f87c11ed49` (+ uncommitted Phase 02 remediation tree)  
> **Verification Date**: `2026-12-14`

---

## 1. Workflow A — Task Creation (and Sibling Creation Entry Points)

### Authoritative Execution Path

```mermaid
flowchart TD
    UI["Web / Mobile / Integration Client"] --> CTRL["TasksController (POST /workspaces/:wsId/tasks | /tasks/unified)"]
    CTRL --> AUTH["JwtAuthGuard -> CurrentUser + Active WorkspaceMembership"]
    AUTH --> RBAC["AuthorizationService + ProjectAccessService\n(TASK_CREATE, project membership, destination list validation)"]
    RBAC --> TX["Prisma $transaction inside TasksService.writeNewWork"]
    TX --> ASSIGN["assertCanAssignTaskTargets + ApprovalGateService.created/assign(..., tx)"]
    ASSIGN --> HOLD["Persist Task + Subtasks + approvalHold + ApprovalRequest atomically"]
    HOLD --> POST["Post-Commit: Checklists, Dependencies, Recurrence Rules\n(tasks.service.ts:1197-1259 — non-atomic tail gap PHX-N02)"]
    POST --> SIDE["After Release/Commit: Audit Log -> Outbox -> Notifications & Realtime"]
```

### Step-by-Step Trace & Findings

| Stage | Current Observed Behavior | Evidence Location | Status / Findings |
|---|---|---|---|
| **UI -> API Client** | Web uses `tasks.api.ts` -> `apiClient` (in-memory bearer token); Mobile uses typed API wrappers + offline `syncEngine` | `web-frontend/src/lib/api/tasks.api.ts`; `mobile-frontend/src/api/` | Verified |
| **Controller & Guards** | `TasksController` routes enforce `JwtAuthGuard` + active workspace membership resolution | `backend/src/modules/tasks/` | Verified |
| **RBAC & Destination List** | `TasksService` validates `TASK_CREATE`, project access (`ProjectAccessService`), assignee eligibility (`assertCanAssignTaskTargets`), and foreign/list/project coherence (`assertTaskReferencesInWorkspace`) | `tasks.service.ts`; `task-reference-policy.helper.ts` | **`PHX-001` & `PHX-006` FIXED** (`task-684` `26/26` PASS) |
| **Transaction & Approval Hold** | `writeNewWork` wraps task creation, subtasks (from `47d2774`), `approvalHold`, `ApprovalRequest`, and initial assignment holds atomically in `$transaction` with `ApprovalGateService.created(..., tx)`. Held assignees stay off until approved; notifications held until release | `tasks.service.ts:1099-1259`; `PHOENIX_06_TASK_LIFECYCLE_RESULTS.md` | **`PHX-020` FIXED** (`task-661` `18/18` PASS) |
| **Post-Commit Sub-Operations (`PHX-N02`)** | Inline `checklists`, `dependencies`, and `recurrenceRule` creation run sequentially after transaction commit (`lines 1197-1259`). Early release does not happen, **but** an error leaves the parent task without those sub-items | `backend/src/modules/tasks/services/tasks.service.ts:1197-1259` | **Open Low/Medium Residual (`PHX-N02`)** |

### Sibling Creation Entry Points Comparison

| Entry Point | Service / Method | Shares `writeNewWork` / Approval Gates? | Observed Divergence / Risk |
|---|---|---|---|
| **Ordinary Task Creation** | `TasksService.createTask` | Yes (`writeNewWork` + `ApprovalGateService.created`) | Post-commit checklist/dependency/recurrence block (`PHX-N02`) |
| **Task Duplication** | `TasksService.duplicateTask` | **Yes (fixed in `47d2774+M`)** — validates destination `targetTaskListId` (`PHX-001`), copies structure/subtasks/rules (never proofs), applies `ApprovalGateService` (`PHX-020`) | Verified by `task-684` (`6` PHX-001 tests PASS) & `task-661` (`18/18` PASS) |
| **Subtask Creation** | `TasksService.createSubtask` | Inherits parent project visibility (`PHX-002`) & enforces approval rules (`PHX-020`) | Verified (`task-684` `4/4` depth 1-4 tests PASS) |
| **Unified Add Task** | `TaskUnifiedService` (`task-unified.service.ts`) | Routes directly into `TasksService.createTask` / `createSubtask` / `createProjectTask` | Aligned |
| **Recurring Task Occurrence** | `TasksService.generateNextRecurrenceOccurrence` | **Intentional divergence**: creates next occurrence directly without `ApprovalGate` | Approved as intentional by Owner (`DEC` 2026-12-14, `PHOENIX_06` line 72) |
| **AI Task Creator** | `AiTaskCreatorService` (`ai-task-creator.service.ts:760-860`) | Calls `TasksService.createTask` / `assignUsers` and `assertCanAssignTaskTargets` | Aligned on task checks; AI billing uses nano-float (`PHX-031`) |
| **WhatsApp-Generated Tasks** | `WhatsAppAssistantDraftingService` (`1050-1150`) | Calls `TasksService.createTask` as resolved verified member | Identity resolution relies on policy + webhook paths (`PHX-029`) |
| **Automation Studio Actions** | `AutomationActionsService` (`130-230`) | Executes as rule creator via `TasksService.createTask` / `updateTask` | **Gap**: `AutomationRuntimeService` still runs active rules even when target workspace module is disabled (`PHX-031`) |
| **MCP Server Tool** | `McpServerService` (`create_task`, `380-467`) | Delegates to `TasksService.createTask` as bearer-token user | CORS header on `/mcp` permissive when `CORS_ALLOWED_ORIGINS` unset (`PHX-030`) |

---

## 2. Workflow B — Attendance CSV Export & Import Template Download

```mermaid
flowchart LR
    UI["Attendance Ops Panels\n(AdjustmentLedgerPanel / ImportWizardPanel)"] --> API["hrApi.exportAdjustmentLedgerCsv\nhrApi.downloadAttendanceImportTemplate"]
    API --> CLIENT["apiDownloadBlob + triggerBrowserBlobDownload\n(in-memory Bearer + refresh retry)"]
    CLIENT --> CTRL["AttendanceOperationsController\n(GET attendance/adjustments/export\nGET attendance/import/template)"]
    CTRL --> SVC["AttendanceOperationsService"]
    SVC --> SAN["toCsvString + sanitizeSpreadsheetCell\n(Formula Injection Escaped)"]
    SAN --> HDR["Blob Download Response Headers"]
```

### Detailed Inspection

| Path | Frontend Origin | Auth Client Transport | Backend Permission & Scope | CSV / Export Guards | Current Verification Status |
|---|---|---|---|---|---|
| **Adjustment Ledger CSV Export** | `AdjustmentLedgerPanel.tsx:50-57` -> `hrApi.exportAdjustmentLedgerCsv` | Uses `apiDownloadBlob` (`client.ts`), **zero** `localStorage.getItem('token')` remaining (`grep` confirmed 0 matches across `web-frontend/src/`) | `AttendanceOperationsController:490` -> `AttendanceOperationsService:4526` uses `resolveScopeOrFallback(..., ATTENDANCE_VIEW)` | Caps export at `limit: '300'`; escapes formulas via `toCsvString` / `sanitizeSpreadsheetCell` | **`PHX-035` FIXED IN SOURCE** (Unit-tested auth helper; lacks dedicated Playwright export check; uses `ATTENDANCE_VIEW` rather than granular `ATTENDANCE_EXPORT`) |
| **Import Template Download (`.csv`/`.xlsx`)** | `ImportWizardPanel.tsx:160-215` -> `hrApi.downloadAttendanceImportTemplate(wsId, 'xlsx'|'csv')` | Uses `apiDownloadBlob` + `triggerBrowserBlobDownload` | `AttendanceOperationsController:131` -> `AttendanceOperationsService:1967` uses `resolveEditorScope` (`ATTENDANCE_MANAGE`) | Generates header-only CSV or XLSX template cleanly | **`PHX-035` FIXED IN SOURCE** |

---

## 3. Workflow C — WhatsApp Inbound Message & Webhook Paths

```mermaid
flowchart TD
    EXT["Meta WhatsApp Cloud / IntellixAPI Webhook"] --> R1["1. POST/GET integrations/webhooks/whatsapp\n(WhatsAppInboundController — HMAC + echo)"]
    EXT --> R2["2. POST/GET integrations/webhooks/whatsapp/platform/:key\n(WhatsAppInboundController — URL key)"]
    EXT --> R3["3. POST/GET integrations-hub/webhooks/whatsapp/:id\n(IntegrationCallbacksController)"]
    EXT --> R4["4. POST/GET webhooks/notifications/whatsapp\n(NotificationWebhooksController)"]
    R1 & R2 --> INB["WhatsAppInboundService -> whatsapp_inbound_events dedup\n-> WhatsAppInboundWorkerService (setInterval) -> DraftingService -> TasksService"]
    R3 --> CLOUD["WhatsAppCloudService.applyInbound\n(STOP/START matches endsWith: from.slice(-10) PHX-029!)"]
    R4 --> NW["NotificationWebhookService\n(matches endsWith: fromDigits.slice(-8) PHX-029!)"]
```

### Registered Callback Inventory (3 Controllers / 4 Paths)

| Route Path | Owning Controller & Method | Authenticity Verification | Tenant / Identity Resolution | Deduplication & Side Effects | Current Status / Findings |
|---|---|---|---|---|---|
| `GET/POST /api/v1/integrations/webhooks/whatsapp` | `WhatsAppInboundController` (`integrations-hub`) | Shared secrets hashed via `secretsMatch` & HMAC hex validated (`hmacSha256Matches`, NCC-X1/X2/X3 fixed) | `WhatsAppIdentityService` full E.164 normalization (`whatsapp-identity.service.ts:44-48`) + workspace conversation state (Redis) | `whatsapp_inbound_events` table deduplication (`20270119000000_whatsapp_inbound_events`); queued to `WhatsAppInboundWorkerService` | **PARTIAL**: Worker uses in-process `setInterval` (`PHX-032` Redis quit bug breaks session state on >3 retries) |
| `GET/POST /api/v1/integrations/webhooks/whatsapp/platform/:key` | `WhatsAppInboundController` (`integrations-hub`) | Path key lookup (`:key`) | Platform-managed WA connection -> workspace routing -> `WhatsAppIdentityService` | Same `whatsapp_inbound_events` queue | Same worker/Redis dependency |
| `GET/POST /api/v1/integrations-hub/webhooks/whatsapp/:id` | `IntegrationCallbacksController` -> `WhatsAppCloudService` | Per-connection `appSecret` HMAC SHA-256 (`hmacSha256Matches`) | Workspace connection `:id`, **BUT** `applyInbound` (`whatsapp-cloud.service.ts:776-778`) matches STOP/START using `endsWith: from.slice(-10)` | Updates `IntegrationMessageLog` & `NotificationConsent` (`OPTED_OUT`/`OPTED_IN`) | **UNFIXED (`PHX-029`)**: Country-code suffix collision spoofs consent across countries |
| `GET/POST /api/v1/webhooks/notifications/whatsapp` | `NotificationWebhooksController` (`notifications`) | Webhook signature verification (`hmacSha256Matches`) | `NotificationWebhookService` (`line 212`) matches member using `fromDigits.slice(-8)` | Delivery status receipts & opt-out suppression | **UNFIXED (`PHX-029`)**: Even narrower 8-digit suffix collision |

---

## 4. Workflow D — Payroll Run Finalization & Payslip Publication

```mermaid
flowchart TD
    ATT["AttendanceMonthlySummary + HrmsLeaveRequest + Approved Expenses/Loans"] --> PREP["HrmsPayrollRunsService.calculateRun\n(Decimal math via payroll-calculator.ts)"]
    PREP --> APP["Approve Run -> Ready for Finalization"]
    APP --> FIN["HrmsPayrollRunsService.finalizeRun\nSeals encrypted JSON breakdown"]
    FIN --> PS["Generates payslipNumber = PS-YYYYMM-employeeCode\n(hrms-payroll-runs.service.ts:2037-2038)"]
    PS --> ERR["2nd / Off-Cycle / Post-Reversal Run in Same Month:\nCRASHES Prisma P2002 (PHX-024 OPEN P0)"]
    FIN --> PUB["publishRunPayslips (POST .../runs/:runId/publish-payslips)\nOutbox: hrms.payslip.published -> Email / In-App / Push"]
    PUB --> SELF["MyWorkplaceController -> MyWorkplaceService / HrmsPayrollPdfService\nEmployee-scoped PDF/detail download"]
```

### Authoritative Verification Notes on Payroll & Financial Governance

1. **Payslip Unique Constraint Collision (`PHX-024`, P0 — REPRODUCED LIVE)**: `HrmsPayrollRunsService.finalizeRun` (`hrms-payroll-runs.service.ts:2037-2038`) constructs ``payslipNumber = `PS-${run.periodKey.replace('-', '')}-${item.employee.employeeCode}` `` against `HrmsPayslip @@unique([workspaceId, payslipNumber])`. Reproducing in `probe_phoenix.js` finalized Run #1 (`PR-202612-001`) and crashed Run #2 (`PR-202612-002`) with **`P2002`**.
2. **Retro Adjustment & Run Reversal Maker-Checker Bypass (`PHX-025`, P0 — REPRODUCED LIVE)**: `decideRetroAdjustment` (`2421-2466`) accepts `PermissionKey.HRMS_PAYROLL_PREPARE` and lacks any `createdById !== actorId` check; `probe_phoenix.js` proved a custom `PREP_ONLY` user self-approved their own retro pay adjustment (`{ status: 'APPROVED', createdById: true, approvedById: true }`). `reverseRun` and `reverseRetroAdjustment` similarly lack independent checker separation of duties.
3. **Expense Claim, Loan/Advance & Appraisal Governance Bypass (`PHX-026`, P0 — REPRODUCED LIVE)**:
   - `createExpenseClaim` (`hrms-expenses-benefits.service.ts:374-376`), `createLoanOrAdvance` (`629-631`), and `submitRecommendation` (`hrms-performance.service.ts:646-648`) swallow `approvalEngine.submit` errors (`catch { // Direct approval fallback }`).
   - `decideExpenseClaim`, `decideLoanOrAdvance`, and `decideRecommendation` never invoke `decideLinkedApproval` — in `probe_phoenix.js`, approving an expense claim while its linked `ApprovalRequest` was `PENDING` set `expenseStatus: 'APPROVED'` while `linkedApprovalStatusAfter` stayed `'PENDING'`.
   - `reconcileLoanApproval` (`hrms-expenses-benefits.service.ts:696-714`) checks `loan.status !== 'PENDING_APPROVAL'` outside `$transaction`, letting parallel `APPROVED` and `REJECTED` calls race cleanly (`loanFinal: 'ACTIVE'`, `repaymentCount: 2`, racing caller returned `'REJECTED'`).
4. **Cascade Deletions (`PHX-033`, P1)**: `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, and `HrmsAuditLog` carry `onDelete: Cascade` in `schema.prisma`.
