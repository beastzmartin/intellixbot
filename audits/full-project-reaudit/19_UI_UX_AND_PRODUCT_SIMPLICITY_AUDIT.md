# 19 — UI/UX and Product Simplicity Audit

> **Audit Scope**: Navigation architecture (`navigation-fallback.ts`, `Sidebar.tsx`, `MobileNav.tsx`, `CommandPalette.tsx`, `AppShell.tsx`), Web form/drawer density (`TaskDetailDrawer.tsx`), error feedback (`http-exception.filter.ts`, browser `alert()` dialogs), dual feature surfaces (`Reports` vs `Analytics`, `portal.service.ts` vs `modular-portal.service.ts`), Mobile navigation (`TenantNavigator`), developer-leakage terminology, and ASCII UX redesign sketches (`§28`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: `PHX-035`, `PHX-037`, `PHX-038`.

---

## 1. Executive UI/UX Critique

Intellix.Bot suffers from **"enterprise feature sprawl ahead of progressive disclosure."** Rather than guiding a standard employee cleanly toward today's tasks, check-in, and approvals — or guiding a new small-business owner cleanly through initial setup — the UI surfaces administrative complexity all at once:

1. **Navigation Overload (`navigation-fallback.ts:1-100`) — `40+` Links Across `12` Groups**:
   For full-access Owners/Admins or fallback rendering, the left sidebar dumps 12 top-level taxonomy groups and 40+ items simultaneously (`PHX-038`). Small-team owners immediately confront Payroll, Location Intelligence, Integration Hub, Automation Studio, Ideas, Workload, Capacity, Custom Fields, and Multiple Report Engines on Day 1.
2. **`3,787`-Line Monolith Drawer & Raw Browser `alert()` Popups (`TaskDetailDrawer.tsx`)**:
   Opening a task opens an overly dense `3,787`-line component packing details, assignments, approvals, proofs, time tracking, subtasks, dependencies, and history into one UI surface — and uses **`6` native `window.alert()` calls** for errors (`PHX-037`).
3. **Dual Reporting Engines (`PHX-037`)**:
   Users face overlapping reporting/analytics surfaces (`Reports` + `ProductivityViews` vs `Analytics`) without a single clear entry point for "Team & Workspace Reports".
4. **Silent/Inconsistent API Error Surfaces (`PHX-038` / `AUD-10` & `PHX-035`)**:
   Backend errors do not consistently return clean RFC 7807 Problem Details envelopes (`http-exception.filter.ts`), while Attendance CSV downloads fail silently/cryptically with `401` due to `localStorage.getItem('token')` (`PHX-035`).
5. **False Parity Claims on Mobile (`featureParityRegistry.ts:331-335`)**:
   Mobile parity registry continues referencing non-existent Slack support (`PHX-038`).

---

## 2. ASCII Sketches: Current UX vs Recommended UX (§28)

### Sketch A — Primary Navigation Sidebar (Current Overload vs Progressive Workspace Focus)

```text
CURRENT (navigation-fallback.ts: 12 groups, 40+ links):       RECOMMENDED (Role + Module Progressive Disclosure):
+------------------------------------+                       +------------------------------------+
| [Search / Command Palette]         |                       | [Acme Corp v]  [Cmd+K Search]      |
| 1. Core: Home, Inbox, My Tasks...  |                       |                                    |
| 2. Projects: All, Templates, ...   |                       | HOME                               |
| 3. Workforce: Directory, Dept...   |                       |  > My Day (Tasks + Punch + Inbox)  |
| 4. Attendance: Today, Regularize...|                       |  > Projects                        |
| 5. Leave & Shifts: Roster, Holid...|                       |                                    |
| 6. Payroll: Runs, Retro, Payslip...|                       | OPERATIONS (when enabled)          |
| 7. Field & Location: Live Map, ... |                       |  > Attendance & Field              |
| 8. Approvals & Governance: ...     |                       |  > Team & Workload                 |
| 9. Analytics & Reports (Engine A)  |                       |  > Approvals (Badge: 3)            |
|10. Productivity Views (Engine B)   |                       |                                    |
|11. AI & Automations & Integrations |                       | INSIGHTS & WORKSPACE               |
|12. Settings, Roles, Billing, Sup...|                       |  > Reports (Unified)               |
+------------------------------------+                       |  > Automations & AI                |
Problem: 12 groups overwhelm users;                          |  > Settings & Billing [Gear]       |
duplicate reporting & unused modules                         +------------------------------------+
crowd daily employee workflows.                              Improvement: <= 3-4 primary groups;
                                                             secondary tools in scoped sub-tabs.
```

### Sketch B — Task Detail Experience (Current `3,787`L Drawer + `alert()` vs Tabbed Structured Sheet)

```text
CURRENT (TaskDetailDrawer.tsx: 3,787 lines):                 RECOMMENDED (Structured Sheet + Inline Banner):
+------------------------------------------+                 +------------------------------------------+
| Task Title                  [Complete]   |                 | [Project / Parent Breadcrumb]       [X]  |
| Metadata + Priority + Dates + Assignee   |                 | Task Title             [Status: In Prog] |
| Governance Toggles (editable by user!)   | <-- SECURITY    +------------------------------------------+
| Subtasks + Checklists + Dependencies     |     FLAW        | [!Banner: Completion requires site GPS   |
| Time Tracking + Proof + Location + Docs  |   (PHX-021)     |    and 1 photo — cannot self-disable]    |
| Comments + Activity + Custom Fields      |                 +------------------------------------------+
+------------------------------------------+                 | Tabs: [Overview] [Checklist & Proof (2)] |
       | (User clicks action w/ error)                       |       [Subtasks] [Time] [Activity]       |
       v                                                     +------------------------------------------+
  +--------------------------------+                         | Tab Content (Focused, paginated, clean   |
  | [Browser Alert Box]       [OK] | <-- PHX-037             | inline error messages via RFC 7807)      |
  | "Something went wrong..."      |     6x alert()          +------------------------------------------+
  +--------------------------------+
```

### Sketch C — Attendance Admin Export & Import (Current `401` Dead-End vs Authenticated Feedback)

```text
CURRENT (AdjustmentLedgerPanel / ImportWizardPanel):         RECOMMENDED (api/client.ts Authenticated Blob):
+------------------------------------------+                 +------------------------------------------+
| [Export CSV]   [Download Import Sample]  |                 | [Export CSV]   [Download Import Sample]  |
+------------------------------------------+                 +------------------------------------------+
       | Calls fetch() + localStorage('token')                      | Uses memory accessToken + refresh
       v (token is empty -> Bearer null)                            v
  [401 Unauthorized — Broken Download!]                        [Downloads valid CSV w/ sanitized cells]
```

---

## 3. Simplification & Deprecation Priorities

| Area | Candidate for Simplification / Consolidation | User Value Impact |
|---|---|---|
| **Reporting (`Reports` + `ProductivityViews` vs `Analytics`)** | Merge into one canonical Reports hub with clean Saved/Shared tabs | Eliminates confusion & fixes `PHX-039` token leak once |
| **Billing (`portal.service.ts` vs `modular-portal.service.ts`)** | Unify into single subscription/wallet API contract | Reduces UI divergence & edge-case bugs |
| **Navigation Fallback (`navigation-fallback.ts`)** | Collapse 12 groups into 3 persona-aligned sections + "More Apps" | Cuts Day-1 cognitive load for employees & SMB owners |
| **Task Drawer (`TaskDetailDrawer.tsx`)** | Split into lazy tabs + accessible inline error banners (zero `alert()`) | Faster rendering, cleaner mental model, mobile/desktop alignment |
| **Mobile `featureParityRegistry.ts`** | Remove unimplemented Slack reference (`PHX-038`) | Honest product expectations |
