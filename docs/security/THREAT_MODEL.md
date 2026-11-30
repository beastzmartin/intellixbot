# STRIDE Threat Model & Security Controls

## 1. STRIDE Threat Assessment

| Threat Vector | Target Component | Attack Scenario | Implemented Mitigation Control |
| :--- | :--- | :--- | :--- |
| **Spoofing** | Auth / OTP Gateway | Attacker attempts to forge phone number or replay expired OTP. | E.164 phone verification, cryptographic OTP hashing, 5-minute TTL, single-use token invalidation. |
| **Tampering** | API / Task State | Concurrent task manipulation or parameter tampering. | Entity optimistic lock versioning, strict input DTO validation, parameter binding in SQL queries. |
| **Repudiation** | Audit / Activity | User deletes project and denies action. | Append-only immutable `audit_events` and `task_activity_logs` tables recording actor, IP, and timestamp. |
| **Information Disclosure** | Multi-Tenant Data | Cross-workspace BOLA/IDOR attempt accessing `/api/v1/tasks/:id` of competitor. | Mandatory tenant isolation middleware filtering every query by verified `workspace_id`. |
| **Denial of Service** | OTP / Search API | SMS toll fraud or high-frequency full-text search exhaustion. | Redis token bucket rate limiting on SMS endpoints; query pagination and execution timeouts. |
| **Elevation of Privilege** | RBAC Engine | Guest user sends payload containing `role: "ADMIN"`. | Strict DTO whitelisting rejecting unauthorized fields; role transitions restricted to workspace Owners. |

---

## 2. Secure Coding Invariants

1. **Never Trust Client Identifiers**: Never trust `workspaceId` passed in the URL body; always resolve and match against the session token.
2. **XSS Neutralization**: Use DOMPurify on markdown descriptions; enforce strict Content Security Policy (`script-src 'self'`).
3. **No Direct Object Exposure**: S3 file keys are never exposed directly to clients; file retrieval requires authenticated short-lived pre-signed URLs (15-min expiry).
