# Real-Time Synchronization & Conflict Resolution Blueprint

## 1. Real-Time Synchronization Architecture

The platform provides seamless real-time synchronization across Web, Android, and iOS clients using a centralized, event-driven WebSocket bus backed by Redis Pub/Sub.

```mermaid
sequenceDiagram
    autonumber
    actor Alice as Alice (Web Frontend)
    participant API as Backend API
    participant DB as PostgreSQL
    participant REDIS as Redis Pub/Sub
    participant WS as WebSocket Hub
    actor Bob as Bob (Mobile Client)

    Alice->>API: PATCH /api/v1/tasks/123 { status: "DONE", version: 4 }
    Note over API: 1. Validate permissions<br/>2. Verify entity version
    API->>DB: UPDATE tasks SET status='DONE', version=5 WHERE id=123 AND version=4
    DB-->>API: 1 row updated (Success)
    API-->>Alice: HTTP 200 { status: "DONE", version: 5 }
    
    API->>REDIS: PUBLISH workspace:abc { event: "task.updated", taskId: 123, status: "DONE", version: 5 }
    REDIS->>WS: Broadcast to cluster subscribers
    WS-->>Bob: WS Event: task.updated { taskId: 123, status: "DONE", version: 5 }
    Note over Bob: Optimistic state update<br/>Local cache patched
```

---

## 2. Real-Time Channel Hierarchy

Clients subscribe to real-time event streams through hierarchical channels:
- `user:{userId}`: Private channel for personal notifications, assignment alerts, and session revocations.
- `workspace:{workspaceId}`: Workspace-wide events (workspace updates, project creation, member changes).
- `project:{projectId}`: Project-scoped task creation, list reordering, view modifications.
- `task:{taskId}`: High-frequency task updates, live comments, user presence (viewing/typing indicators).

---

## 3. Optimistic UI Updates & Deterministic Conflict Resolution

To provide zero-latency interaction, clients immediately render mutations locally before the backend HTTP response arrives.

### Conflict Resolution Strategy:
1. **Entity Versioning**: Every mutable entity (Task, Project, List) has an incrementing integer `version` field.
2. **Optimistic Locking**: State-mutating API requests supply the current version known to the client.
3. **Conflict Detection**:
   - If `incoming_version == current_db_version`: The update applies, `version` increments to `version + 1`, and the event is broadcast.
   - If `incoming_version < current_db_version`: A concurrent modification occurred. The server rejects the request with `HTTP 409 Conflict` containing the current authoritative entity state.
4. **Client Recovery**:
   - The client rolls back the optimistic mutation.
   - The client re-renders with the authoritative state returned in the 409 payload.
   - A non-intrusive toast informs the user: *"Task was modified by another team member. Reverted to latest."*
5. **Field-Level Last-Write-Wins (LWW)**: For non-destructive attributes (e.g., adding a tag or editing a description paragraph), field-level timestamps permit automated non-destructive merges where feasible.
