# Multi-Tenant Data Isolation & Security Architecture

## 1. Threat Model & Security Guarantees

In an enterprise multi-tenant task management system, data leakage between competing organizations or unauthorized workspaces is a critical vulnerability. ATMP guarantees **complete isolation** across tenants:
1. **No Cross-Tenant Read**: A user belonging exclusively to Organization A cannot view, query, or enumerate resources belonging to Organization B.
2. **No Cross-Tenant Write**: A user in Organization A cannot modify, archive, delete, or invite users into Organization B.
3. **No ID Tampering**: Submitting a foreign `organizationId` or `workspaceId` in route parameters, query strings, headers, or request bodies results in a `403 Forbidden` or `404 Not Found` response.
4. **No Privilege Escalation**: A user cannot assign a role with permissions exceeding their own active permissions.
5. **No Identity Impersonation in Invitations**: A user cannot accept an invitation addressed to a different mobile phone number.

---

## 2. Multi-Tenant Database Architecture

Tenant isolation is enforced through relational partitioning and database constraints:

### Composite Unique Constraints
```prisma
model OrganizationMembership {
  id             String @id @default(uuid())
  organizationId String
  userId         String
  // ...
  @@unique([organizationId, userId])
  @@index([organizationId, status])
}

model WorkspaceMembership {
  id          String @id @default(uuid())
  workspaceId String
  userId      String
  // ...
  @@unique([workspaceId, userId])
  @@index([workspaceId, status])
}
```

### Foreign Key Cascades & Indexes
- Every workspace contains an optional `organizationId` foreign key with an index `@@index([organizationId])`.
- Every team contains a mandatory `organizationId` foreign key with index `@@index([organizationId])`.
- Every invitation contains mutually exclusive optional foreign keys `organizationId` and `workspaceId` with indexes `@@index([organizationId, status])` and `@@index([workspaceId, status])`.

---

## 3. Defense-in-Depth Enforcement Layers

```mermaid
graph TD
    Req[Incoming HTTP Request] --> L1[Layer 1: JWT & Session Validation Guard]
    L1 --> L2[Layer 2: Tenant Context Extraction & Permission Guard]
    L2 --> L3[Layer 3: AuthorizationService.assertPermission with Context]
    L3 --> L4[Layer 4: Service-Level Tenant Scoped Database Queries]
    L4 --> DB[(PostgreSQL Database)]
```

1. **Layer 1 (Authentication Guard)**: `JwtAuthGuard` verifies cryptographic signature, checks active Redis/DB session, and ensures the user account is `ACTIVE`.
2. **Layer 2 (Permission Guard)**: `PermissionGuard` extracts tenant context (`organizationId`, `workspaceId`) and evaluates whether the caller has the required granular permission.
3. **Layer 3 (Authorization Assertions)**: Service methods perform explicit tenant checks (`assertPermission`, `validateDelegationCeiling`) before executing logic.
4. **Layer 4 (Scoped Queries)**: Prisma queries strictly scope lookups by `organizationId` or `workspaceId`.

---

## 4. Empirical Verification (Cross-Tenant Security Test Suite)

Compliance is continuously verified by `backend/test/e2e/cross-tenant-security.e2e-spec.ts`. The suite simulates:
- **Tenant A**: Owner A (`usr_owner_a`), Member A (`usr_member_a`), Org A, Workspace A.
- **Tenant B**: Owner B (`usr_owner_b`), Member B (`usr_member_b`), Org B, Workspace B.

Negative test results:
- User A -> `GET /api/v1/organizations/:orgBId` -> **`403 Forbidden`**
- User A -> `PATCH /api/v1/organizations/:orgBId` -> **`403 Forbidden`**
- User A -> `POST /api/v1/organizations/:orgBId/archive` -> **`403 Forbidden`**
- User A -> `GET /api/v1/organizations/:orgBId/members` -> **`403 Forbidden`**
- User A -> `GET /api/v1/workspaces/:wsBId` -> **`403 Forbidden`**
- User A -> `PATCH /api/v1/workspaces/:wsBId` -> **`403 Forbidden`**
- User A -> `POST /api/v1/workspaces/:wsBId/archive` -> **`403 Forbidden`**
- Member A -> `POST /api/v1/organizations/:orgBId/invitations` -> **`403 Forbidden`**
- Member A -> `POST /api/v1/workspaces/:wsBId/invitations` -> **`403 Forbidden`**
- Member A -> Escalate to `OWNER` in Org A -> **`403 Forbidden`**
- User A -> Accept invitation addressed to User B phone -> **`403 Forbidden`**
