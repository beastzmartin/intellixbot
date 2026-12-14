# 20 — End-to-End User Journeys and Edge Cases

> **Audit Scope**: End-to-end walkthrough of Business Scenarios A–J (`§29`) and all 24 chaos/edge-case scenarios (`§30`) mapped directly to observed code paths and verified defects.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`

---

## 1. End-to-End Business Simulations (Scenarios A–J)

### Scenario Flow Overview (Mermaid)
```mermaid
flowchart LR
  S1["A: Owner Setup"] -->|"Seat cap bypass PHX-015"| R1["Revenue/RBAC Risk"]
  S2["B: Standard Employee"] -->|"Task update disables proof PHX-021"| R2["Compliance Bypass"]
  S3["C: Manager"] -->|"Workload/Dept leak PHX-003/004 + Checklist PHX-023"| R3["Privacy & Scope Leak"]
  S4["D: Field Worker"] -->|"Mobile QR/Push blocked PHX-036 + GPS unverified"| R4["Hardware Blocker"]
  S5["E: HR Admin"] -->|"Export 401 PHX-035 + Recruit/Exit SoD PHX-027"| R5["Broken Web & SoD Gap"]
  S6["F: Payroll Manager"] -->|"P2002 Payslip Crash PHX-024 + Retro SoD PHX-025"| R6["Payroll Blocker/Fraud"]
  S7["G: External Client"] -->|"Search null-list leak PHX-007 + Replay PHX-022"| R7["External Data Leak"]
  S8["H: WhatsApp User"] -->|"STOP slice(-10) PHX-029 + 60ms Throttle PHX-012"| R8["Cross-Country Opt-Out"]
  S9["I: Automation Admin"] -->|"Disabled module still runs PHX-031 + SSRF TOCTOU PHX-030"| R9["Ghost Automations"]
  S10["J: Personal Workspace"] -->|"Template delete IDOR PHX-010 + AI Float PHX-031"| R10["Privacy & Ledger Drift"]
