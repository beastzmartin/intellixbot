# Mobile Application Integration & Cross-Platform Handoff Specification

> **Target Phase**: Phase 9 (Native Cross-Platform Mobile Application Development — Android & iOS)  
> **Status**: Ready for Mobile Consumption  
> **Backend Single Source of Truth**: Centralized API Gateway (`/api/v1`) & Real-Time Gateway (`/realtime`)  
> **Architectural Constraint**: Server-Authoritative Paradigm. Untrusted client presentation layer.

---

## 1. Executive Summary

This document establishes the comprehensive integration, real-time sync, offline queueing, push notification, and deep linking contract between the centralized backend and future mobile frontends (Android & iOS).

The backend delivers feature parity across Web and Mobile with strictly enforced multi-tenant authorization, dual-scoped RBAC, rate-limited WhatsApp OTP authentication via IntellixAPI, and event-driven state updates.

---

## 2. API Endpoints & Payload Contracts (Phase 8 Modules)

All mobile endpoints require standard Bearer token authentication in the HTTP header:
`Authorization: Bearer <access_token>`

### 2.1 Workflow Automations

- **`GET /api/v1/workspaces/:workspaceId/automations`**
  - Returns list of automation rules, active versions, and execution counts.
- **`GET /api/v1/workspaces/:workspaceId/automations/:ruleId`**
  - Returns complete rule definition, condition trees, and action sequences.
- **`POST /api/v1/workspaces/:workspaceId/automations/:ruleId/activate`**
  - Activates paused automation rule.
- **`POST /api/v1/workspaces/:workspaceId/automations/:ruleId/pause`**
  - Suspends rule evaluation without archiving.
- **`POST /api/v1/workspaces/:workspaceId/automations/:ruleId/simulate`**
  - Performs dry-run simulation of conditions and planned actions against a client-supplied task payload without committing side effects.
- **`GET /api/v1/workspaces/:workspaceId/automations/:ruleId/executions`**
  - Retrieves chronological execution logs with status, chain depth, duration, and error codes.

### 2.2 Approval Management

- **`GET /api/v1/workspaces/:workspaceId/approvals`**
  - Query params: `status`, `assignedToMe=true`.
  - Returns approval inbox items with stage progression indicators, requester profiles, and task summaries.
- **`GET /api/v1/workspaces/:workspaceId/approvals/:requestId`**
  - Returns full approval request details, stage definitions, task deliverable metadata, and historical decision log.
- **`POST /api/v1/workspaces/:workspaceId/approvals`**
  - Body: `{ taskId: string, workflowId?: string, notes?: string }`
  - Submits task for multi-stage approval.
- **`POST /api/v1/workspaces/:workspaceId/approvals/:requestId/decision`**
  - Body: `{ decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES', comment?: string }`
  - Records decision for the current stage. Enforces self-approval restriction (`SELF_APPROVAL_DISALLOWED`) unless actor is the workspace supreme owner.

### 2.3 Analytics & Operational Insights

- **`GET /api/v1/me/analytics?workspaceId=:workspaceId&range=today|week|month|quarter`**
  - Returns personal productivity telemetry (total allocated, completed count, completion rate, tracked hours, priority distribution). Zero-denominator safe.
- **`GET /api/v1/projects/:projectId/analytics`**
  - Returns project health metrics, completion rate, overdue tasks, and milestone target dates.
- **`GET /api/v1/departments/:departmentId/analytics`**
  - Returns department task volume, member allocation counts, and pending approvals.
- **`GET /api/v1/workspaces/:workspaceId/analytics/insights`**
  - Returns explainable operational bottlenecks (`DEADLINES_SOON`, `OVERDUE_URGENT`, `UNASSIGNED_HIGH`, `STALE_APPROVALS`) with severity and suggested actions.

### 2.4 Workload & Capacity Planning

