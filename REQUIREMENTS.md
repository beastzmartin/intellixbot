# Comprehensive Functional & Non-Functional Requirements

## 1. Requirement Governance & Taxonomy

Requirements are tracked using unique identifiers (`REQ-[DOMAIN]-[NUM]`) and strict lifecycle statuses:

### Requirement Statuses
- `CONFIRMED`: Explicitly mandated by the project owner.
- `PROPOSED`: Architecturally planned; awaiting explicit owner sign-off.
- `APPROVED`: Formally reviewed and scheduled for active sprint development.
- `DEFERRED`: Valid requirement postponed to a future phase.
- `BLOCKED`: Work cannot proceed due to external missing documentation/dependency.
- `REJECTED`: Formally discarded.

### Implementation Statuses
- `NOT_STARTED` | `IN_PROGRESS` | `IMPLEMENTED` | `TESTING` | `VERIFIED` | `BLOCKED`

### Priorities
- `P0`: Critical Foundation (Must-have for system viability)
- `P1`: Essential Release Feature (Standard commercial capability)
- `P2`: Advanced Feature (Differentiation / power-user tool)
- `P3`: Future Enhancement (Long-term roadmap)

---

## 2. Initially Confirmed Foundational Requirements (Mandated by Owner)

| ID | Description | Priority | Req Status | Impl Status | Dependencies |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-CORE-001** | Advanced Task Management Platform delivering high-performance personal & enterprise productivity. | P0 | `CONFIRMED` | `NOT_STARTED` | Phase 0 Blueprint |
| **REQ-CORE-002** | Independent, centralized, API-first backend acting as single source of truth. | P0 | `CONFIRMED` | `NOT_STARTED` | None |
| **REQ-CORE-003** | Independent web frontend application communicating strictly via documented APIs. | P0 | `CONFIRMED` | `NOT_STARTED` | REQ-CORE-002 |
| **REQ-CORE-004** | Separate mobile frontend codebase supporting Android and iOS (not a WebView wrapper). | P0 | `CONFIRMED` | `NOT_STARTED` | Mobile Prompt (Phase 8) |
| **REQ-CORE-005** | Primary authentication mechanism is Mobile Number + OTP verification. | P0 | `CONFIRMED` | `BLOCKED` | OTP Provider Docs |
| **REQ-CORE-006** | Dedicated mobile application implementation deferred until explicit Phase 8 prompt. | P0 | `CONFIRMED` | `BLOCKED` | Mobile Master Prompt |
| **REQ-CORE-007** | Persistent, repository-based AI memory system (`.ai/`) for multi-session agent persistence. | P0 | `CONFIRMED` | `IMPLEMENTED` | None |
| **REQ-CORE-008** | Documentation-first development methodology prior to application code scaffolding. | P0 | `CONFIRMED` | `IMPLEMENTED` | Phase 0 |

---

## 3. Functional Requirements Matrix

### 3.1 Authentication, Identity & Access (AUTH)
| ID | Requirement | Priority | Req Status | Impl Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-AUTH-001** | International mobile phone number validation with E.164 country code formatting. | P0 | `CONFIRMED` | `NOT_STARTED` | Client & server validation |
| **REQ-AUTH-002** | Pluggable, provider-independent OTP dispatch and verification service. | P0 | `CONFIRMED` | `BLOCKED` | Pending vendor API specs |
| **REQ-AUTH-003** | OTP rate limiting: max 3 requests per 10 mins per number; 60s resend cooldown. | P0 | `PROPOSED` | `NOT_STARTED` | Redis token bucket |
| **REQ-AUTH-004** | Brute force defense: 5 failed attempts per OTP invalidates code; IP rate limits. | P0 | `PROPOSED` | `NOT_STARTED` | Security requirement |
| **REQ-AUTH-005** | Secure session management: short-lived access JWT (15m) + rotating refresh token (30d). | P0 | `PROPOSED` | `NOT_STARTED` | HttpOnly cookies on web |
| **REQ-AUTH-006** | Multi-device session tracking: view active sessions, device OS, IP, and remote revocation. | P1 | `PROPOSED` | `NOT_STARTED` | Device fingerprinting |
| **REQ-AUTH-007** | Secure user profile onboarding: display name, avatar, timezone, locale after OTP verify. | P0 | `CONFIRMED` | `NOT_STARTED` | First-time user detection |
| **REQ-AUTH-008** | Account deactivation and GDPR-compliant account deletion workflow. | P1 | `PROPOSED` | `NOT_STARTED` | Soft-delete with 30d purge |

