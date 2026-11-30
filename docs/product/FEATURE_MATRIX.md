# Exhaustive Feature Matrix & Release Planning

## 1. Feature Classification & Governance

Every feature candidate is cataloged with its unique ID, functional category, priority, requirement status, and implementation status.

- **Requirement Statuses**: `CONFIRMED`, `PROPOSED`, `APPROVED`, `DEFERRED`, `BLOCKED`
- **Implementation Statuses**: `NOT_STARTED`, `IN_PROGRESS`, `IMPLEMENTED`, `VERIFIED`, `BLOCKED`
- **Priorities**: `P0` (Foundation), `P1` (Release Core), `P2` (Advanced), `P3` (Future / AI)

---

## 2. Comprehensive Feature Matrix

| ID | Feature Name | Category | Priority | Req Status | Impl Status | Target Phase |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **FT-AUTH-01** | Mobile Number Input & E.164 Validation | Auth | P0 | `CONFIRMED` | `NOT_STARTED` | Phase 2 |
| **FT-AUTH-02** | OTP Dispatch & Pluggable Provider Gateway | Auth | P0 | `CONFIRMED` | `BLOCKED` | Phase 2 |
| **FT-AUTH-03** | OTP Verification & Token Issuance | Auth | P0 | `CONFIRMED` | `BLOCKED` | Phase 2 |
| **FT-AUTH-04** | Rate Limiting & Cooldown Protection | Auth | P0 | `PROPOSED` | `NOT_STARTED` | Phase 2 |
| **FT-AUTH-05** | Multi-Device Active Session Management | Auth | P1 | `PROPOSED` | `NOT_STARTED` | Phase 2 |
| **FT-AUTH-06** | Remote Session Revocation & Logout All | Auth | P1 | `PROPOSED` | `NOT_STARTED` | Phase 2 |
| **FT-AUTH-07** | Account Deactivation & 30-day Deletion | Auth | P2 | `PROPOSED` | `NOT_STARTED` | Phase 2 |
| **FT-USER-01** | User Profile Setup (Name, Avatar, Bio) | User | P0 | `CONFIRMED` | `NOT_STARTED` | Phase 2 |
| **FT-USER-02** | Timezone & Locale Preferences | User | P0 | `CONFIRMED` | `NOT_STARTED` | Phase 2 |
| **FT-ORG-01** | Organization Creation & Multi-Tenancy | Workspace | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-ORG-02** | Workspace Switching & Personal Workspace | Workspace | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-ORG-03** | Member Invitations (Link & Phone) | Workspace | P1 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-ORG-04** | Role-Based Access Control (RBAC) | Workspace | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-TASK-01** | Task Creation, Quick Add (`C` shortcut) | Task | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-TASK-02** | Nested Subtasks (Arbitrary depth / 5 levels)| Task | P1 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-TASK-03** | Rich-Text Task Description (Markdown/Tiptap)| Task | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-TASK-04** | Multiple Assignees & Watchers | Task | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-TASK-05** | Priority Levels (Urgent, High, Medium, Low) | Task | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-TASK-06** | Custom Statuses & Workflow Stages | Task | P1 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-TASK-07** | Start Dates, Due Dates & Time Limits | Task | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-TASK-08** | Recurring Tasks Engine (Daily, Weekly, Cron)| Task | P1 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-TASK-09** | Task Dependencies (Blocking / Blocked By) | Task | P1 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-TASK-10** | Custom Fields (Dropdown, Number, Date, Text)| Task | P2 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-TASK-11** | Bulk Actions (Multi-select status, delete) | Task | P1 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-TASK-12** | Soft Delete, Trash Bin & Recovery | Task | P0 | `PROPOSED` | `NOT_STARTED` | Phase 4 |
| **FT-VIEW-01** | High-Density Virtualized List View | Views | P0 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-VIEW-02** | Interactive Kanban Board (Drag-and-Drop) | Views | P0 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-VIEW-03** | Compact Table / Spreadsheet View | Views | P1 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-VIEW-04** | Calendar View (Day, Week, Month) | Views | P1 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-VIEW-05** | Timeline / Gantt Chart View | Views | P2 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-VIEW-06** | Smart Views (My Tasks, Today, Overdue) | Views | P0 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-COL-01** | Real-Time Live State Synchronization | Collab | P0 | `PROPOSED` | `NOT_STARTED` | Phase 6 |
| **FT-COL-02** | Task Comments, Threads & @Mentions | Collab | P0 | `PROPOSED` | `NOT_STARTED` | Phase 6 |
| **FT-COL-03** | File & Image Attachments (S3 / CDN) | Collab | P0 | `PROPOSED` | `NOT_STARTED` | Phase 6 |
| **FT-COL-04** | Real-Time Presence & Typing Indicators | Collab | P1 | `PROPOSED` | `NOT_STARTED` | Phase 6 |
| **FT-NOT-01** | Centralized In-App Notification Center | Notif | P0 | `PROPOSED` | `NOT_STARTED` | Phase 6 |
| **FT-NOT-02** | Web & Mobile Push Notification Dispatch | Notif | P1 | `PROPOSED` | `NOT_STARTED` | Phase 6 |
| **FT-SRC-01** | Universal Command Palette (`Cmd+K`) | Search | P0 | `PROPOSED` | `NOT_STARTED` | Phase 3 |
| **FT-SRC-02** | Full-Text Search across Tasks & Comments | Search | P1 | `PROPOSED` | `NOT_STARTED` | Phase 5 |
| **FT-AUT-01** | Trigger-Condition-Action Automation Engine| Auto | P2 | `PROPOSED` | `NOT_STARTED` | Phase 7 |
| **FT-REP-01** | Personal Productivity Dashboard & Stats | Reports | P1 | `PROPOSED` | `NOT_STARTED` | Phase 7 |
| **FT-REP-02** | Team Workload Management & Capacity | Reports | P2 | `PROPOSED` | `NOT_STARTED` | Phase 7 |
| **FT-AI-01** | Natural Language Quick Task Scheduler | AI | P3 | `PROPOSED` | `NOT_STARTED` | Phase 11 |
| **FT-AI-02** | Automated Subtask Generation from Prompt | AI | P3 | `PROPOSED` | `NOT_STARTED` | Phase 11 |
| **FT-AI-03** | Project Health & Progress Summarization | AI | P3 | `PROPOSED` | `NOT_STARTED` | Phase 11 |
