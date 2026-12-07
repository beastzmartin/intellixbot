-- AlterTable attendance_punch_events
ALTER TABLE "attendance_punch_events"
  ADD COLUMN IF NOT EXISTS "location_purged_at" TIMESTAMP(3);

-- AlterTable notification_deliveries
ALTER TABLE "notification_deliveries"
  ADD COLUMN IF NOT EXISTS "billing_mode" TEXT,
  ADD COLUMN IF NOT EXISTS "is_workspace_owned_channel" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "hold_reference" TEXT,
  ADD COLUMN IF NOT EXISTS "billing_amount_minor" INTEGER,
  ADD COLUMN IF NOT EXISTS "billing_currency" TEXT,
  ADD COLUMN IF NOT EXISTS "wallet_transaction_ref" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "notification_deliveries_hold_reference_idx"
  ON "notification_deliveries"("hold_reference");