### 3.2 Organizations, Workspaces & Tenancy (TENANT)
| ID | Requirement | Priority | Req Status | Impl Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-TEN-001** | Multi-tenant organization structure supporting multiple independent workspaces. | P0 | `PROPOSED` | `NOT_STARTED` | Strict data partitioning |
| **REQ-TEN-002** | Personal workspace automatically created upon user onboarding. | P0 | `PROPOSED` | `NOT_STARTED` | Zero configuration start |
| **REQ-TEN-003** | Team workspaces with invite links, domain whitelist, and role assignments. | P1 | `PROPOSED` | `NOT_STARTED` | Workspace member table |
| **REQ-TEN-004** | Granular RBAC: Owner, Admin, Member, Guest/Viewer per workspace and project. | P0 | `PROPOSED` | `NOT_STARTED` | ABAC extensions later |
| **REQ-TEN-005** | Seamless workspace switching with client-side context preservation. | P1 | `PROPOSED` | `NOT_STARTED` | Fast state swap |

### 3.3 Task & Project Management (TASK)
| ID | Requirement | Priority | Req Status | Impl Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-TASK-001** | Hierarchical containment: Organization -> Workspace -> Project -> Folder -> List -> Task -> Subtask. | P0 | `PROPOSED` | `NOT_STARTED` | Nested data modeling |
| **REQ-TASK-002** | Task attributes: Title, rich text description (Markdown/ProseMirror), priority, due date, start date. | P0 | `PROPOSED` | `NOT_STARTED` | Core entity |
| **REQ-TASK-003** | Unlimited depth or bounded 5-level nested subtasks. | P1 | `PROPOSED` | `NOT_STARTED` | Recursive CTE queries |
| **REQ-TASK-004** | Multiple assignees, watchers/followers, and dynamic tags/labels. | P0 | `PROPOSED` | `NOT_STARTED` | Relational join tables |
| **REQ-TASK-005** | Custom task statuses with user-defined workflow states (Backlog, Todo, In Progress, Review, Done). | P1 | `PROPOSED` | `NOT_STARTED` | Workflow engine |
| **REQ-TASK-006** | Task dependencies: Blocking, Blocked by, Relates to with circular dependency validation. | P1 | `PROPOSED` | `NOT_STARTED` | Directed graph checks |
| **REQ-TASK-007** | Recurring task generator: Daily, weekly, monthly, custom cron-like schedules. | P1 | `PROPOSED` | `NOT_STARTED` | Background worker |
| **REQ-TASK-008** | Task checklists with drag-and-drop reordering and item completion tracking. | P1 | `PROPOSED` | `NOT_STARTED` | Lightweight sub-items |
| **REQ-TASK-009** | Custom fields engine: Text, Number, Dropdown, Date, Checkbox, Formula. | P2 | `PROPOSED` | `NOT_STARTED` | JSONB or EAV model |
| **REQ-TASK-010** | Bulk actions: Multi-select tasks for status update, assignee reassignment, due date, archive. | P1 | `PROPOSED` | `NOT_STARTED` | Batch API operations |
| **REQ-TASK-011** | Task history & activity audit log: Immutable chronological record of every field change. | P1 | `PROPOSED` | `NOT_STARTED` | Event stream |
| **REQ-TASK-012** | Soft deletion, recycle bin, and 30-day recovery window. | P0 | `PROPOSED` | `NOT_STARTED` | `deleted_at` timestamp |

### 3.4 Task Views & Visualizations (VIEW)
| ID | Requirement | Priority | Req Status | Impl Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-VIEW-001** | List View: High-density, virtualized list with inline editing and multi-level grouping. | P0 | `PROPOSED` | `NOT_STARTED` | Virtual scroll |
| **REQ-VIEW-002** | Kanban Board View: Drag-and-drop column cards grouped by status, priority, or assignee. | P0 | `PROPOSED` | `NOT_STARTED` | Optimistic reorder |
| **REQ-VIEW-003** | Table / Spreadsheet View: Compact grid with customizable column visibility and sorting. | P1 | `PROPOSED` | `NOT_STARTED` | High performance table |
| **REQ-VIEW-004** | Calendar View: Month, week, day views with drag-to-reschedule support. | P1 | `PROPOSED` | `NOT_STARTED` | Date engine |
| **REQ-VIEW-005** | Timeline / Gantt View: Visual dependency lines, critical path, milestone tracking. | P2 | `PROPOSED` | `NOT_STARTED` | Canvas / SVG rendering |
| **REQ-VIEW-006** | Default Smart Views: "My Tasks", "Today", "Upcoming", "Overdue", "Completed". | P0 | `PROPOSED` | `NOT_STARTED` | Pre-indexed queries |
| **REQ-VIEW-007** | Custom Saved Views: User-defined filter/sort/group combinations with private/shared scope. | P1 | `PROPOSED` | `NOT_STARTED` | Saved view entity |

