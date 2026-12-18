-- Master Prompt 02 — Inventory Core Engine: immutable stock ledger, balance projection,
-- weighted-average valuation pools, reservations, transfers and permanent idempotency.
-- Additive only: no existing table is altered except three new (workspace_id, id) unique
-- indexes on Prompt 01 tables so ledger rows can use workspace-scoped composite foreign keys.

CREATE TABLE "inventory_commands" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "command_type" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "result_type" TEXT,
    "result_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "inventory_commands_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_transactions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "posting_seq" BIGSERIAL NOT NULL,
    "reference" TEXT NOT NULL,
    "transaction_type" TEXT NOT NULL,
    "reason_code" TEXT,
    "reason" TEXT,
    "notes" TEXT,
    "external_reference" TEXT,
    "effective_date" DATE NOT NULL,
    "posted_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "actor_id" TEXT NOT NULL,
    "command_id" TEXT NOT NULL,
    "source_transaction_id" TEXT,
    "reversal_of_transaction_id" TEXT,
    "transfer_id" TEXT,
    "reservation_id" TEXT,
    "correlation_id" TEXT NOT NULL,
    "policy_version" INTEGER NOT NULL,

    CONSTRAINT "inventory_transactions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_movements" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "posting_seq" BIGINT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "movement_type" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "variant_key" TEXT NOT NULL DEFAULT '',
    "location_id" TEXT NOT NULL,
    "stock_state" TEXT NOT NULL,
    "ownership_type" TEXT NOT NULL DEFAULT 'COMPANY',
    "quantity" DECIMAL(30,10) NOT NULL,
    "entered_quantity" DECIMAL(30,10),
    "entered_uom_id" TEXT,
    "conversion_factor" DECIMAL(30,10),
    "unit_cost" DECIMAL(30,10),
    "extended_cost" DECIMAL(30,6),
    "currency" TEXT,
    "source_movement_id" TEXT,
    "reservation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_balances" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "variant_key" TEXT NOT NULL DEFAULT '',
    "location_id" TEXT NOT NULL,
    "ownership_type" TEXT NOT NULL DEFAULT 'COMPANY',
    "stock_state" TEXT NOT NULL,
    "quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "reserved_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "last_movement_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "inventory_balances_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_valuation_pools" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "variant_key" TEXT NOT NULL DEFAULT '',
    "ownership_type" TEXT NOT NULL DEFAULT 'COMPANY',
    "method" TEXT NOT NULL DEFAULT 'WEIGHTED_AVERAGE',
    "currency" TEXT NOT NULL,
    "quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "value" DECIMAL(30,6) NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "last_transaction_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "inventory_valuation_pools_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_reservations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "variant_key" TEXT NOT NULL DEFAULT '',
    "location_id" TEXT NOT NULL,
    "ownership_type" TEXT NOT NULL DEFAULT 'COMPANY',
    "quantity" DECIMAL(30,10) NOT NULL,
    "fulfilled_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "released_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "purpose" TEXT,
    "external_reference" TEXT,
    "source_type" TEXT,
    "source_id" TEXT,
    "expires_at" TIMESTAMP(3),
    "command_id" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "closed_at" TIMESTAMP(3),
    "closed_by" TEXT,
    "close_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "inventory_reservations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_transfers" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "source_location_id" TEXT NOT NULL,
    "destination_location_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "requested_date" DATE,
    "expected_arrival_date" DATE,
    "notes" TEXT,
    "command_id" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "inventory_transfers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_transfer_lines" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "transfer_id" TEXT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "variant_key" TEXT NOT NULL DEFAULT '',
    "requested_quantity" DECIMAL(30,10) NOT NULL,
    "dispatched_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "received_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "returned_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_transfer_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "inventory_commands_workspace_id_created_at_idx" ON "inventory_commands"("workspace_id", "created_at");

CREATE UNIQUE INDEX "inventory_commands_workspace_id_command_type_idempotency_ke_key" ON "inventory_commands"("workspace_id", "command_type", "idempotency_key");

CREATE UNIQUE INDEX "inventory_transactions_command_id_key" ON "inventory_transactions"("command_id");

CREATE UNIQUE INDEX "inventory_transactions_reversal_of_transaction_id_key" ON "inventory_transactions"("reversal_of_transaction_id");

CREATE INDEX "inventory_transactions_workspace_id_posting_seq_idx" ON "inventory_transactions"("workspace_id", "posting_seq");

CREATE INDEX "inventory_transactions_workspace_id_transaction_type_posted_idx" ON "inventory_transactions"("workspace_id", "transaction_type", "posted_at");

CREATE INDEX "inventory_transactions_workspace_id_effective_date_idx" ON "inventory_transactions"("workspace_id", "effective_date");

