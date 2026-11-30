# Mobile Number Invitation & Identity Matching Flow

## 1. Overview

Invitations in ATMP are issued against **canonical E.164 mobile numbers**, aligning with the platform's mobile-first WhatsApp authentication foundation. Users are invited to join an **Organization** or a specific **Workspace** by providing their mobile phone number and a target role.

---

## 2. Security Mechanics

1. **E.164 Canonical Normalization**:
   - Phone numbers are normalized using `PhoneService` (e.g. `9876543210` -> `+919876543210`).
2. **Cryptographic Token Hashing**:
   - Invitations generate a 32-byte cryptographically secure random token (`crypto.randomBytes(32).toString('hex')`).
   - Only the SHA-256 hash (`tokenHash`) is persisted to the database. The raw token is returned once to the inviter for shareable link distribution.
3. **Time-to-Live (TTL)**:
   - Invitations expire strictly after 7 days (`expiresAt = Date.now() + 7 * 86400000`).
4. **Single Active Pending Constraint**:
   - Creating a new invitation for a recipient invalidates any previous pending invitations for that recipient in the same scope (`status = REVOKED`).
5. **Recipient Identity Verification**:
   - Upon acceptance (`POST /api/v1/invitations/:id/accept`), the system verifies that the authenticated user's verified phone number strictly matches the invitation's `recipientPhoneNumber`.
   - If an authenticated user attempts to accept an invitation addressed to a different mobile number, the request is rejected with **`403 Forbidden`**.
6. **Atomic Membership Provisioning**:
   - Acceptance executes within a database transaction: the invitation is marked `ACCEPTED`, and an active membership (`OrganizationMembership` or `WorkspaceMembership`) is created or reactivated.

---

## 3. WhatsApp Automated Delivery Status

> [!WARNING]
> **AUTOMATED WHATSAPP INVITATION DELIVERY IS STRICTLY BLOCKED**
> 
> - **Status**: `BLOCKED`
> - **Dependency**: Official IntellixAPI invitation template documentation and approved Meta message templates.
> - **Operational Behavior**:
>   - Invitations are created and persisted in `PENDING` status.
>   - An API response field `automatedDeliveryStatus: "BLOCKED"` is returned alongside `shareToken`.
>   - The inviter may share the invite link or token directly with the invitee.
>   - The invitee can discover pending invitations in-app via `GET /api/v1/me/invitations`.
>   - No mock WhatsApp messages or unapproved API calls are dispatched.

---

## 4. End-to-End Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Inviter as Workspace Admin
    participant API as ATMP Backend
    participant DB as PostgreSQL
    actor Invitee as Invited User

    Inviter->>API: POST /api/v1/organizations/:id/invitations { phone, roleId }
    Note over API: Normalize phone to E.164 (+91...)<br/>Generate 32-byte token<br/>Compute SHA-256 hash
    API->>DB: INSERT Invitation (PENDING, expires in 7d)
    API-->>Inviter: 201 Created { shareToken, deliveryStatus: 'BLOCKED' }
    
    Inviter->>Invitee: Shares link manually: https://app.example.com/invites?token=...
    
    Invitee->>API: POST /api/v1/auth/verify-otp (Logs in with +919876543210)
    API-->>Invitee: Session Token issued
    
    Invitee->>API: POST /api/v1/invitations/:id/accept { token }
    Note over API: Compare authenticated user phone<br/>against recipientPhoneNumber
    alt Phone Match
        API->>DB: BEGIN Transaction<br/>UPDATE Invitation SET status='ACCEPTED'<br/>INSERT OrganizationMembership (ACTIVE)<br/>COMMIT
        API-->>Invitee: 200 OK { message: "Invitation accepted" }
    else Phone Mismatch
        API-->>Invitee: 403 Forbidden ("Phone mismatch")
    end
```
