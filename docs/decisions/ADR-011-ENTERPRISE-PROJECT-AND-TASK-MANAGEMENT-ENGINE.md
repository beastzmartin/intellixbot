# ADR-011: Enterprise Project & Task Management Engine Architecture

## Status
**ACCEPTED & IMPLEMENTED** (Phase 4 — MASTER PROMPT 05)

## Context
The Advanced Task Management Platform requires an enterprise-grade, high-concurrency Project and Task Management Engine capable of matching modern productivity systems (ClickUp, Asana, Linear, Monday.com) while maintaining server-authoritative state, strict multi-tenant isolation, recursive subtask hierarchies, and rich extensibility without compromising data integrity or performance.

## Architectural Decisions

### 1. Unified Modular Monolith Backend
All task, project, folder, status, and attribute operations reside exclusively in `backend/src/modules/` with the centralized NestJS backend acting as the single source of truth. Frontend clients are presentation layers and untrusted.

### 2. Human-Readable Task Identifiers
Tasks utilize atomic per-project integer counter generation (`project.taskCounter += 1`) producing predictable, memorable keys (e.g. `PROJ-101`, `PROJ-102`), with unique workspace-level indexing (`[workspaceId, taskKey]`). Personal inbox tasks use `TASK-{counter}`.

### 3. Recursive Hierarchy with Cycle & Depth Constraints
Subtasks are genuine recursive `Task` entities linked via `parentTaskId`. Nested hierarchy is strictly enforced:
- Self-parenting is prohibited (`taskId !== parentTaskId`).
- Circular parent-child paths (e.g. A -> B -> A) are blocked via iterative path traversal.
- Maximum nesting depth is hard-capped at 5 levels.
- Progress roll-up is server-authoritative (`progressStrategy: 'SUBTASK_BASED'`).

### 4. Semantic Status Categories & Workflows
Custom statuses are mapped to stable underlying lifecycle categories (`NOT_STARTED`, `ACTIVE`, `DONE`, `CANCELLED`). Transitions automatically manage server completion timestamps (`completedAt = new Date()` or `null`).

### 5. Optimistic Concurrency Control (OCC)
All task records include an integer `version` field incremented atomically on every mutation. Clients submitting updates can supply `expectedVersion`. If `task.version !== expectedVersion`, the server aborts the mutation with `409 Conflict: TASK_VERSION_CONFLICT`.

### 6. Dependency Graph with Cycle Detection
Dependencies (`TaskDependency`) support formal constraints (`FINISH_TO_START`, `START_TO_START`, `FINISH_TO_FINISH`, `START_TO_FINISH`). Before linking task A as predecessor of task B, depth-first search verifies that A cannot be reached from B, preventing deadlocks.

### 7. Server-Authoritative Time Tracking
Live timer tracking strictly enforces a maximum of 1 active timer per user platform-wide (`endedAt: null, entryType: 'TIMER'`). Start/stop operations rely exclusively on server timestamps, calculating `durationSeconds` on the server to prevent client tampering.

### 8. Extensibility: Custom Fields & JSONB Values
Custom fields are defined once per workspace/project with strong types (`TEXT`, `NUMBER`, `CURRENCY`, `DATE`, `SINGLE_SELECT`, `CHECKBOX`, etc.). Task values are validated against field types before persistence.

## Consequences
- **Positive**: Resilient to race conditions, zero circular dependency bugs, predictable task keys, flexible custom fields, robust enterprise multi-tenancy.
- **Negative**: Graph cycle checks and depth validation require additional database read queries during link mutations (mitigated by indexed lookups).
