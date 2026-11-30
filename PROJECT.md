# Master Project Identity & Governance Specification

## 1. Project Overview & Identity

| Property | Definition |
| :--- | :--- |
| **Project Working Title** | Advanced Task Management Platform (ATMP) |
| **Target Product Class** | Enterprise-grade, collaborative work management and personal productivity platform |
| **Market Reference Benchmarks** | ClickUp, Asana, Linear, Monday.com, Notion, Todoist |
| **Primary Architectural Pattern** | Decoupled Modular Monolith Backend with Multi-Client Consumers (Web, iOS, Android) |
| **Current Project Phase** | **Phase 0 — Project Foundation and Planning** |
| **Project Status** | Active Foundation Initialization (No production code written) |
| **Authoritative Backend** | Centralized REST + WebSocket API Infrastructure |

---

## 2. Executive Vision & Objectives

The platform aims to bridge the gap between simple personal to-do tools (e.g., Todoist) and heavy, complex enterprise project management suites (e.g., Jira, Asana, Monday.com). It offers:
- **Zero-Friction Daily Productivity**: Lightning-fast task creation, keyboard-first navigation, rich text notes, natural reminders.
- **Enterprise-Grade Work Management**: Multi-tiered organizational structures (Organizations, Workspaces, Teams, Projects, Lists, Tasks, Subtasks), strict tenant isolation, granular RBAC, and audit readiness.
- **High-Fidelity Real-time Synchronization**: Instant state propagation across Web and Mobile devices with conflict resolution, offline queueing, and optimistic updates.
- **Extensible Automation & Intelligence**: Trigger-action workflow automations, predictive scheduling, and an AI-ready architecture.

---

## 3. Core Architectural Tenets

```
                             +-----------------------------+
                             |     CENTRALIZED BACKEND     |
                             |   (Modular Monolith API)    |
                             |   Auth, DB, Realtime, Jobs  |
                             +--------------+--------------+
                                            |
                                  API GATEWAY / REST+WS
                                            |
                         +------------------+------------------+
                         |                                     |
               +---------+---------+                 +---------+---------+
               |   WEB FRONTEND    |                 |  MOBILE FRONTEND  |
               | (Next.js/React SPA|                 |  (Native / Expo)  |
               |  Desktop-Optimized|                 +----+-----------+--+
               +-------------------+                      |           |
                                                    +-----+--+     +--+-----+
                                                    |Android |     |  iOS   |
                                                    +--------+     +--------+
```

1. **Independent Codebases & Lifecycles**:
   - `backend/`: Independent service, Dockerized, horizontal autoscaling, own CI/CD.
   - `web-frontend/`: Independent web client, optimized for modern desktop and mobile browsers.
   - `mobile-frontend/`: Independent cross-platform or native mobile client with touch-first UX, push notifications, and offline caching.
2. **Single Authoritative State**:
   - Neither frontend client directly queries databases or caches.
   - All transactions, validations, access controls, and state transitions are mediated by the backend.
3. **Strict Separation of Contracts**:
   - Contracts (OpenAPI schemas, WebSocket event definitions, JSON schemas) live in `contracts/` and govern client-server interaction.

---

## 4. Primary Stakeholders & User Archetypes

- **Individual Knowledge Worker**: Focused on "My Tasks", keyboard shortcuts, subtasks, personal reminders, and minimal friction.
- **Team Lead / Project Manager**: Needs Kanban boards, Gantt/timeline charts, workload allocation, dependencies, custom statuses, and sprint tracking.
- **Enterprise Executive / Operations Lead**: Needs cross-workspace dashboards, milestone health reports, audit logs, user provisioning, and role governance.
- **Platform Administrator**: Manages system health, feature flags, global configurations, tenant quotas, and security telemetry.

---

## 5. Master Governance & Non-Negotiable Constraints

1. **Phase Discipline**: Under Phase 0, NO production application code, UI widgets, or database migrations shall be committed.
2. **Authentication Blocker**: Mobile Number + OTP is the designated primary auth mechanism. All provider implementations are strictly **BLOCKED** pending receipt of official provider specifications.
3. **Mobile Implementation Blocker**: Mobile implementation is deferred until the dedicated Phase 8 Mobile Master Prompt is provided.
4. **Traceability**: All functional and non-functional requirements must bear a permanent ID (`REQ-XXX`), tracked in [REQUIREMENTS.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/REQUIREMENTS.md).
