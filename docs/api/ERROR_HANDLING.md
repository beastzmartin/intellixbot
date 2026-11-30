# RFC 7807 Standardized Error Handling Architecture

## 1. Standard Error Schema (Problem Details)

All API error responses strictly comply with **RFC 7807 (Problem Details for HTTP APIs)** with `Content-Type: application/problem+json`. Raw internal error stack traces or raw database messages are NEVER returned to clients.

```json
{
  "type": "https://api.taskplatform.internal/errors/conflict-version",
  "title": "Optimistic Lock Conflict",
  "status": 409,
  "detail": "The task was modified by another user while you were editing.",
  "instance": "/api/v1/tasks/9021",
  "code": "CONCURRENT_MODIFICATION_DETECTED",
  "timestamp": "2026-11-26T16:00:00.000Z",
  "requestId": "req_8f1b9a23",
  "currentVersion": 5,
  "errors": [
    {
      "field": "version",
      "message": "Expected version 4, but current database version is 5."
    }
  ]
}
```

---

## 2. Standardized HTTP Status Code Mapping

| Status Code | Code Identifier | Description & Recovery Strategy |
| :--- | :--- | :--- |
| **400 Bad Request** | `MALFORMED_REQUEST` | Syntax error or invalid query parameter format. |
| **401 Unauthorized** | `INVALID_AUTH_TOKEN` | Token expired or invalid; client attempts refresh or prompts OTP. |
| **403 Forbidden** | `PERMISSION_DENIED` | Authenticated user lacks permission in this workspace. |
| **404 Not Found** | `RESOURCE_NOT_FOUND` | Entity does not exist or user lacks visibility in workspace. |
| **409 Conflict** | `CONCURRENT_MODIFICATION` | Version mismatch; trigger client state reconciliation. |
| **422 Unprocessable** | `VALIDATION_FAILED` | Payload schema validation failed (e.g., missing title). |
| **429 Too Many Req** | `RATE_LIMIT_EXCEEDED` | OTP or API rate limit exceeded; inspect `Retry-After` header. |
| **500 Internal Error** | `INTERNAL_SERVER_ERROR`| Unhandled server fault; logged to Sentry with `requestId`. |