```

### Detailed Walkthrough by Persona

- **Scenario A — Company Owner (Register, Create Workspace, Billing, Enable Modules, Invite, Roles, Reports)**:
  - *Working*: Registration/login works cleanly; workspace switcher and billing portal render cleanly on Web (`billing/page.tsx`).
  - *Broken / Risks*: Brute-force OTP/login protection is crippled by 60 ms throttle TTL (`PHX-012`); seat caps can be bypassed via `convertGuestToMember` or `reactivateMember` (`PHX-015`); role resets/custom edits lack org-level permission cache eviction (`PHX-013`, `PHX-016`); owner/report shares with old `shareToken` survive toggling a report to `PRIVATE` (`PHX-039`); CSV activity exports omit formula escaping (`PHX-008`).
- **Scenario B — Standard Employee (Join, Check In, Tasks, Proof, Leave, Payslips, Check Out)**:
  - *Working*: Check-in/out serialized per employee via `runWithEmployeeLock` (`attendance.service.ts:480-540`); personal payslips safely bound to session identity (`my-workplace.service.ts:1350-1430`).
  - *Broken / Risks*: Employee can turn off mandatory photo/GPS/client approval via `updateTask` (`PHX-021`) or duplicate tasks to skip creation approval gates (`PHX-020`); another employee can attach proofs on `!requiresApproval` checklists (`PHX-023`); Web Task drawer triggers raw browser `alert()` dialogs (`PHX-037`).
- **Scenario C — Manager (Assign Tasks, Workload, Approve Requests, Missing Punches, Team Reports)**:
  - *Broken / Risks*: Department & Workload views expose `PRIVATE`/`RESTRICTED` project tasks (`PHX-003`, `PHX-004`); `listReviewQueue` leaks other teams (`PHX-023`); manager can mutate/see task time entries without full privacy/immutability (`PHX-009`); expense/benefit approvals suffer from bypass/concurrency races (`PHX-026`); mobile approval push alerts fail (`PHX-036`).
- **Scenario D — Field Employee (Mobile GPS Attendance, Location Tasks, Evidence, Offline Sync)**:
  - *Broken / Risks*: Android QR scanning blocked on missing ML Kit SDK (`PHX-036`); Android/iOS push broken (`PHX-036`); background GPS and offline punch conflict resolution have **zero verified native device builds** (`PHX-036`); employee can strip geofence requirements on assigned tasks via API (`PHX-021`).
- **Scenario E — HR Administrator (Onboarding, Shifts, Leave, Recruitment, Offboarding)**:
  - *Broken / Risks*: Web Attendance Adjustment CSV Export and Import Template Download fail with `401` (`PHX-035`); scoped HR document writes omit employee visibility checks (`PHX-005`); recruitment requisitions/offers and offboarding exits allow self-approval and omit state/approval enforcement (`PHX-027`); suspended workspaces leave public career portals live (`PHX-027`).
- **Scenario F — Payroll Manager (Attendance Review, Finalize Runs, Retro, Payslips, Reversal)**:
  - *Broken / Risks*: **Hard operational blocker (`PHX-024`, P0)**: Running a second/off-cycle or post-reversal payroll run in the same month crashes with Prisma `P2002` on `payslipNumber`; single preparer can self-approve retro adjustments or auto-finalize reversals (`PHX-025`, P0); 16 `Float` day/allowance columns risk rounding drift (`PHX-028`); `onDelete: Cascade` threatens payroll history if Employee/Workspace deleted (`PHX-033`).
- **Scenario G — External Client (Invite, Shared Projects, Deliverables, Approvals)**:
  - *Broken / Risks*: `EXTERNAL_CLIENT` missing from `restricted-scope.service.ts` (`PHX-014`); workspace search leaks `projectId: null` lists and internal attachments (`PHX-007`); direct subtask ID leaks private parent projects (`PHX-002`); client deliverable sign-off can be replayed without terminal lock (`PHX-022`).
- **Scenario H — WhatsApp User (Voice/Text Task, Assign, Status, Notifications, Opt-out)**:
  - *Broken / Risks*: International `STOP`/`START` opt-out resolves by 10-digit suffix (`slice(-10)`), colliding across countries (`PHX-029`); fragmented 3-controller webhook routing (`PHX-029`); 60 ms throttle allows WhatsApp webhook/chat floods (`PHX-012`); Meta Cloud template window policy requires external live doc validation.
- **Scenario I — Automation Administrator (Publish Workflow, Events, History, Webhooks)**:
  - *Broken / Risks*: Active rules continue firing after workspace modules are disabled (`PHX-031`); outbound webhook `guardedFetch` omits IP pinning after DNS check (`PHX-030`) and degrades under default dev `NODE_ENV` (`PHX-018`); unthrottled webhook bursts (`PHX-012`).
- **Scenario J — Personal Workspace User (Personal Tasks, Templates, AI, Billing)**:
  - *Working*: Personal billing routes cleanly without admin perms (`PersonalBilling.tsx`, `portal.service.ts`).
  - *Broken / Risks*: Personal task templates lack creator ownership enforcement on deletion (`PHX-010`); AI nano-dollar billing passes through float math (`PHX-031`) and `AiCreditEntry` carries `onDelete: Cascade` (`PHX-033`).

---

## 2. Chaos & Edge-Case Matrix (§30 — 24 Scenarios Audited)

| # | Chaos / Edge Scenario | Actual Observed Codebase Behavior | Finding ID / Risk |
|---|---|---|---|
| 1 | Two managers approve same request simultaneously | Protected in attendance (`runWithEmployeeLock`); **BROKEN/RACES** in Expenses/Benefits (`PHX-026`) & Client Portal sign-off (`PHX-022`) | `PHX-022`, `PHX-026` |
| 2 | Employee changes workspace during active API request | Header/route `workspaceId` checked per request on backend; Web `QueryCache` clears on switch (verified by `QueryCache` unit test), though org role permission cache lacks org-wide invalidation | `PHX-016` |
| 3 | User loses permissions while page remains open | Backend rejects subsequent API calls (except org-level cache staleness `PHX-016`); Web UI shows stale controls until route refresh or 403 | `PHX-013`, `PHX-016` |
| 4 | Employee terminated while tasks remain assigned | Membership deactivation/suspension revokes workspace access; historical `createdBy` permanent project override persists on `RESTRICTED` projects (`PHX-019`) and employee exit lacks SoD/scope checks | `PHX-019`, `PHX-027` |
| 5 | Project becomes private after tasks are created | List visibility filters update, **BUT** tasks remain exposed via Departments (`PHX-003`), Workload (`PHX-004`), and direct Subtask IDs (`PHX-002`) | `PHX-002`, `PHX-003`, `PHX-004` |
| 6 | User belongs to multiple workspaces | Workspace isolation strong across most modules; **BROKEN** in `duplicateTask` (`targetTaskListId` cross-workspace IDOR), task relation FKs, and global Google Maps quota | `PHX-001`, `PHX-006`, `PHX-011` |
| 7 | Subscription expires during an operation | Entitlement guards block gated routes, **EXCEPT** active automations still execute for disabled modules (`PHX-031`), and seat caps bypass on `reactivateMember`/`convertGuestToMember` (`PHX-015`) | `PHX-015`, `PHX-031` |
| 8 | Webhook delivered repeatedly (replay) | WhatsApp inbound uses message-id patterns where implemented, but webhook ingestion is split across 3 controllers (`PHX-029`); client portal approval replayable (`PHX-022`) | `PHX-022`, `PHX-029` |
| 9 | Payment event arrives out of order | Razorpay/Stripe gateway handlers in `BillingService` check signature + transaction state transitions (`billing.service.ts:300-564,840-931`); unverified against live gateway webhooks | Needs staging replay test |
| 10 | Scheduled job executes twice | Attendance locks protect punches; Redis disconnect after 3 retries (`PHX-032`) breaks distributed Redis lock coordination between restarts; single-VPS worker assumptions (`PHX-034`) | `PHX-032`, `PHX-034` |
| 11 | Recurring task edited while generated | Generated occurrences use recurrence service; inherits `duplicateTask`/task FK issues (`PHX-006`) if template relations change mid-cycle | `PHX-006` |
| 12 | File upload fails halfway | Storage upload paths fail before metadata commit in R2-only mode; client Web drawer uses raw `alert()` on upload failure (`PHX-037`) | `PHX-037` |
| 13 | Attachment's underlying file deleted | Metadata-to-blob dereference fails gracefully if blob absent (`storage:migrate` / R2 streaming tests pass); `onDelete: Cascade` risks broader data loss (`PHX-033`) | `PHX-033` |
| 14 | Mobile user loses internet during attendance | Offline queue (`syncEngine`, `locationOfflineService`) buffers payload locally in JS layer; **unverified on real mobile device SQLite/radio drop** (`PHX-036`) | `PHX-036` |
| 15 | Device reconnects & sends old punches | Mobile sends queued client timestamp; backend punch validation + payroll lock reconciliation needs physical device soak test (`PHX-036`) | `PHX-036` |
| 16 | Role deleted while users still have role | System role reset & role changes miss org-level permission cache eviction (`PHX-013`, `PHX-016`) | `PHX-013`, `PHX-016` |
| 17 | Module disabled while automation remains active | **CONFIRMED BUG (`PHX-031`)**: `AutomationRuntimeService` (`208-305`) executes active rules without re-checking enabled module status | `PHX-031` |
| 18 | Browser opens outdated application version | Web `package.json` vs `node_modules` mismatch (`Next 16` vs `14`) & stale `.next*` types break clean TypeScript checks (`PHX-037`); no explicit client build-version skew banner verified | `PHX-037` |
| 19 | AI operation contains invalid employee identifiers | Funneling through `TasksService` validates some assignees, **EXCEPT** unvalidated foreign relation IDs (`PHX-006`) remain risky | `PHX-006` |
| 20 | Employee changes timezone during active shift | `AttendanceService` relies on workspace/shift timezone anchors & employee locks; multi-timezone crossing mid-shift requires explicit staging/device timezone suite (`PHX-036`) | Needs E2E TZ test |
| 21 | Realtime event arrives after switching workspace | Socket.IO tenant-verified rooms (`realtime.gateway.ts`); Web `QueryCache` tests verify workspace isolation on clear | Verified via unit test |
| 22 | User submits form repeatedly (double-click) | Attendance uses `runWithEmployeeLock`; Wallet uses atomic debit lock; **BROKEN** in Client Portal `decideApproval` (`PHX-022`), HRMS Expenses (`PHX-026`), Task `CREATION` hold (`PHX-020`), Resend challenge race (`PHX-017`) | `PHX-017`, `PHX-020`, `PHX-022`, `PHX-026` |
| 23 | External integration disconnects during execution | `guardedFetch` lacks DNS-pinned connect (`PHX-030`); `OutboxService` retries failed async deliveries cleanly (`outbox.service.ts:168-270`) | `PHX-030` |
| 24 | Worker crashes after business op before ACK | Transactional `OutboxService` exists to avoid lost side-effects, **HOWEVER** single-VPS compose setup (`PHX-034`) + `PHX-020` non-atomic task hold risk partial states on crash | `PHX-020`, `PHX-034` |