CREATE INDEX "inventory_transactions_workspace_id_source_transaction_id_idx" ON "inventory_transactions"("workspace_id", "source_transaction_id");

CREATE INDEX "inventory_transactions_workspace_id_transfer_id_idx" ON "inventory_transactions"("workspace_id", "transfer_id");

CREATE UNIQUE INDEX "inventory_transactions_workspace_id_reference_key" ON "inventory_transactions"("workspace_id", "reference");

CREATE UNIQUE INDEX "inventory_transactions_workspace_id_id_key" ON "inventory_transactions"("workspace_id", "id");

CREATE INDEX "inventory_movements_workspace_id_item_id_variant_key_locati_idx" ON "inventory_movements"("workspace_id", "item_id", "variant_key", "location_id", "posting_seq");

CREATE INDEX "inventory_movements_workspace_id_location_id_posting_seq_idx" ON "inventory_movements"("workspace_id", "location_id", "posting_seq");

CREATE INDEX "inventory_movements_workspace_id_posting_seq_idx" ON "inventory_movements"("workspace_id", "posting_seq");

CREATE INDEX "inventory_movements_workspace_id_source_movement_id_idx" ON "inventory_movements"("workspace_id", "source_movement_id");

CREATE UNIQUE INDEX "inventory_movements_workspace_id_id_key" ON "inventory_movements"("workspace_id", "id");

CREATE UNIQUE INDEX "inventory_movements_transaction_id_line_no_key" ON "inventory_movements"("transaction_id", "line_no");

CREATE INDEX "inventory_balances_workspace_id_location_id_stock_state_idx" ON "inventory_balances"("workspace_id", "location_id", "stock_state");

CREATE INDEX "inventory_balances_workspace_id_item_id_stock_state_idx" ON "inventory_balances"("workspace_id", "item_id", "stock_state");

CREATE UNIQUE INDEX "inventory_balances_identity_key" ON "inventory_balances"("workspace_id", "item_id", "variant_key", "location_id", "ownership_type", "stock_state");

CREATE UNIQUE INDEX "inventory_valuation_pools_identity_key" ON "inventory_valuation_pools"("workspace_id", "item_id", "variant_key", "ownership_type");

CREATE UNIQUE INDEX "inventory_reservations_command_id_key" ON "inventory_reservations"("command_id");

CREATE INDEX "inventory_reservations_workspace_id_status_expires_at_idx" ON "inventory_reservations"("workspace_id", "status", "expires_at");

CREATE INDEX "inventory_reservations_workspace_id_item_id_variant_key_loc_idx" ON "inventory_reservations"("workspace_id", "item_id", "variant_key", "location_id", "status");

CREATE UNIQUE INDEX "inventory_reservations_workspace_id_reference_key" ON "inventory_reservations"("workspace_id", "reference");

CREATE UNIQUE INDEX "inventory_reservations_workspace_id_id_key" ON "inventory_reservations"("workspace_id", "id");

CREATE UNIQUE INDEX "inventory_transfers_command_id_key" ON "inventory_transfers"("command_id");

CREATE INDEX "inventory_transfers_workspace_id_status_idx" ON "inventory_transfers"("workspace_id", "status");

CREATE INDEX "inventory_transfers_workspace_id_source_location_id_status_idx" ON "inventory_transfers"("workspace_id", "source_location_id", "status");

CREATE INDEX "inventory_transfers_workspace_id_destination_location_id_st_idx" ON "inventory_transfers"("workspace_id", "destination_location_id", "status");

CREATE UNIQUE INDEX "inventory_transfers_workspace_id_reference_key" ON "inventory_transfers"("workspace_id", "reference");

CREATE UNIQUE INDEX "inventory_transfers_workspace_id_id_key" ON "inventory_transfers"("workspace_id", "id");

CREATE INDEX "inventory_transfer_lines_workspace_id_item_id_idx" ON "inventory_transfer_lines"("workspace_id", "item_id");

CREATE UNIQUE INDEX "inventory_transfer_lines_transfer_id_line_no_key" ON "inventory_transfer_lines"("transfer_id", "line_no");

CREATE UNIQUE INDEX "inventory_items_workspace_id_id_key" ON "inventory_items"("workspace_id", "id");

CREATE UNIQUE INDEX "inventory_variants_workspace_id_id_key" ON "inventory_variants"("workspace_id", "id");

