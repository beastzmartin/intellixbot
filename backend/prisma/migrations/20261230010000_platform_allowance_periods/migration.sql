-- Monthly billing for extra workspaces and member slots: each paid grant covers one period.
ALTER TABLE "platform_allowance_grants" ADD COLUMN "starts_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "platform_allowance_grants" ADD COLUMN "expires_at" TIMESTAMP(3);
CREATE INDEX "platform_allowance_grants_source_expires_at_idx" ON "platform_allowance_grants"("source", "expires_at");
