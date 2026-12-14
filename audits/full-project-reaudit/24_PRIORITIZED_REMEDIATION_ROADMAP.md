# 24 — Prioritized Remediation Roadmap

> **Objective**: Sequence all `39` canonical Phoenix findings (`PHX-001`–`PHX-039`) by dependency order and production risk before customer onboarding.  
> **Release Gate Mapping**: Mapped directly to the **14 Execution Phases** detailed in Report `25`.

---

## Sequencing Architecture (Dependency DAG)

```mermaid
flowchart TD
  P1["Phase 1: Critical Backend Security & Payroll Blockers (P0)"] --> P2["Phase 2: Multi-Tenant, RBAC & Auth Hardening"]
  P1 --> P4["Phase 4: Tasks, Projects & Approvals Hardening"]
  P2 --> P3["Phase 3: PostgreSQL Integrity & Safe Indexes"]
  P3 --> P5["Phase 5: Attendance Precision & Retention"]
  P3 --> P6["Phase 6: HRMS Recruitment & Offboarding"]
  P2 --> P7["Phase 7: WhatsApp & AI Cost/Identity Safeguards"]
  P2 --> P8["Phase 8: Automation Runtime & SSRF"]
  P2 --> P9["Phase 9: Billing & Seat Quota"]
  P10["Phase 10: Web CSV 401 Fix & TypeScript Recovery"] --> P12["Phase 12: UI/UX Simplification & RFC 7807"]
  P11["Phase 11: Mobile Native SDKs, iOS Push & ESLint"] --> P14["Phase 14: Full Cross-Platform QA & Production Release Gate"]
  P12 --> P14
  P13["Phase 13: Infra Health/Rollback, Redis & Multi-Target CI"] --> P14
```

---

## Phase-by-Phase Execution Plan

### Gate A — Pre-Alpha / Closed Internal Pilot Blockers (Must Fix First)
1. **Phase 1 — Critical Backend Security & P0 Data Leaks / Payroll Blockers**:
   - Scope: `PHX-001`, `PHX-002`, `PHX-003`, `PHX-004`, `PHX-012`, `PHX-020`, `PHX-021`, `PHX-024`, `PHX-025`, `PHX-026`.
   - Outcome: Closes cross-workspace task injection, private project side-channels, task proof disabling, `60ms` rate-limit collapse, payroll `P2002` payslip crash, payroll retro/reversal SoD bypass, and expense/benefit approval bypasses/races.
2. **Phase 2 — Multi-Tenant Isolation, RBAC & Auth Hardening**:
   - Scope: `PHX-007`, `PHX-008`, `PHX-013`, `PHX-014`, `PHX-016`, `PHX-017`.
   - Outcome: Locks `EXTERNAL_CLIENT` into `restricted-scope`, evicts org permission caches, enforces OTP resend concurrency & Google nonce, hardens CSV exports & global search.

### Gate B — Enterprise Multi-Tenant & Financial Integrity (Required for Public Web Launch)
3. **Phase 3 — Database Integrity (`onDelete: Restrict` + Hot FK Indexes)**:
   - Scope: `PHX-033` (strictly forward-only safe migrations per `AGENTS.md` §4).
4. **Phase 4 — Tasks, Checklists, Projects & Client Approvals**:
   - Scope: `PHX-006`, `PHX-009`, `PHX-010`, `PHX-019`, `PHX-022`, `PHX-023`.
5. **Phase 5 — Attendance Precision & Location Retention**:
   - Scope: `PHX-028` (Float -> Decimal migration + orphan `LocationPoint` discovery).
6. **Phase 6 — HRMS Documents, Recruitment & Offboarding**:
   - Scope: `PHX-005`, `PHX-027` (`ACTIVE` workspace careers filter + exit/offer/requisition SoD).
7. **Phase 7 & Phase 8 — AI/WhatsApp & Automations/Integrations**:
   - Scope: `PHX-029`, `PHX-030`, `PHX-031`.
8. **Phase 9 — Billing & Seat Limits**:
   - Scope: `PHX-015` (atomic seat checks on `reactivateMember` and `convertGuestToMember`).
9. **Phase 10 — Web Functional Repair (`401` Downloads & `tsc` 0 Errors)**:
   - Scope: `PHX-035`, `PHX-037` (fix memory-token CSV download, align dependencies/OpenNext/tsconfig, delete dead `api-client.ts`, eliminate `alert()`).
10. **Phase 13 — Reliability, Redis Reconnect, Health Probes & CI**:
    - Scope: `PHX-011`, `PHX-018`, `PHX-032`, `PHX-034`.

### Gate C — Native Mobile Store Release & Product Polish
11. **Phase 11 — Mobile Native Completion & Hardware QA**:
    - Scope: `PHX-036` (owner approval of FCM + ML Kit/CameraX `PROPOSED` deps, align iOS push vs backend APNs/FCM, run real device builds & soak tests) + fix mobile ESLint errors (`PHX-038`).
12. **Phase 12 — UI/UX Simplification & Governance Hygiene**:
    - Scope: `PHX-037` (decompose `TaskDetailDrawer`, consolidate dual reporting/billing portals), `PHX-038` (RFC 7807 filter standardization, trim fallback nav groups, drop false Slack registry entry), `PHX-039` (`getSharedReportByToken` `PRIVATE` check).
13. **Phase 14 — Full-Stack Regression, Un-Skipped Mobile Suites & Load Validation**:
    - Un-skip the `12` skipped mobile Jest suites, add PostgreSQL+Redis CI execution, run synthetic k6 multi-tenant load tests, and validate security regression battery before switching verdict from `NO-GO` -> `GO`.
