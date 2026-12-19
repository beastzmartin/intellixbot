-- Unified checkout (Master Prompt 02, DEC-497). Additive: wallet part of an order and a separate fulfilment status.
ALTER TABLE "payments"
  ADD COLUMN "wallet_minor" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "wallet_category" TEXT,
  ADD COLUMN "wallet_hold_reference" TEXT,
  ADD COLUMN "fulfillment_status" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "payments" ADD CONSTRAINT "payments_wallet_minor_non_negative" CHECK ("wallet_minor" >= 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_fulfillment_status_check"
  CHECK ("fulfillment_status" IN ('PENDING', 'FULFILLED', 'RECONCILIATION_REQUIRED'));
-- Orders fulfilled before this column existed
UPDATE "payments" SET "fulfillment_status" = 'FULFILLED' WHERE "fulfilled_at" IS NOT NULL;
CREATE INDEX "payments_fulfillment_status_idx" ON "payments"("fulfillment_status") WHERE "fulfillment_status" <> 'FULFILLED';
CREATE UNIQUE INDEX "payments_wallet_hold_reference_key" ON "payments"("wallet_hold_reference") WHERE "wallet_hold_reference" IS NOT NULL;
