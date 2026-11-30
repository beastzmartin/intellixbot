# Database Architecture & Schema Design

## 1. Relational Database Strategy

The platform utilizes **PostgreSQL 16+** as its authoritative relational store, managed via **Prisma ORM 5.14+**. It leverages ACID compliance, robust indexing (B-Tree, GIN, GiST), Recursive Common Table Expressions (CTEs), and JSONB support for custom field attributes and audit payloads.

---

## 2. Phase 2 Implemented Schema Models

### 2.1 Identity, Authentication & Sessions (`prisma/schema.prisma`)

#### `users` Table
```prisma
model User {
  id                    String        @id @default(uuid()) @db.Uuid
  phoneNumber           String        @unique @map("phone_number") @db.VarChar(32)
  phoneVerifiedAt       DateTime?     @map("phone_verified_at")
  displayName           String?       @map("display_name") @db.VarChar(128)
  avatarUrl             String?       @map("avatar_url") @db.VarChar(512)
  locale                String        @default("en") @db.VarChar(16)
  timezone              String        @default("UTC") @db.VarChar(64)
  onboardingCompletedAt DateTime?     @map("onboarding_completed_at")
  status                UserStatus    @default(ACTIVE)
  createdAt             DateTime      @default(now()) @map("created_at")
  updatedAt             DateTime      @updatedAt @map("updated_at")
  deletedAt             DateTime?     @map("deleted_at")

  sessions              Session[]
  auditLogs             AuditLog[]

  @@index([phoneNumber])
  @@index([status])
  @@map("users")
}
```

#### `sessions` Table
```prisma
model Session {
  id                String        @id @default(uuid()) @db.Uuid
  userId            String        @map("user_id") @db.Uuid
  user              User          @relation(fields: [userId], references: [id], onDelete: Cascade)
  tokenFamilyId     String        @map("token_family_id") @db.Uuid
  refreshTokenHash  String        @map("refresh_token_hash") @db.VarChar(128)
  deviceId          String?       @map("device_id") @db.VarChar(128)
  clientPlatform    String?       @map("client_platform") @db.VarChar(32)
  userAgent         String?       @map("user_agent") @db.VarChar(512)
  ipAddress         String?       @map("ip_address") @db.VarChar(64)
  expiresAt         DateTime      @map("expires_at")
  revokedAt         DateTime?     @map("revoked_at")
  revocationReason  String?       @map("revocation_reason") @db.VarChar(128)
  createdAt         DateTime      @default(now()) @map("created_at")
  updatedAt         DateTime      @updatedAt @map("updated_at")

  @@index([userId])
  @@index([tokenFamilyId])
  @@index([refreshTokenHash])
  @@index([expiresAt])
  @@map("sessions")
}
```

#### `otp_challenges` Table
```prisma
model OtpChallenge {
  id                String             @id @default(uuid()) @db.Uuid
  phoneNumber       String             @map("phone_number") @db.VarChar(32)
  otpHash           String             @map("otp_hash") @db.VarChar(128)
  purpose           OtpPurpose         @default(LOGIN)
  status            OtpChallengeStatus @default(PENDING)
  attemptCount      Int                @default(0) @map("attempt_count")
  maxAttempts       Int                @default(5) @map("max_attempts")
  expiresAt         DateTime           @map("expires_at")
  resendAvailableAt DateTime           @map("resend_available_at")
  providerMessageId String?            @map("provider_message_id") @db.VarChar(128)
  verifiedAt        DateTime?          @map("verified_at")
  createdAt         DateTime           @default(now()) @map("created_at")
  updatedAt         DateTime           @updatedAt @map("updated_at")

  @@index([phoneNumber])
  @@index([status])
  @@index([expiresAt])
  @@map("otp_challenges")
}
```

#### `audit_logs` Table
```prisma
model AuditLog {
  id           String    @id @default(uuid()) @db.Uuid
  userId       String?   @map("user_id") @db.Uuid
  user         User?     @relation(fields: [userId], references: [id], onDelete: SetNull)
  action       String    @db.VarChar(64)
  resourceType String    @map("resource_type") @db.VarChar(64)
  resourceId   String?   @map("resource_id") @db.VarChar(128)
  metadata     Json?
  ipAddress    String?   @map("ip_address") @db.VarChar(64)
  userAgent    String?   @map("user_agent") @db.VarChar(512)
  createdAt    DateTime  @default(now()) @map("created_at")

  @@index([userId])
  @@index([action])
  @@index([resourceType])
  @@index([createdAt])
  @@map("audit_logs")
}
```

---

## 3. High-Performance Indexing Strategy

1. **Authentication Lookups**:
   - `users.phoneNumber` is indexed with unique constraint for instantaneous login resolution.
   - `sessions.refreshTokenHash` is indexed for rapid token rotation lookups.
   - `sessions.tokenFamilyId` is indexed to immediately invalidate entire token families upon reuse detection.
2. **Abuse Prevention**:
   - `otp_challenges(phoneNumber, status, expiresAt)` composite querying enables rapid retrieval of pending challenges.
3. **Audit Trail**:
   - `audit_logs(userId, action, createdAt)` for rapid security auditing and timeline generation.