CREATE UNIQUE INDEX "resource_locations_workspace_id_id_key" ON "resource_locations"("workspace_id", "id");

ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "inventory_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Workspace ownership (rows go away only when the whole workspace is deleted)
-- ---------------------------------------------------------------------------
ALTER TABLE "inventory_commands"        ADD CONSTRAINT "inventory_commands_workspace_fk"        FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "inventory_transactions"    ADD CONSTRAINT "inventory_transactions_workspace_fk"    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "inventory_movements"       ADD CONSTRAINT "inventory_movements_workspace_fk"       FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "inventory_balances"        ADD CONSTRAINT "inventory_balances_workspace_fk"        FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "inventory_valuation_pools" ADD CONSTRAINT "inventory_valuation_pools_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "inventory_reservations"    ADD CONSTRAINT "inventory_reservations_workspace_fk"    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "inventory_transfers"       ADD CONSTRAINT "inventory_transfers_workspace_fk"       FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "inventory_transfer_lines"  ADD CONSTRAINT "inventory_transfer_lines_workspace_fk"  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;

-- ---------------------------------------------------------------------------
-- Workspace-scoped composite foreign keys: a row can never point at another
-- workspace's item, variant, location, transaction, reservation or transfer.
-- NO ACTION (checked at end of statement) keeps whole-workspace cascades
-- working while blocking deletion of any master record that has ledger history.
-- ---------------------------------------------------------------------------
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_command_fk"  FOREIGN KEY ("command_id") REFERENCES "inventory_commands"("id");
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_source_fk"   FOREIGN KEY ("workspace_id", "source_transaction_id") REFERENCES "inventory_transactions"("workspace_id", "id");
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_reversal_fk" FOREIGN KEY ("workspace_id", "reversal_of_transaction_id") REFERENCES "inventory_transactions"("workspace_id", "id");
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_transfer_fk" FOREIGN KEY ("workspace_id", "transfer_id") REFERENCES "inventory_transfers"("workspace_id", "id");
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_reservation_fk" FOREIGN KEY ("workspace_id", "reservation_id") REFERENCES "inventory_reservations"("workspace_id", "id");

ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_transaction_fk" FOREIGN KEY ("workspace_id", "transaction_id") REFERENCES "inventory_transactions"("workspace_id", "id");
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_item_fk"        FOREIGN KEY ("workspace_id", "item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_variant_fk"     FOREIGN KEY ("workspace_id", "variant_id") REFERENCES "inventory_variants"("workspace_id", "id");
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_location_fk"    FOREIGN KEY ("workspace_id", "location_id") REFERENCES "resource_locations"("workspace_id", "id");
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_source_fk"      FOREIGN KEY ("workspace_id", "source_movement_id") REFERENCES "inventory_movements"("workspace_id", "id");
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_reservation_fk" FOREIGN KEY ("workspace_id", "reservation_id") REFERENCES "inventory_reservations"("workspace_id", "id");
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_uom_fk"         FOREIGN KEY ("entered_uom_id") REFERENCES "inventory_uoms"("id");

ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_item_fk"     FOREIGN KEY ("workspace_id", "item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_variant_fk"  FOREIGN KEY ("workspace_id", "variant_id") REFERENCES "inventory_variants"("workspace_id", "id");
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_location_fk" FOREIGN KEY ("workspace_id", "location_id") REFERENCES "resource_locations"("workspace_id", "id");

ALTER TABLE "inventory_valuation_pools" ADD CONSTRAINT "inventory_valuation_pools_item_fk"    FOREIGN KEY ("workspace_id", "item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "inventory_valuation_pools" ADD CONSTRAINT "inventory_valuation_pools_variant_fk" FOREIGN KEY ("workspace_id", "variant_id") REFERENCES "inventory_variants"("workspace_id", "id");

ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_command_fk"  FOREIGN KEY ("command_id") REFERENCES "inventory_commands"("id");
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_item_fk"     FOREIGN KEY ("workspace_id", "item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_variant_fk"  FOREIGN KEY ("workspace_id", "variant_id") REFERENCES "inventory_variants"("workspace_id", "id");
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_location_fk" FOREIGN KEY ("workspace_id", "location_id") REFERENCES "resource_locations"("workspace_id", "id");

ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_command_fk"     FOREIGN KEY ("command_id") REFERENCES "inventory_commands"("id");
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_source_fk"      FOREIGN KEY ("workspace_id", "source_location_id") REFERENCES "resource_locations"("workspace_id", "id");
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_destination_fk" FOREIGN KEY ("workspace_id", "destination_location_id") REFERENCES "resource_locations"("workspace_id", "id");

ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_ws_transfer_fk" FOREIGN KEY ("workspace_id", "transfer_id") REFERENCES "inventory_transfers"("workspace_id", "id") ON DELETE CASCADE;
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_item_fk"    FOREIGN KEY ("workspace_id", "item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_variant_fk" FOREIGN KEY ("workspace_id", "variant_id") REFERENCES "inventory_variants"("workspace_id", "id");

-- ---------------------------------------------------------------------------
-- Business invariants enforced by the database
-- ---------------------------------------------------------------------------
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_type_ck" CHECK ("transaction_type" IN
  ('OPENING','RECEIPT','ISSUE','RETURN','ADJUSTMENT','CONDITION_CHANGE','TRANSFER_DISPATCH','TRANSFER_RECEIPT','TRANSFER_RETURN','REVERSAL'));

ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_qty_nonzero_ck" CHECK ("quantity" <> 0);
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_state_ck" CHECK ("stock_state" IN ('AVAILABLE','PENDING_INSPECTION','QUARANTINED','DAMAGED','IN_TRANSIT'));
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_ownership_ck" CHECK ("ownership_type" IN ('COMPANY','CONSIGNMENT','CUSTOMER_OWNED','RENTED'));
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_variant_key_ck" CHECK ("variant_key" = COALESCE("variant_id", ''));
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_factor_ck" CHECK ("conversion_factor" IS NULL OR "conversion_factor" > 0);
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_unit_cost_ck" CHECK ("unit_cost" IS NULL OR "unit_cost" >= 0);

ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_qty_ck" CHECK ("quantity" >= 0);
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_reserved_ck" CHECK ("reserved_quantity" >= 0 AND "reserved_quantity" <= "quantity");
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_reserved_state_ck" CHECK ("stock_state" = 'AVAILABLE' OR "reserved_quantity" = 0);
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_state_ck" CHECK ("stock_state" IN ('AVAILABLE','PENDING_INSPECTION','QUARANTINED','DAMAGED','IN_TRANSIT'));
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_variant_key_ck" CHECK ("variant_key" = COALESCE("variant_id", ''));

