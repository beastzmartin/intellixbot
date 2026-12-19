-- Only before any order used the wallet (wallet_minor > 0). Afterwards keep the columns.
DROP INDEX IF EXISTS "payments_wallet_hold_reference_key";
DROP INDEX IF EXISTS "payments_fulfillment_status_idx";
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_fulfillment_status_check",
  DROP CONSTRAINT IF EXISTS "payments_wallet_minor_non_negative",
  DROP COLUMN IF EXISTS "wallet_minor", DROP COLUMN IF EXISTS "wallet_category",
  DROP COLUMN IF EXISTS "wallet_hold_reference", DROP COLUMN IF EXISTS "fulfillment_status";
