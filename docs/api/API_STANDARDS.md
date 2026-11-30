# REST API Design Standards & Conventions

## 1. API Architecture Principles

- **Resource-Oriented RESTful URLs**: Nouns, pluralized, lowercase, with kebab-case multi-word paths.
- **Strict Semantic Versioning**: Prefix `/api/v1/` for all production endpoints.
- **JSON Serialization**: Standard UTF-8 `application/json` payload format with camelCase keys.
- **Idempotency Support**: Support for `Idempotency-Key: <UUID>` header on state-mutating requests (`POST`, `PATCH`).

---

## 2. Standard Endpoint Taxonomy

```
Authentication:
POST   /api/v1/auth/otp/request            # Initiate mobile OTP challenge
POST   /api/v1/auth/otp/verify             # Verify OTP & issue session/tokens
POST   /api/v1/auth/refresh                # Rotate access token via refresh token
POST   /api/v1/auth/logout                 # Revoke current session
POST   /api/v1/auth/logout-all             # Revoke all active user sessions

Users & Sessions:
GET    /api/v1/users/me                    # Get current user profile
PATCH  /api/v1/users/me                    # Update profile & preferences
GET    /api/v1/users/me/sessions           # List active multi-device sessions
DELETE /api/v1/users/me/sessions/:id       # Revoke specific device session

Workspaces & Projects:
GET    /api/v1/workspaces                  # List user's accessible workspaces
POST   /api/v1/workspaces                  # Create a new workspace
GET    /api/v1/workspaces/:wsId/projects   # List projects in workspace
POST   /api/v1/workspaces/:wsId/projects   # Create project in workspace

Tasks & Subtasks:
GET    /api/v1/workspaces/:wsId/tasks      # Filtered & paginated task query
POST   /api/v1/workspaces/:wsId/tasks      # Create task
GET    /api/v1/tasks/:taskId               # Retrieve single task with subtasks
PATCH  /api/v1/tasks/:taskId               # Update task fields (status, priority)
DELETE /api/v1/tasks/:taskId               # Soft delete task

Comments & Attachments:
GET    /api/v1/tasks/:taskId/comments      # List comments for task
POST   /api/v1/tasks/:taskId/comments      # Post a new comment
POST   /api/v1/tasks/:taskId/attachments   # Upload attachment (pre-signed URL)
```

---

## 3. Query Parameters: Pagination, Filtering & Sorting

1. **Cursor-Based Pagination** (Preferred for infinite virtual scrolling):
   - `?cursor=eyJpZCI6OTAyMX0&limit=50`
   - Response includes:
     ```json
     {
       "data": [...],
       "pageInfo": {
         "hasNextPage": true,
         "endCursor": "eyJpZCI6OTAyMn0",
         "totalCount": 1420
       }
     }
     ```
2. **Filtering Conventions**:
   - `?status=IN_PROGRESS,TODO&priority=HIGH&assigneeId=uuid`
3. **Sorting Conventions**:
   - `?sortBy=dueDate&sortOrder=asc`

---

## 4. Standard Response Envelope

All API responses follow a uniform JSON structure:

```json
{
  "success": true,
  "data": { ... },
  "meta": {
    "requestId": "req_8f1b9a23",
    "timestamp": "2026-11-26T16:00:00.000Z"
  }
}
```