- **`GET /api/v1/workspaces/:workspaceId/workload?departmentId=&startDate=&endDate=`**
  - Returns team members weekly allocated effort vs capacity minutes, utilization status (`UNDER_CAPACITY`, `BALANCED`, `OVER_CAPACITY`), and intelligent rebalancing suggestions.
- **`GET /api/v1/workspaces/:workspaceId/workload/capacity?userId=`**
  - Returns working calendar (default 8h/day, 480 mins, Mon-Fri).

### 2.5 Dashboards & Reporting

- **`GET /api/v1/workspaces/:workspaceId/dashboards`**
  - Lists customizable executive dashboards.
- **`GET /api/v1/workspaces/:workspaceId/dashboards/:dashboardId`**
  - Returns dashboard widgets with real-time evaluated query payloads (`KPI_CARD`, `BAR_CHART`, `DONUT_CHART`, `APPROVAL_QUEUE`).
- **`GET /api/v1/workspaces/:workspaceId/reports/standard`**
  - Returns pre-configured standard reports (Task Summary, Department Progress, Time Logged, Approval Cycle Times, Automation Performance).
- **`POST /api/v1/workspaces/:workspaceId/reports/:reportId/run`**
  - Executes tabular report query.
- **`POST /api/v1/workspaces/:workspaceId/reports/:reportId/export`**
  - Body: `{ format: 'CSV' | 'XLSX', filterOverrides?: {} }`
  - Generates sanitized export file with spreadsheet formula injection defense (`'`, `=`, `+`, `-`, `@`, `\t`, `\r`) and returns one-time download URL valid for 24 hours.

---

## 3. Real-Time WebSocket Events & Channel Subscriptions

Mobile clients connect to the authenticated Socket.IO namespace:
`wss://<domain>/realtime`

Handshake payload:
```json
{
  "auth": {
    "token": "<jwt_access_token>"
  }
}
```

### 3.1 Channel Subscriptions
Upon connection, mobile clients issue `subscribe` messages for required scopes:
- `user:{userId}`: Personal notifications, approval requests assigned to user, mention notifications.
- `workspace:{workspaceId}`: General workspace updates, high-priority system announcements.
- `task:{taskId}`: Live task presence, field modifications, and approval status changes.

### 3.2 Real-Time Events
- **`approval.requested`**: Dispatched to eligible stage approvers when a task requires review.
- **`approval.approved`**: Dispatched when a stage or final approval completes.
- **`approval.rejected`**: Dispatched when a submission is declined.
- **`approval.changes_requested`**: Dispatched when revisions are requested.
- **`automation.executed`**: Dispatched when an automated rule executes against a watched resource.
- **`workload.updated`**: Dispatched when capacity thresholds are adjusted.

---

## 4. Offline Synchronization Strategy for Mobile Clients

Mobile devices frequently face intermittent network connectivity. The mobile app must employ an offline-first resilient architecture adhering to server authority.

### 4.1 Local Persistence (SQLite / WatermelonDB)
- Cache active workspace tasks, approval requests, and user notifications locally.
- Maintain a local `sync_state` table recording `{ entityType, entityId, lastModifiedEpoch, syncStatus }`.

### 4.2 Offline Action Queuing (Outbox Pattern on Mobile)
- When offline, user interactions (e.g. marking a task done, submitting an approval decision) are recorded in a local SQLite `action_queue` table with a local client timestamp and idempotency UUID.
- Display an "Offline: Changes queued" badge in the mobile UI.

### 4.3 Reconnection Reconciliation & Conflict Resolution
- Upon network restoration, drain the `action_queue` sequentially via FIFO HTTP requests.
- **Dual-Approval Race Condition**: If Manager A and Manager B both review the same approval stage while offline:
  - The first action received by the server executes and records the `ApprovalDecision`.
  - When Manager B's queued action arrives, the server detects that the stage was already decided or advanced.
  - The server returns HTTP 409 Conflict with RFC 7807 problem code `STAGE_ALREADY_DECIDED`.
  - The mobile client detects the 409, drops the redundant mutation, updates local SQLite state, and alerts the user: *"This approval was already decided by Manager A"*.

