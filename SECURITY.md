# Security Architecture & Engineering Policies

## 1. Core Security Tenets

Security is engineered into the foundation of the Advanced Task Management Platform, adhering to the principle of **Zero-Trust Client Input** and **Defense-in-Depth**.

1. **Client Untrusted by Default**: All input from Web, Android, iOS, or external webhooks is considered hostile until cryptographically verified, schema-validated, and authorization-checked.
2. **Authoritative Server Enforcement**: Permissions, workspace isolation, and state validity are determined exclusively by server-side logic and authenticated tokens.
3. **Least Privilege (PoLP)**: Backend processes, database users, and application roles operate with the absolute minimum privileges required to execute their functions.
4. **Data Isolation Invariant**: Cross-tenant data leaks constitute a critical P0 failure. Every query must enforce organizational and workspace scoping.

---

## 2. Authentication & Credential Governance

### 2.1 Mobile Number & OTP Verification
- **Agnostic Dispatch Gateway**: The backend interfaces with SMS dispatch through a strict abstraction layer, ensuring no vendor secrets or raw credentials leak into core code.
- **Cryptographic Hashing**: OTP values are never stored in plaintext. They are salted and hashed (Argon2id or bcrypt) or stored transiently in encrypted Redis keyrings with 5-minute time-to-live (TTL).
- **Anti-Brute Force**: A maximum of 5 failed verification attempts is allowed per OTP challenge. Exceeding this limit immediately invalidates the OTP and enforces a 15-minute lock.
- **Rate Limiting**: Phone numbers and client IP addresses are constrained via token bucket algorithms (e.g., max 3 OTP dispatches per 10 minutes per MSISDN).

### 2.2 Token & Session Lifecycle
- **Access Tokens**: Short-lived JWTs (15-minute expiry) signed using asymmetric RSA/ECDSA keys. Contain user ID, active workspace ID, and role claims.
- **Refresh Tokens**: Long-lived cryptographic tokens (30-day expiry) stored in server-side session databases with absolute revocation capabilities and family rotation on reuse.
- **Web Storage**: Access tokens on Web are transported exclusively via `HttpOnly`, `Secure`, `SameSite=Strict` cookies to neutralize Cross-Site Scripting (XSS) extraction risks.
- **Mobile Storage**: Refresh tokens on Android and iOS must be stored in OS-level hardware-backed secure storage (`EncryptedSharedPreferences` / Keychain).

---

## 3. Data Protection & Cryptography

| Vector | Standard | Implementation |
| :--- | :--- | :--- |
| **Data in Transit** | TLS 1.3 / HTTPS / WSS | Strict Transport Security (HSTS) with 1-year max-age, includeSubDomains, preload. |
| **Data at Rest (DB)** | AES-256 | Managed database volume encryption and field-level encryption for sensitive PII. |
| **Object Storage** | Server-Side AES-256 | S3/GCS bucket policy restricting public access; all file downloads via pre-signed URLs. |
| **Secrets Management** | Zero File Storage | 12-factor environment variables injected via Vault / AWS Secrets Manager. Never committed to Git. |

---

## 4. Threat Surface Mitigations (OWASP Top 10)

- **Injection (SQLi, NoSQLi)**: Parameterized queries and ORM type-safe query builders (Kysely/Prisma) exclusively. Raw SQL string concatenation is strictly banned.
- **Broken Object Level Authorization (BOLA / IDOR)**: Every endpoint consuming an entity ID (`/api/v1/tasks/:id`) must verify that the entity belongs to the requester's active `workspace_id`.
- **Cross-Site Scripting (XSS)**: Strict Content Security Policy (CSP), automatic output encoding, and DOMPurify sanitization on all rich-text task descriptions.
- **Cross-Site Request Forgery (CSRF)**: SameSite=Strict cookies combined with custom header validation (`X-Requested-With`) for state-changing operations.
- **Mass Assignment**: Strict DTO whitelisting using Zod/class-validator. Unrecognized request payload keys are rejected with HTTP 422.

---

## 5. Security Incident Reporting & Vulnerability Disclosure

Vulnerabilities should be reported responsibly to `security@taskplatform.internal` (or project security lead). Disclosures are reviewed within 24 hours. Do not file public GitHub issues for security vulnerabilities.
