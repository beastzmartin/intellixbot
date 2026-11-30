# Advanced Task & Project Engine Architecture

## 1. System Overview
The Advanced Task Management Engine provides the foundational data modeling, workflow mechanics, and business logic execution for projects, task lists, tasks, subtasks, checklists, and time tracking.

```mermaid
graph TD
  WS[Workspace] --> PROJ[Projects]
  WS --> INBOX[Personal Quick Capture Inbox]
  WS --> STATUSES[Custom Task Statuses]
  WS --> LABELS[Workspace Labels]
  WS --> CF[Custom Field Definitions]

  PROJ --> FOLDERS[Project Folders (Max Depth 5)]
  FOLDERS --> LISTS[Task Lists]
  PROJ --> LISTS

  LISTS --> TASKS[Tasks (PROJ-101, version, sortOrder)]
  TASKS --> SUBTASKS[Recursive Subtasks (Max Depth 5)]
  TASKS --> CHECKLISTS[Checklists & Items]
  TASKS --> ASSIGN[Multi-Assignee Memberships]
  TASKS --> WATCH[Task Watchers]
  TASKS --> DEPS[Graph Dependencies (DFS Cycle Checked)]
  TASKS --> TIMERS[Server-Authoritative Time Entries]
  TASKS --> CFVALS[Typed Custom Field Values]
  TASKS --> AUDIT[Task Activity Timeline]
```

## 2. Core Entities & Constraints

### A. Projects & Folders
- **Projects**: Scoped to workspace, holds atomic `taskCounter`, slug, visibility, identifier prefix.
- **Folders**: Organizational groupings within projects, nestable up to 5 levels with cycle prevention.

### B. Task Lists
- Containers for tasks (e.g. Sprints, Backlog, Daily Tasks).
- Includes personal quick capture Inbox (`isInbox: true`, `projectId: null`).

### C. Tasks & Subtasks
- **Human-Readable Key**: `taskKey = ${project.identifierPrefix}-${taskNumber}`.
- **Optimistic Concurrency**: `version` token increments on every mutation. Throw `409 Conflict: TASK_VERSION_CONFLICT` on mismatch.
- **Subtask Hierarchy**: Checked iteratively for circular loops and max depth 5.
- **Progress Roll-Up**: Automated recalculation when parent has `progressStrategy === 'SUBTASK_BASED'`.

### D. Time Tracking
- Strict single active timer constraint per user across the entire platform.
- Server-authoritative start/stop duration computation.