---

## 5. Mobile Push Notification Specifications

### 5.1 Critical Categories
1. **Approval Action Required**:
   - Title: `Approval Request: [TaskKey]`
   - Body: `[RequesterName] submitted [TaskTitle] for your review.`
   - Sound: Priority alert.
2. **Approval Status Changed**:
   - Title: `Approval [APPROVED / REJECTED]: [TaskKey]`
   - Body: `[DeciderName] approved your deliverable.`
3. **Operational Bottleneck Alert**:
   - Title: `Operational Warning: [WorkspaceName]`
   - Body: `[Count] urgent tasks are overdue without assignees.`

### 5.2 Deep Linking Schema
The mobile application registers the custom URL scheme:
`atmp://` and Universal Links `https://app.atmp.io`

- **Approval Detail**: `atmp://workspaces/{workspaceId}/approvals/{requestId}`
- **Task Detail**: `atmp://workspaces/{workspaceId}/tasks/{taskId}`
- **Automation Execution**: `atmp://workspaces/{workspaceId}/automations/{ruleId}/executions`
- **Workload Rebalance**: `atmp://workspaces/{workspaceId}/workload`
- **Executive Dashboard**: `atmp://workspaces/{workspaceId}/dashboards/{dashboardId}`

When a user taps a push notification, the mobile routing engine maps the deep link directly to the target detail screen, falling back to `/approvals` or `/dashboard` if the entity is inaccessible or deleted.

---

## 6. Mobile Push Device Registration & Cross-Device Notification Sync APIs (Live on Backend)

When implementing the mobile app under the official Mobile Master Prompt, use these live centralized endpoints documented in `contracts/api/openapi.json`:

- `GET /api/v1/notifications/push-status` — Inspect whether Web Push and Mobile Push (`FCM` / `APNs`) are enabled on the platform.
- `POST /api/v1/notifications/devices` — Register `{ platform: 'ANDROID' | 'IOS', providerType: 'FCM' | 'APNS', token, deviceName, deviceModel, osVersion, appVersion }`. Automatically bound to the authenticated session ID and revoked on logout/session revocation.
- `GET /api/v1/notifications/devices` / `DELETE /api/v1/notifications/devices/:id` — List or deregister push tokens.
- `GET /api/v1/notifications` / `GET /api/v1/notifications/unread-count` / `GET /api/v1/notifications/unread-by-workspace` — Multi-workspace inbox and badge counters.
- `GET /api/v1/notifications/preferences` & `PATCH /api/v1/notifications/preferences` — Read/update personal per-event/per-channel preferences with locked mandatory/platform/workspace indicators.
- `GET /api/v1/notifications/quiet-hours` & `PATCH /api/v1/notifications/quiet-hours` — Configure quiet hours, DND mute, timezone (`Asia/Kolkata`, etc.), and email digest cadence.
- `GET /api/v1/notifications/consents` & `PUT /api/v1/notifications/consents` — Manage opt-in / opt-out communication consent.
- **Realtime Sync**: Subscribe to Socket.IO namespace `/realtime` for `notification.created`, `notification.read`, `notification.updated`, and `notification.unread_count.changed` so read/archive state stays synchronized across web and mobile devices.

---

## Onboarding

Native clients call `GET /api/v1/me/onboarding` after sign-in. While `required` is true, show `currentStep` from `steps` and send each step to its endpoint; every answer is the new state. `NOT_APPLICABLE` and `COMPLETED` carry `redirectTo`. Map checklist item keys (`BUSINESS_PROFILE`, `LOGO`, `DEPARTMENT`, `INVITE`, `PROJECT`, `TASK`, `COMPLETE_TASK`, `PHOTO`) to native screens; `href` is for the web. Contract: `docs/architecture/ONBOARDING.md`.
