# Centralized Backend Architecture Blueprint

## 1. Modular Monolith Architecture

The backend is structured as an **API-first Modular Monolith**. It guarantees clear separation of concerns, strong domain boundaries, and high testability without the operational friction of distributed microservices.

```
backend/
├── src/
│   ├── app.module.ts              # Root composition module
│   ├── main.ts                    # Bootstrap entry point
│   │
│   ├── common/                    # Cross-cutting concerns & shared infrastructure
│   │   ├── config/                # Environment validation & configuration
│   │   ├── decorators/            # Auth, Workspace, CurrentUser decorators
│   │   ├── exceptions/            # RFC 7807 Problem Details filter
│   │   ├── guards/                # AuthGuard, TenantGuard, RBACGuard
│   │   ├── interceptors/          # Logging, Transform, Timeout interceptors
│   │   ├── pipes/                 # Zod / Class-validator validation pipes
│   │   └── utils/                 # Cryptographic helpers, phone normalization
│   │
│   ├── core/                      # Core infrastructure modules
│   │   ├── database/              # PostgreSQL client, connection pool, migrations
│   │   ├── redis/                 # Redis client, caching helper, pub/sub client
│   │   ├── queue/                 # BullMQ job queue manager
│   │   └── websocket/             # WebSocket gateway & channel manager
│   │
│   └── modules/                   # Independent Domain Modules
│       ├── auth/                  # Authentication, OTP, session management
│       ├── users/                 # User profiles, preferences, avatars
│       ├── organizations/         # Organizations, workspaces, membership
│       ├── teams/                 # Team collections within workspaces
│       ├── projects/              # Projects, folders, and task lists
│       ├── tasks/                 # Tasks, subtasks, priorities, statuses
│       ├── custom-fields/         # Dynamic custom field definitions & values
│       ├── comments/              # Task discussions, mentions, attachments
│       ├── notifications/         # Notification ingestion & dispatch
│       ├── automations/           # Trigger-condition-action workflow engine
│       ├── search/                # Full-text search and filtering engine
│       └── audit-logs/            # Immutable compliance audit log recording
```

---

## 2. Exhaustive Domain Module Breakdown

| Module | Core Responsibility | Data Ownership | Inbound Dependencies | Outbound Events |
| :--- | :--- | :--- | :--- | :--- |
| **`auth`** | Mobile OTP verification, session generation, JWT issuance, device tracking, token revocation | `users`, `sessions`, `refresh_tokens`, `otp_challenges` | `users` | `auth.session.created`, `auth.session.revoked` |
| **`users`** | Profile management, display names, avatars, locale & timezone preferences | `users`, `user_preferences` | `auth` | `user.profile.updated` |
| **`organizations`** | Org/Workspace multi-tenancy, member invitations, workspace roles | `organizations`, `workspaces`, `workspace_members` | `users` | `workspace.created`, `member.invited` |
| **`projects`** | Project containers, folders, task lists, project-level permissions | `projects`, `folders`, `task_lists` | `organizations` | `project.created`, `project.archived` |
| **`tasks`** | Task entity lifecycle, parent-child subtasks, dependencies, assignees, dates | `tasks`, `task_assignees`, `task_dependencies`, `task_tags` | `projects`, `users`, `organizations` | `task.created`, `task.updated`, `task.deleted`, `task.status_changed` |
| **`custom-fields`** | Dynamic schema definition and values per workspace/project | `custom_field_definitions`, `custom_field_values` | `organizations`, `tasks` | `custom_field.updated` |
| **`comments`** | Task discussions, replies, markdown content, @mentions parsing | `comments`, `comment_mentions`, `attachments` | `tasks`, `users` | `comment.created`, `user.mentioned` |
| **`notifications`** | In-app notification inbox, push payload generation, notification settings | `notifications`, `notification_preferences` | `users`, `tasks`, `comments` | `notification.dispatched` |
| **`automations`** | Execution of user-defined event triggers (e.g., auto-assign, status shift) | `automation_rules`, `automation_logs` | `tasks`, `projects` | `automation.executed` |
| **`search`** | Scoped full-text search across tasks, comments, and project entities | Read-only access to domain tables / search indexes | All modules | None |
| **`audit-logs`** | Write-only immutable compliance and activity logging | `audit_events`, `task_activity_logs` | All modules | None |

---

## 3. Layered Module Architecture (Inside Each Module)

Every domain module enforces four distinct internal layers:

```
+-------------------------------------------------------------+
| 1. Transport Layer (Controllers & WebSocket Handlers)       |
|    - HTTP routing, request deserialization, OpenAPI specs  |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| 2. Guard & Validation Layer (Pipes, Guards & DTOs)          |
|    - Tenant validation, permission checks, Zod schema check |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| 3. Domain Service Layer (Pure Business Logic)               |
|    - Enforces business rules, transactions, event emission  |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| 4. Data Access Layer (Repositories & Query Builders)        |
|    - Typed SQL queries, tenant filtering, database models  |
+-------------------------------------------------------------+
```

---

## 4. Module Boundary Enforcement Rules

1. **No Cross-Module Database Joins**: Direct joins between tables owned by different modules are prohibited. Data aggregation occurs at the service layer or via pre-materialized views.
2. **Event-Driven Decoupling**: Side effects (e.g., sending a notification when a task is assigned) MUST be dispatched via asynchronous domain events rather than direct synchronous service calls.
3. **Circular Dependency Prevention**: If Module A requires Module B, Module B must never import Module A. CI lint tools (`eslint-plugin-import` or `madge`) will fail the build on circular imports.