### 3.5 Real-Time Collaboration & Synchronization (COLLAB)
| ID | Requirement | Priority | Req Status | Impl Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-COL-001** | Bi-directional WebSocket event bus for instant task state propagation across connected clients. | P0 | `PROPOSED` | `NOT_STARTED` | Redis pub/sub backbone |
| **REQ-COL-002** | Task comments with rich text, file attachments, and @user mentions. | P0 | `PROPOSED` | `NOT_STARTED` | Mention parser |
| **REQ-COL-003** | Real-time presence indicators (viewing/editing avatar bubbles on task details). | P1 | `PROPOSED` | `NOT_STARTED` | Redis ephemeral keys |
| **REQ-COL-004** | Optimistic UI updates on Web and Mobile with rollback on server rejection. | P0 | `PROPOSED` | `NOT_STARTED` | Local state buffers |
| **REQ-COL-005** | Deterministic conflict resolution using server timestamping and Last-Write-Wins (LWW) or version vectors. | P0 | `PROPOSED` | `NOT_STARTED` | Version fields on entities |

### 3.6 Search, Navigation & Filtering (SEARCH)
| ID | Requirement | Priority | Req Status | Impl Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-SRC-001** | Command Palette (`Cmd+K` / `Ctrl+K`) for rapid navigation, action execution, and task jump. | P0 | `PROPOSED` | `NOT_STARTED` | Desktop power tool |
| **REQ-SRC-002** | Global full-text search across tasks, subtasks, descriptions, comments, and projects. | P1 | `PROPOSED` | `NOT_STARTED` | Postgres tsvector or Meilisearch |
| **REQ-SRC-003** | Permission-aware search results ensuring zero data leak across workspaces. | P0 | `PROPOSED` | `NOT_STARTED` | Scoped queries |

### 3.7 Notifications (NOTIF)
| ID | Requirement | Priority | Req Status | Impl Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-NOT-001** | Centralized notification ingestion engine supporting In-App, Web Push, and Mobile Push. | P0 | `PROPOSED` | `NOT_STARTED` | Notification queue |
| **REQ-NOT-002** | Trigger events: Task assignment, due date reminder, mention, comment, dependency unblock. | P0 | `PROPOSED` | `NOT_STARTED` | Event listener |
| **REQ-NOT-003** | User notification preferences matrix (channel selection per event type). | P1 | `PROPOSED` | `NOT_STARTED` | Preferences table |

### 3.8 Workflow Automations & Reports (AUTO)
| ID | Requirement | Priority | Req Status | Impl Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **REQ-AUT-001** | Trigger-Condition-Action automation engine (e.g., When Status->Done, notify lead). | P2 | `PROPOSED` | `NOT_STARTED` | Async execution worker |
| **REQ-AUT-002** | Personal productivity dashboards (velocity, completion rate, overdue volume). | P1 | `PROPOSED` | `NOT_STARTED` | Analytics aggregation |
| **REQ-AUT-003** | Team workload management view (capacity per member based on estimated hours). | P2 | `PROPOSED` | `NOT_STARTED` | Resource planning |

---

## 4. Non-Functional Requirements (NFR)

### 4.1 Performance & Latency
- **NFR-PERF-001**: API Response Time: 95th percentile (P95) read latency < 100ms; write latency < 200ms under standard operational load.
- **NFR-PERF-002**: Real-time Propagation: Real-time WebSocket event broadcast to connected clients < 250ms globally.
- **NFR-PERF-003**: Frontend Web Load: Initial Contentful Paint (FCP) < 1.2s; Largest Contentful Paint (LCP) < 2.0s; Time to Interactive (TTI) < 2.5s.
- **NFR-PERF-004**: Virtualization: Lists and Kanban boards must render 10,000+ items smoothly at 60fps using DOM virtualization.

### 4.2 Security & Data Protection
- **NFR-SEC-001**: Strict multi-tenant isolation; all queries enforce tenant and workspace authorization boundaries.
- **NFR-SEC-002**: Encryption in Transit: Mandatory TLS 1.3 for all HTTP and WebSocket traffic.
- **NFR-SEC-003**: Encryption at Rest: AES-256 encryption on relational database storage and object attachments.
- **NFR-SEC-004**: Zero Secret Leakage: Zero plaintext storage of passwords, OTP secrets, or API vendor keys.
- **NFR-SEC-005**: OWASP Top 10 mitigation: Automated CSP headers, strict input sanitization, CSRF defenses, parameter binding.

### 4.3 Availability & Scalability
- **NFR-AVAIL-001**: System availability target of 99.9% uptime (excluding scheduled maintenance).
- **NFR-AVAIL-002**: Horizontal elasticity: Stateless backend service layer capable of scale-out behind an API load balancer.
- **NFR-AVAIL-003**: Database resilience: Primary-replica architecture with automated failover and 15-minute point-in-time recovery (PITR).
