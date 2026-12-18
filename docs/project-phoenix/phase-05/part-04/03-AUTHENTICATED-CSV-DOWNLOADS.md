# Phase 05 · Part 04 — 03: Authenticated Attendance CSV Downloads (`PHX-035`)

**Branch / Base Revision:** `fix/bugs-and-misc-improvements` @ `2401b66` (+ uncommitted Phase 02–05 working tree)  
**Finding Covered:** `PHX-035 · P1` (Adjustment Ledger CSV Export & Import Template CSV Download)

---

## 1. Before-State vs Implemented Architecture

- **Historical Defect:** Both `AdjustmentLedgerPanel.tsx` (`localStorage.getItem('token')`) and `ImportWizardPanel.tsx` previously risked stale/absent browser storage token reads instead of sharing the app's in-memory `accessToken`, cookie refresh lifecycle, workspace abort epochs, and binary error protection.
- **Implemented Corrections:**
  1. **Shared Authenticated Binary Client ([`web-frontend/src/lib/api/client.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/client.ts)):**
     - `apiDownloadBlob` attaches only the in-memory `accessToken` + `credentials: 'include'`, registers requests with per-workspace `AbortController` sets, discards late completions on mid-flight workspace switch (`workspaceEpoch` mismatch -> `REQUEST_ABORTED`), performs single-flight `401 -> refreshAccessToken() -> single retry` without duplicate downloads, and rejects `HTTP 200` `text/html` / `application/json` proxy error responses (`INVALID_BINARY_RESPONSE`).
     - `parseContentDispositionFilename` strips directory traversal and control characters safely; `triggerBrowserBlobDownload` defers `URL.revokeObjectURL` (`1000 ms`) and cleans up the hidden DOM anchor.
  2. **API & UI Controls ([`hr.api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/hr.api.ts), [`AdjustmentLedgerPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/attendance/operations/AdjustmentLedgerPanel.tsx), [`ImportWizardPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/attendance/operations/ImportWizardPanel.tsx), [`operations/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/operations/page.tsx)):**
     - Added `employeeId`, `from`, and `to` filters alongside `source` on `AdjustmentLedgerPanel`, forwarded `{ signal }`, guarded rapid double-clicks with `exportingRef` / `downloadingRef`, aborted in-flight downloads on unmount or workspace switch, and suppressed fake error alerts on intentional cancellation (`isRequestAborted`).
  3. **Backend Precision & `PHX-008` CSV Safety ([`attendance-operations.domain.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-operations.domain.ts), [`attendance-operations.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-operations.service.ts)):**
     - Preserved signed finite numeric cells (e.g. `-0.125`, `-60`) in `sanitizeSpreadsheetCell` while neutralizing string formula payloads (`PHX-008`), and appended `workMinutesDelta` and `payableUnitsDelta` columns to `exportAdjustmentsCsv`.

---

## 2. Real Headless Chromium Verification Results (`BROWSER-01` .. `BROWSER-10`)

Executed live against Nest backend (`127.0.0.1:4331`, PG16 `task_management_phx05_test`) + Next.js (`127.0.0.1:3331`) via `/Users/muzammil/.gemini/antigravity/brain/19f59493-fe8d-4483-a2e4-3add901f5160/scratch/phx035_browser_verify.mjs` (**exit `0`, `38s`**):

| Case | Scenario | Actor / Context | HTTP / Refresh | Filename / UI State | Download Count | Observed Header / First Row / Result |
|---|---|---|---|---|---|---|
| **BROWSER-01** | Adjustment Ledger filtered Export CSV | Owner/HR, Workspace A (`emp1`, `2026-12-01..2026-12-10`, `MANUAL`) | `200` | `attendance-adjustments-2026-12-15.csv` | `1` | **PASS** — `13` cols ending `workMinutesDelta,payableUnitsDelta`; `1` row (`PHX35-EMP1`, `120`, `0.25`); `0` `EMP2`/`WsB` leakage |
| **BROWSER-02** | Blank Import Template CSV | Owner/HR, Workspace A | `200` | `attendance-import-template.csv` | `1` | **PASS** — `employeeCode,externalBadgeId,date,checkInAt,checkOutAt,status,workMode,breakMinutes,notes`; example row `EMP-001`; `0` real employee leakage |
| **BROWSER-03** | Recoverable expired token (`401`) | Owner/HR (`401` injected once) | `401 -> /auth/refresh (200) -> 200` | `attendance-import-template.csv` (`1` refresh) | `1` | **PASS** |
| **BROWSER-04** | Unrecoverable expired refresh session | Owner/HR (DB `Session.revokedAt` set) | `401` | Redirected to `/login?redirect=%2Fattendance%2Foperations` | `0` | **PASS** (no fake CSV) |
| **BROWSER-05** | Actor lacking export/attendance authority | `PHX35 Limited User` (live `attendance.view` revoked via `PATCH .../role`) | `403` | Denied without CSV generation | `0` | **PASS** |
| **BROWSER-06** | Controlled `200 text/html` & `200 application/json` error payloads | Owner/HR | `200` HTML & `200` JSON | Error surfaced in UI without download | `0` | **PASS** |
| **BROWSER-07** | Rapid double-click on `Export CSV` | Owner/HR | `1` HTTP request | Single-flight button lock | `1` | **PASS** |
| **BROWSER-08** | Tab unmount cancellation mid-flight | Owner/HR (tab switch mid-request) | Aborted | Clean cancellation | `0` | **PASS** |
| **BROWSER-09** | Workspace A -> B switch mid-flight | Owner/HR (`PHX35 Workspace B` via Account Center) | Discarded stale response | No cross-workspace file saved | `0` | **PASS** |
| **BROWSER-10** | Token hygiene across `174` browser requests | `localStorage` & `sessionStorage` + URL audit | — | `tokenInUrls=0`, `tokenInWebStorage=false` | — | **PASS** (`lsKeys`: `[atmp_active_module, active_workspace_id, atmp.loaderConfig.v1]`; `ssKeys`: `[auth_identifier, atmp_tab_active_workspace_id]`) |

Unit suite `web-frontend/tests/unit/phx035-csv-downloads.test.ts`: **4/4 PASS (`0` failed)**.
