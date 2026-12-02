-- Modular subscription & billing: per-module pricing, seat assignments, manual payments, receipts, trial abuse guard

-- AlterTable
ALTER TABLE "coupons" ADD COLUMN     "module_codes" TEXT;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "expires_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "workspace_subscriptions" ADD COLUMN     "billing_mode" TEXT NOT NULL DEFAULT 'PLAN';

-- CreateTable
CREATE TABLE "billing_modules" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "entitlement_keys" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "base_monthly_minor" INTEGER NOT NULL DEFAULT 0,
    "base_yearly_minor" INTEGER NOT NULL DEFAULT 0,
    "seat_monthly_minor" INTEGER NOT NULL DEFAULT 0,
    "seat_yearly_minor" INTEGER NOT NULL DEFAULT 0,
    "discount_bps" INTEGER NOT NULL DEFAULT 0,
    "min_seats" INTEGER NOT NULL DEFAULT 1,
    "included_seats" INTEGER NOT NULL DEFAULT 0,
    "max_seats" INTEGER,
    "trial_eligible" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "module_bundles" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "module_codes" TEXT NOT NULL,
    "discount_bps" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "module_bundles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_items" (
    "id" TEXT NOT NULL,
    "subscription_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "module_id" TEXT NOT NULL,
    "module_code" TEXT NOT NULL,
    "module_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "seats" INTEGER NOT NULL DEFAULT 1,
    "pending_seats" INTEGER,
    "terms" TEXT NOT NULL,
    "custom_terms" TEXT,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "module_seat_assignments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "module_code" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "assigned_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "module_seat_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_method_configs" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "instructions" TEXT,
    "details" TEXT NOT NULL,
    "qr_asset_id" TEXT,
    "currency" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_method_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manual_payment_submissions" (
    "id" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "method_id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "reference_key" TEXT NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "paid_at" TIMESTAMP(3) NOT NULL,
    "proof_asset_id" TEXT,
    "proof_name" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "submitted_by" TEXT NOT NULL,
    "reviewer_id" TEXT,
    "review_note" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "manual_payment_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_receipts" (
    "id" TEXT NOT NULL,
    "receipt_number" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "invoice_id" TEXT,
    "amount_minor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trial_claims" (
    "id" TEXT NOT NULL,
    "identity_hash" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trial_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_modules_code_key" ON "billing_modules"("code");

-- CreateIndex
CREATE INDEX "billing_modules_status_sort_order_idx" ON "billing_modules"("status", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "module_bundles_code_key" ON "module_bundles"("code");

-- CreateIndex
CREATE INDEX "subscription_items_workspace_id_status_idx" ON "subscription_items"("workspace_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_items_subscription_id_module_code_key" ON "subscription_items"("subscription_id", "module_code");

-- CreateIndex
CREATE INDEX "module_seat_assignments_user_id_idx" ON "module_seat_assignments"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "module_seat_assignments_workspace_id_module_code_user_id_key" ON "module_seat_assignments"("workspace_id", "module_code", "user_id");

-- CreateIndex
CREATE INDEX "manual_payment_submissions_status_created_at_idx" ON "manual_payment_submissions"("status", "created_at");

-- CreateIndex
CREATE INDEX "manual_payment_submissions_payment_id_idx" ON "manual_payment_submissions"("payment_id");

-- CreateIndex
CREATE INDEX "manual_payment_submissions_workspace_id_created_at_idx" ON "manual_payment_submissions"("workspace_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_receipts_receipt_number_key" ON "payment_receipts"("receipt_number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_receipts_payment_id_key" ON "payment_receipts"("payment_id");

-- CreateIndex
CREATE INDEX "payment_receipts_workspace_id_issued_at_idx" ON "payment_receipts"("workspace_id", "issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "trial_claims_identity_hash_key" ON "trial_claims"("identity_hash");

-- CreateIndex
CREATE INDEX "trial_claims_workspace_id_idx" ON "trial_claims"("workspace_id");

-- AddForeignKey
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "workspace_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "billing_modules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "module_seat_assignments" ADD CONSTRAINT "module_seat_assignments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "module_seat_assignments" ADD CONSTRAINT "module_seat_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manual_payment_submissions" ADD CONSTRAINT "manual_payment_submissions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manual_payment_submissions" ADD CONSTRAINT "manual_payment_submissions_method_id_fkey" FOREIGN KEY ("method_id") REFERENCES "payment_method_configs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integrity rules the application also enforces
ALTER TABLE "billing_modules" ADD CONSTRAINT "billing_modules_prices_check" CHECK ("base_monthly_minor" >= 0 AND "base_yearly_minor" >= 0 AND "seat_monthly_minor" >= 0 AND "seat_yearly_minor" >= 0 AND "discount_bps" BETWEEN 0 AND 10000 AND "min_seats" >= 0 AND "included_seats" >= 0 AND ("max_seats" IS NULL OR "max_seats" >= "min_seats"));
ALTER TABLE "module_bundles" ADD CONSTRAINT "module_bundles_discount_check" CHECK ("discount_bps" BETWEEN 0 AND 10000);
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_seats_check" CHECK ("seats" >= 0 AND ("pending_seats" IS NULL OR "pending_seats" >= 0));
ALTER TABLE "manual_payment_submissions" ADD CONSTRAINT "manual_payment_submissions_amount_check" CHECK ("amount_minor" > 0);

-- A transaction reference can back only one live or approved submission
CREATE UNIQUE INDEX "manual_payment_submissions_reference_live_key" ON "manual_payment_submissions" ("reference_key") WHERE "status" IN ('SUBMITTED', 'APPROVED');
-- At most one submission under review per order
CREATE UNIQUE INDEX "manual_payment_submissions_one_open_key" ON "manual_payment_submissions" ("payment_id") WHERE "status" = 'SUBMITTED';

-- Issued invoices are immutable: only an OPEN invoice may change, and then only its status, payment date and service period
CREATE OR REPLACE FUNCTION "invoice_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" IN ('PAID', 'REFUNDED') THEN
      RAISE EXCEPTION 'Issued invoices cannot be deleted (%)', OLD."invoice_number";
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."invoice_number" IS DISTINCT FROM OLD."invoice_number"
     OR NEW."amount_cents" IS DISTINCT FROM OLD."amount_cents"
     OR NEW."subtotal_minor" IS DISTINCT FROM OLD."subtotal_minor"
     OR NEW."discount_minor" IS DISTINCT FROM OLD."discount_minor"
     OR NEW."tax_minor" IS DISTINCT FROM OLD."tax_minor"
     OR NEW."tax_details" IS DISTINCT FROM OLD."tax_details"
     OR NEW."lines" IS DISTINCT FROM OLD."lines"
     OR NEW."currency" IS DISTINCT FROM OLD."currency"
     OR NEW."seller" IS DISTINCT FROM OLD."seller"
     OR NEW."buyer" IS DISTINCT FROM OLD."buyer"
     OR NEW."workspace_id" IS DISTINCT FROM OLD."workspace_id"
     OR NEW."payment_id" IS DISTINCT FROM OLD."payment_id"
     OR NEW."issued_at" IS DISTINCT FROM OLD."issued_at" THEN
    RAISE EXCEPTION 'Invoice % is immutable', OLD."invoice_number";
  END IF;
  IF OLD."status" <> 'OPEN' AND (NEW."period_start" IS DISTINCT FROM OLD."period_start" OR NEW."period_end" IS DISTINCT FROM OLD."period_end" OR NEW."paid_at" IS DISTINCT FROM OLD."paid_at") THEN
    RAISE EXCEPTION 'Invoice % is already settled', OLD."invoice_number";
  END IF;
  IF OLD."status" IN ('VOID', 'REFUNDED') AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'Invoice % is closed', OLD."invoice_number";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "workspace_invoices_immutable" BEFORE UPDATE OR DELETE ON "workspace_invoices" FOR EACH ROW EXECUTE FUNCTION "invoice_guard"();

-- Receipts are append-only
CREATE TRIGGER "payment_receipts_append_only" BEFORE UPDATE OR DELETE ON "payment_receipts" FOR EACH ROW EXECUTE FUNCTION "saas_reject_mutation"();