ALTER TABLE "inventory_valuation_pools" ADD CONSTRAINT "inventory_valuation_pools_qty_ck" CHECK ("quantity" >= 0 AND "value" >= 0 AND ("quantity" > 0 OR "value" = 0));
ALTER TABLE "inventory_valuation_pools" ADD CONSTRAINT "inventory_valuation_pools_variant_key_ck" CHECK ("variant_key" = COALESCE("variant_id", ''));

ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_qty_ck" CHECK (
  "quantity" > 0 AND "fulfilled_quantity" >= 0 AND "released_quantity" >= 0 AND "fulfilled_quantity" + "released_quantity" <= "quantity");
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_status_ck" CHECK ("status" IN ('ACTIVE','PARTIALLY_FULFILLED','FULFILLED','RELEASED','EXPIRED','CANCELLED'));
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_variant_key_ck" CHECK ("variant_key" = COALESCE("variant_id", ''));

ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_distinct_ck" CHECK ("source_location_id" <> "destination_location_id");
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_status_ck" CHECK ("status" IN ('READY','PARTIALLY_DISPATCHED','DISPATCHED','PARTIALLY_RECEIVED','RECEIVED','CANCELLED','CLOSED'));
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_qty_ck" CHECK (
  "requested_quantity" > 0 AND "dispatched_quantity" >= 0 AND "received_quantity" >= 0 AND "returned_quantity" >= 0
  AND "dispatched_quantity" <= "requested_quantity" AND "received_quantity" + "returned_quantity" <= "dispatched_quantity");
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_variant_key_ck" CHECK ("variant_key" = COALESCE("variant_id", ''));

-- One opening balance per balance identity (later increases use receipts or adjustments).
CREATE UNIQUE INDEX "inventory_movements_single_opening_key" ON "inventory_movements"
  ("workspace_id", "item_id", "variant_key", "location_id", "ownership_type") WHERE "movement_type" = 'OPENING';

-- ---------------------------------------------------------------------------
-- Ledger immutability. UPDATE is always refused. DELETE is refused unless the
-- owning workspace row is already gone (i.e. the whole workspace is being
-- deleted). A documented maintenance escape hatch exists for supervised
-- recovery only:  SET LOCAL inventory.ledger_maintenance = 'on';
-- TRUNCATE is not row-level and is reserved for test databases.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION inventory_ledger_immutable() RETURNS trigger AS $$
BEGIN
  IF current_setting('inventory.ledger_maintenance', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'INVENTORY_LEDGER_IMMUTABLE: rows in % cannot be updated', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = OLD."workspace_id") THEN
    RAISE EXCEPTION 'INVENTORY_LEDGER_IMMUTABLE: rows in % cannot be deleted', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inventory_transactions_immutable" BEFORE UPDATE OR DELETE ON "inventory_transactions"
  FOR EACH ROW EXECUTE FUNCTION inventory_ledger_immutable();
CREATE TRIGGER "inventory_movements_immutable" BEFORE UPDATE OR DELETE ON "inventory_movements"
  FOR EACH ROW EXECUTE FUNCTION inventory_ledger_immutable();
