# 18 — Cross-Platform Feature Parity Matrix

> **Audit Scope**: Systematic comparison across Backend APIs, Web Frontend (`web-frontend/`), and React Native Mobile (`mobile-frontend/`), covering contract consistency, RBAC parity, offline support, native blockers, and daily-workflow friction (`§27`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`

---

## 1. Platform Comparison Matrix

*Legend for Completeness: `Full (Src)` = Implemented in source + tested; `Partial` = Missing controls, UX errors, or incomplete parity; `Broken` = Failing operation or blocker; `Native-Blocked` = Blocked on mobile hardware/SDK (`PHX-036`); `Web-Only` / `Backend-Only` = Intentionally or accidentally omitted on another platform.*

| Feature Area | Backend | Web | Mobile | API Contract | Perm Consistency | Offline | Native Req | Functional Status | Blockers / Refs | Recommended Product Behavior |
|---|---|---|---|---|---|---|---|---|---|---|
| **Auth & OTP Login** | Yes (`BLOCKED` OTP vendor) | Yes | Yes | Aligned | Aligned | Session cached | Secure Keystore unverified | **Partial** | OTP docs `BLOCKED` (`AGENTS.md`); `PHX-012`, `PHX-017` | Keep vendor decoupled; fix 60ms throttle (`PHX-012`) & OAuth nonce (`PHX-017`) |
| **Workspace Switching** | Yes | Yes | Yes | Aligned | Aligned | Resets store | None | **Partial** | `PHX-016` stale org perm cache | Invalidate org permission cache on role/membership change |
| **Task Create / Edit / Subtasks** | Yes | Yes | Yes | Aligned | **Mismatch** (`PHX-002`, `PHX-006`) | Queue supported (`Mobile`) | File/Camera/Audio | **Partial / Unsafe** | `PHX-001`, `PHX-002`, `PHX-006`, `PHX-020`, `PHX-021`, `TaskDetailDrawer` `3,787`L | Lock governance fields from assignees; enforce parent subtask read-policy; split Web drawer |
| **Checklists & Proof** | Yes | Yes | Yes | Aligned | Drift (`PHX-023`) | Yes (`Mobile`) | Camera/Media | **Partial** | `PHX-023` non-assignee proof & review queue team leak | Require assignee check regardless of `requiresApproval`; scope review queue |
| **Client Portal & Sign-off** | Yes | Yes | Partial / Web preferred | Aligned | Drift (`PHX-014`) | No | None | **Partial** | `PHX-014` `EXTERNAL_CLIENT` scope gap, `PHX-022` non-terminal replay | Lock `decideApproval` atomically; isolate `EXTERNAL_CLIENT` cleanly |
| **Time Tracking** | Yes | Yes | Yes | Aligned | Drift (`PHX-009`) | Timer queue | Timer reconciliation | **Partial** | `PHX-009` read scope & post-approval edit | Enforce task scope + lock approved entries |
| **Attendance Check-in/Out & Geofence** | Yes | Yes | Yes | Aligned | Aligned | Yes (`syncEngine`) | GPS Background Service | **Unverified on Device** | `PHX-036` zero native device QA; `PHX-028` Float | Run real-device Android/iOS GPS & offline replay tests |
| **QR Attendance Punch** | Yes | Admin QR Display | **Broken / Blocked** | Partial | Aligned | No | **CameraX + ML Kit** | **Native-Blocked** | `PHX-036` (`AtmpQrScannerModule.kt:46-55` `PROPOSED`) | Approve ML Kit / VisionCamera & implement native scanner |
| **Attendance Adjustments CSV Export & Import Template** | Yes | **Broken (`401`)** | N/A (`Web-Only`) | Broken in UI | N/A | No | None | **Broken on Web** | `PHX-035` (`localStorage.getItem('token')`) | Route Web CSV downloads through memory `accessToken` helper |
| **Push Notifications** | Yes (FCM-only) | Browser/In-App | **Broken** | **Mismatch** (iOS APNs rejected) | Aligned | N/A | **FCM Android + iOS alignment** | **Native-Blocked** | `PHX-036` (`AtmpPushModule.kt` unlinked, Swift sends `'APNS'` vs `APNS_DIRECT_NOT_SUPPORTED`) | Standardize iOS+Android on FCM OR add APNs provider on backend |
| **HRMS Self-Service (Payslips / Expenses / Leave)** | Yes | Yes | Yes | Aligned | Aligned (`my-workplace`) | Partial read | Doc/PDF upload | **Partial (Approve Broken)** | `PHX-026` (`decideLinkedApproval` bypass/race in expenses) | Employee viewing solid; fix backend approval engine before launch |
| **Payroll Runs & Retro Adjustments** | Yes | Yes | N/A (`Web-Only` admin) | Aligned | **SoD Broken** (`PHX-025`) | No | None | **Broken / Critical** | `PHX-024` `P2002` payslip crash, `PHX-025` SoD bypass, `PHX-033` cascade | Web-only admin workflow appropriate; critical P0 backend fixes required |
| **Public Careers Portal** | Yes | Yes | N/A (Public Web) | Aligned | Leaks suspended org | No | None | **Partial** | `PHX-027` omits `workspace.status === 'ACTIVE'` | Filter careers portal strictly by `ACTIVE` workspaces |
| **Location Live Tracking & History** | Yes | Yes (Admin Map) | Yes (Field Client) | Aligned | Aligned (`tracking-policy`) | Yes (`locationOfflineService`) | Background GPS | **Unverified / Quota Risk** | `PHX-011` shared Google quota, `PHX-028` orphan purge, `PHX-036` | Per-workspace quota + orphan purge + device validation |
| **AI Assistant & Voice-to-Task** | Yes | Yes | Yes | Aligned | Inherits `PHX-006` | Queued/Online | Mic recording | **Unthrottled Risk** | `PHX-012` 60ms TTL, `PHX-031` float nano math | Restore 60s throttle TTL + Decimal nano math |
| **WhatsApp Integration** | Yes | Setup/Templates | Status/Minimal | **3 split controllers** | `slice(-10)` collision | N/A | None | **Partial** | `PHX-029` `slice(-10)` STOP collision | Consolidate controllers + normalized E.164 lookup |
| **Automation Studio & Quick Rules** | Yes | Yes | Limited / View | Aligned | **Bypass Risk** (`PHX-031`) | No | None | **Partial** | `PHX-031` ignores disabled modules, `PHX-030` DNS-rebinding SSRF | Keep rich canvas Web-only; fix backend runtime gating + SSRF IP pin |
| **Integration Hub (Slack?)** | No Slack | No Slack | **Claims Slack (`featureParityRegistry`)** | **Mismatch** | N/A | N/A | N/A | **False Parity Claim** | `PHX-038` (`featureParityRegistry.ts:331-335`) | Remove phantom Slack claim from mobile parity registry |
| **Departments & Workload** | Yes | Yes | Yes | Aligned | **Leaky** (`PHX-003`, `PHX-004`) | No | None | **Critical Privacy Leak** | `PHX-003`, `PHX-004` expose private projects | Inject project visibility filters into backend aggregators |
| **Reports & Activity Exports** | Yes | Dual systems | Limited | Dual API (`PHX-037`) | Leaky/Formula (`PHX-008`, `PHX-039`) | No | PDF share unverified | **Partial** | `PHX-008`, `PHX-037`, `PHX-039` | Consolidate reporting engine; enforce CSV formula sanitize & `PRIVATE` token check |
| **Billing & Personal Plans** | Yes | Yes | View/Partial | Dual portal (`PHX-037`) | Bypass (`PHX-015` seat) | No | Store/IAP N/A | **Partial** | `PHX-015` seat bypass on suspend/guest, dual portal | Fix backend seat quotas & unify billing portals |

---

## 2. Mobile-vs-Web Daily Workflow Assessment

Are users unnecessarily forced onto Web for daily work?
- **Correctly Web-Only**: Payroll preparation/finalization, Visual Automation Studio canvas, Role Matrix admin configuration, Organization Billing checkout, and Bulk CSV Attendance Imports belong on desktop browsers (`Web-Only` is appropriate).
- **Daily Field/Manager Workflows Blocked or Degraded on Mobile**:
  1. **QR Punch Clock-In (`PHX-036`)**: Field/office staff expected to scan workplace QR codes on mobile cannot use native CameraX/ML Kit scanning today.
  2. **Push-Driven Approvals & Task Alerts (`PHX-036`)**: Both Android (unlinked FCM) and iOS (APNs token mismatch against FCM backend) prevent reliable push notifications on real mobile devices, forcing managers back to desktop polling.
  3. **Web CSV Operations (`PHX-035`)**: Even on desktop Web, HR/Attendance managers hitting CSV Export (`AdjustmentLedgerPanel`) or Import Template Download (`ImportWizardPanel`) hit `401 Unauthorized` today.

---

## 3. Parity Summary
While permission key drift (`check:permissions-drift` `320` keys) and OpenAPI type drift (`check:api-drift`) are commendably clean in automated scripts, **runtime feature parity fails on Push Notifications, QR Scanning, False Slack Registry Advertising, Attendance CSV Web Downloads, and Backend RBAC enforcement across aggregators**.
