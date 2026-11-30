# Mobile OTP Authentication & Session Architecture

## 1. Authentication Philosophy

The platform designates **Mobile Phone Number + One-Time Password (OTP)** as its primary and authoritative registration and login mechanism. Email and password authentication is not utilized.

---

## 2. Authentication Flow & Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Client Device)
    participant API as Auth Gateway
    participant Redis as Redis Cache
    participant OTP_Svc as Agnostic OTP Gateway
    participant DB as PostgreSQL

    User->>API: POST /api/v1/auth/otp/request { phone: "+14155552671" }
    Note over API: 1. Validate E.164 phone format<br/>2. Evaluate rate limits in Redis
    API->>OTP_Svc: sendOtp({ phone, challengeId })
    OTP_Svc-->>API: dispatchConfirmed
    API->>Redis: Store challenge (hash, attempts: 0, TTL: 300s)
    API-->>User: HTTP 200 { challengeId: "...", expiresAt: 300, resendIn: 60 }

    User->>API: POST /api/v1/auth/otp/verify { challengeId: "...", code: "591032" }
    Note over API: 1. Verify code against stored hash<br/>2. If mismatch: increment attempts. If attempts >= 5: invalidate!<br/>3. If match: delete challenge
    API->>DB: Upsert user record by phone number
    API->>DB: Record new session in user_sessions
    API-->>User: HTTP 200 { accessToken, refreshToken, user, isNewUser }
```

---

## 3. Session & Token Architecture

1. **Short-Lived Access Token (JWT)**:
   - Validity: 15 minutes.
   - Claims: `sub` (User UUID), `phone`, `current_workspace_id`, `role`, `session_id`.
   - Web Transport: Injected via `Set-Cookie: access_token=...; HttpOnly; Secure; SameSite=Strict`.
2. **Rotating Refresh Token**:
   - Validity: 30 days.
   - Stored hashed (SHA-256) in `user_sessions`.
   - Rotation: Every call to `/api/v1/auth/refresh` invalidates the old refresh token and issues a new pair. If a revoked token is reused, the entire token family is immediately revoked (compromise detection).
3. **Multi-Device Session Management**:
   - Users can inspect all active logged-in devices (`/api/v1/users/me/sessions`), showing Device Type, Browser/OS, IP Address, and Last Active Timestamp.
   - Ability to revoke individual sessions or trigger "Logout All Devices".
