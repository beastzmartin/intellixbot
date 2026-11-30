# Asynchronous Event Standards & WebSocket Taxonomy

## 1. Event Message Architecture

All asynchronous messages broadcast via WebSockets or queued via Redis BullMQ follow a standardized event envelope format.

```json
{
  "eventId": "evt_7c8d9e0f",
  "eventType": "task.updated",
  "timestamp": "2026-11-26T16:00:00.000Z",
  "version": 1,
  "workspaceId": "ws_12345678",
  "actor": {
    "userId": "usr_998877",
    "displayName": "Sarah Connor"
  },
  "payload": {
    "taskId": "tsk_554433",
    "projectId": "prj_112233",
    "entityVersion": 4,
    "changes": {
      "status": {
        "old": "TODO",
        "new": "IN_PROGRESS"
      }
    }
  }
}
```

---

## 2. Event Registry Taxonomy

| Event Name | Channel Scoping | Trigger Condition | Intended Client Action |
| :--- | :--- | :--- | :--- |
| **`task.created`** | `project:{id}`, `workspace:{id}` | New task inserted into list | Append card to UI view |
| **`task.updated`** | `task:{id}`, `project:{id}` | Field modified (status, date) | Patch TanStack Query cache |
| **`task.deleted`** | `project:{id}`, `workspace:{id}` | Task soft-deleted | Animate card removal |
| **`comment.created`** | `task:{id}` | New comment posted | Append comment to thread |
| **`presence.joined`** | `task:{id}` | User opened task details panel | Display active avatar bubble |
| **`presence.left`** | `task:{id}` | User closed task panel | Remove avatar bubble |
| **`notification.pushed`**| `user:{id}` | Direct assignment / @mention | Display badge & OS notification |

---

## 3. Idempotency & Duplicate Protection

Every incoming event contains a unique `eventId`. Client state managers maintain an in-memory Set of processed event IDs within the last 60 seconds. Duplicate messages received via reconnection flushes are silently discarded.
