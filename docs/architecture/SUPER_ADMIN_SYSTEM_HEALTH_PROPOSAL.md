# Super Admin Release Readiness & System Health Control Center — Design Proposal (Section 21)

> **Status**: `PROPOSED (DESIGN ONLY — NOT IMPLEMENTED)`  
> **Scope Boundary**: Conceptual architecture and UI design preserved for the future operational roadmap. No new runtime tables, telemetry agents, CI webhooks, or UI routes were added during Part 03B (`Phases 17–20`).

---

## 1. Purpose & Foundation

IntellixBot already exposes a foundational Super Admin platform health endpoint (`GET /api/v1/platform/health` backed by `OperationsService.health()` in `backend/src/modules/saas/platform/operations.service.ts`) behind `@PlatformController()` + mandatory Super Admin MFA (`PlatformAdminGuard`), returning live runtime stats for PostgreSQL, Redis, Outbox events, WhatsApp/Email 24h deliveries, payment webhooks, task reminders, scheduled report deliveries, disk/attachment bytes, memory RSS, and host-reported `ops.lastBackupAt`.

This proposal defines how that existing telemetry view could evolve into a unified **Release Readiness & System Health Control Center** for authorized platform operators without exposing internal infrastructure to tenants or fabricating status indicators.

---

## 2. Conceptual Interface Sketch

```text
+----------------------------------------------------------------+
| INTELLIXBOT / SUPER ADMIN / SYSTEM HEALTH                       |
| Environment: Staging       Last verified: Actual timestamp      |
+----------------------------------------------------------------+
| API HEALTH       DATABASE       WORKERS       SCHEDULER          |
| Actual status    Actual status  Actual status Actual status     |
+----------------------------------------------------------------+
| RELEASE READINESS                                              |
|                                                                |
| Backend Build          Actual result                           |
| Frontend Build         Actual result                           |
| Automated Tests        Actual result                           |
| Security Verification Actual result                           |
| Browser Verification  Actual result                           |
| Database Integrity     Actual result                           |
| Export Integrity       Actual result                           |
+--------------------------------+-------------------------------+
| BACKGROUND OPERATIONS          | OPEN ENGINEERING ISSUES       |
|                                |                               |
| Queued Jobs                    | Critical: Actual count        |
| Processing Jobs                | High: Actual count            |
| Completed Jobs                 | Medium: Actual count          |
| Failed Jobs                    | Low: Actual count             |
| Average Processing Time        |                               |
+--------------------------------+-------------------------------+
| PERFORMANCE MONITORING                                         |
| API Latency | Database Latency | Error Rate | Memory Usage      |
+----------------------------------------------------------------+
| RELEASE DECISION                                               |
| Ready / Conditionally Ready / Not Ready                         |
| [View Evidence] [View Issues] [Engineering Report]              |
+----------------------------------------------------------------+
```

---

## 3. Non-Negotiable Data Honesty & Security Principles

1. **Zero Fabricated Telemetry**:
   - Every card (`API HEALTH`, `DATABASE`, `WORKERS`, `SCHEDULER`, `BACKGROUND OPERATIONS`) MUST originate from verifiable server probes or persisted records:
     - **API / DB / Redis**: Live `/api/v1/health/ready` and `OperationsService.health()` SQL/Redis round-trip checks (`latencyMs`).
     - **Report & Notification Workers**: Real aggregates over `ReportGenerationJob` (`QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, mean `(finished_at - started_at)`) and `OutboxEvent` / `MessageDelivery`. When worker telemetry is unavailable (`REPORT_WORKER_ENABLED=false` on HTTP-only pods), display `"HTTP-only node / Dedicated worker check required"` instead of green `"Up"`.
     - **Release Readiness & Open Issues**: Populated exclusively from signed CI/CD build & test attestation payloads posted into an audited release-attestation store (git SHA, timestamp, exit codes, raw counts) — never hardcoded `"Passing"` strings.
2. **Strict Super Admin Access Control**:
   - Guarded by `@PlatformController()`, mandatory TOTP MFA (`PLATFORM_ADMIN_MFA_OPTIONAL` forbidden outside local dev), and `@Can('health.read')` (writes/attestations gated behind signed CI service tokens + audit logging).
   - Zero public exposure: public `/api/v1/health/live` and `/api/v1/health/ready` remain minimal binary probes.
   - Zero cross-tenant PII leak: background job counts and performance histograms aggregate counts/durations only (`workspaceId` / task titles / customer emails are never surfaced unless the admin invokes an audited support session).
3. **Graphite UI & Theme Conformance**:
   - Built inside existing `web-frontend/src/components/admin/AdminShell.tsx` using Graphite light/dark semantic CSS tokens, `IBM Plex Sans`, and `JetBrains Mono` (`tabular-nums`) responsive cards and drawer modals (`[View Evidence]`, `[View Issues]`, `[Engineering Report]`).
