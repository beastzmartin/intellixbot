-- Platform administrator "log in as user" (additive only).
ALTER TABLE "sessions" ADD COLUMN "impersonator_id" TEXT;
ALTER TABLE "sessions" ADD COLUMN "impersonation_id" TEXT;
CREATE INDEX "sessions_impersonation_id_idx" ON "sessions"("impersonation_id");

CREATE TABLE "platform_impersonations" (
    "id" TEXT NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "target_user_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 30,
    "code_hash" TEXT NOT NULL,
    "code_expires_at" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "session_id" TEXT,
    "started_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "end_reason" TEXT,
    "action_count" INTEGER NOT NULL DEFAULT 0,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "platform_impersonations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_impersonations_code_hash_key" ON "platform_impersonations"("code_hash");
CREATE INDEX "platform_impersonations_admin_user_id_created_at_idx" ON "platform_impersonations"("admin_user_id", "created_at");
CREATE INDEX "platform_impersonations_target_user_id_created_at_idx" ON "platform_impersonations"("target_user_id", "created_at");
CREATE INDEX "platform_impersonations_status_idx" ON "platform_impersonations"("status");
