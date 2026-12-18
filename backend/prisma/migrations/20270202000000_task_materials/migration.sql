-- Master Prompt 03 — task-connected materials. Additive only.
-- Business documents for material requests, employee custody locations and an append-only
-- execution history. Physical quantities stay in the Prompt 02 ledger.

CREATE TABLE "inventory_custody_locations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "inventory_custody_locations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "material_requests" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "requester_id" TEXT NOT NULL,
    "task_id" TEXT,
    "project_id" TEXT,
    "source_location_id" TEXT NOT NULL,
    "reason" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "required_date" DATE,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "approval_state" TEXT NOT NULL DEFAULT 'NOT_SUBMITTED',
    "approval_request_id" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "approved_revision" INTEGER,
    "accounting_model" TEXT NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "notes" TEXT,
    "command_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "submitted_at" TIMESTAMP(3),
    "approved_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "material_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "material_request_lines" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "variant_key" TEXT NOT NULL DEFAULT '',
    "requested_quantity" DECIMAL(30,10) NOT NULL,
    "entered_quantity" DECIMAL(30,10) NOT NULL,
    "entered_uom_id" TEXT NOT NULL,
    "conversion_factor" DECIMAL(30,10) NOT NULL,
    "approved_quantity" DECIMAL(30,10),
    "cancelled_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "issued_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "acknowledged_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "handover_rejected_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "consumed_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "wasted_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "returned_quantity" DECIMAL(30,10) NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "material_request_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "material_events" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "line_id" TEXT,
    "kind" TEXT NOT NULL,
    "quantity" DECIMAL(30,10),
    "inventory_transaction_id" TEXT,
    "reservation_id" TEXT,
    "task_id" TEXT,
    "project_id" TEXT,
    "custodian_id" TEXT,
    "actor_id" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "material_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "inventory_custody_locations_location_id_key" ON "inventory_custody_locations"("location_id");

CREATE UNIQUE INDEX "inventory_custody_locations_workspace_id_user_id_key" ON "inventory_custody_locations"("workspace_id", "user_id");

CREATE UNIQUE INDEX "material_requests_command_id_key" ON "material_requests"("command_id");

CREATE INDEX "material_requests_workspace_id_status_idx" ON "material_requests"("workspace_id", "status");

CREATE INDEX "material_requests_workspace_id_task_id_idx" ON "material_requests"("workspace_id", "task_id");

CREATE INDEX "material_requests_workspace_id_requester_id_idx" ON "material_requests"("workspace_id", "requester_id");

CREATE UNIQUE INDEX "material_requests_workspace_id_reference_key" ON "material_requests"("workspace_id", "reference");

CREATE UNIQUE INDEX "material_requests_workspace_id_id_key" ON "material_requests"("workspace_id", "id");

CREATE INDEX "material_request_lines_workspace_id_item_id_idx" ON "material_request_lines"("workspace_id", "item_id");

CREATE UNIQUE INDEX "material_request_lines_request_id_line_no_key" ON "material_request_lines"("request_id", "line_no");

CREATE UNIQUE INDEX "material_request_lines_workspace_id_id_key" ON "material_request_lines"("workspace_id", "id");

CREATE INDEX "material_events_workspace_id_request_id_created_at_idx" ON "material_events"("workspace_id", "request_id", "created_at");

CREATE INDEX "material_events_workspace_id_task_id_idx" ON "material_events"("workspace_id", "task_id");

CREATE INDEX "material_events_workspace_id_inventory_transaction_id_idx" ON "material_events"("workspace_id", "inventory_transaction_id");

ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "material_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- New transaction types for material execution (constraint from 20270201000000 replaced).
ALTER TABLE "inventory_transactions" DROP CONSTRAINT "inventory_transactions_type_ck";
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_type_ck" CHECK ("transaction_type" IN
  ('OPENING','RECEIPT','ISSUE','RETURN','ADJUSTMENT','CONDITION_CHANGE','TRANSFER_DISPATCH','TRANSFER_RECEIPT','TRANSFER_RETURN','REVERSAL',
   'MATERIAL_ISSUE','MATERIAL_HANDOVER','MATERIAL_CONSUMPTION','MATERIAL_RETURN'));

-- Employee custody locations (managed only by the material workflow).
ALTER TABLE "resource_locations" DROP CONSTRAINT "resource_locations_type_check";
ALTER TABLE "resource_locations" ADD CONSTRAINT "resource_locations_type_check" CHECK ("location_type" IN
  ('BRANCH', 'WAREHOUSE', 'ZONE', 'AISLE', 'RACK', 'BIN', 'SITE', 'ROOM', 'COUNTER', 'OTHER', 'CUSTODY'));

-- One open reservation per business source line: duplicate approval events can never double-reserve.
CREATE UNIQUE INDEX "inventory_reservations_open_source_key" ON "inventory_reservations" ("workspace_id", "source_type", "source_id")
  WHERE "source_id" IS NOT NULL AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED');

-- Workspace ownership and workspace-scoped references.
ALTER TABLE "inventory_custody_locations" ADD CONSTRAINT "inventory_custody_locations_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "inventory_custody_locations" ADD CONSTRAINT "inventory_custody_locations_location_fk" FOREIGN KEY ("workspace_id", "location_id") REFERENCES "resource_locations"("workspace_id", "id");
ALTER TABLE "inventory_custody_locations" ADD CONSTRAINT "inventory_custody_locations_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id");

ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_command_fk" FOREIGN KEY ("command_id") REFERENCES "inventory_commands"("id");
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_requester_fk" FOREIGN KEY ("requester_id") REFERENCES "users"("id");
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_location_fk" FOREIGN KEY ("workspace_id", "source_location_id") REFERENCES "resource_locations"("workspace_id", "id");
-- tasks/projects have no (workspace_id, id) key; the service verifies their workspace on every write.
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_task_fk" FOREIGN KEY ("task_id") REFERENCES "tasks"("id");
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_project_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id");
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_approval_fk" FOREIGN KEY ("approval_request_id") REFERENCES "approval_requests"("id");

ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_ws_request_fk" FOREIGN KEY ("workspace_id", "request_id") REFERENCES "material_requests"("workspace_id", "id") ON DELETE CASCADE;
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_item_fk" FOREIGN KEY ("workspace_id", "item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_variant_fk" FOREIGN KEY ("workspace_id", "variant_id") REFERENCES "inventory_variants"("workspace_id", "id");
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_uom_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "inventory_uoms"("id");

ALTER TABLE "material_events" ADD CONSTRAINT "material_events_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "material_events" ADD CONSTRAINT "material_events_request_fk" FOREIGN KEY ("workspace_id", "request_id") REFERENCES "material_requests"("workspace_id", "id");
ALTER TABLE "material_events" ADD CONSTRAINT "material_events_line_fk" FOREIGN KEY ("workspace_id", "line_id") REFERENCES "material_request_lines"("workspace_id", "id");
ALTER TABLE "material_events" ADD CONSTRAINT "material_events_transaction_fk" FOREIGN KEY ("workspace_id", "inventory_transaction_id") REFERENCES "inventory_transactions"("workspace_id", "id");
ALTER TABLE "material_events" ADD CONSTRAINT "material_events_reservation_fk" FOREIGN KEY ("workspace_id", "reservation_id") REFERENCES "inventory_reservations"("workspace_id", "id");

ALTER TABLE "material_request_lines" ADD COLUMN "superseded_at" TIMESTAMP(3);
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_superseded_ck" CHECK ("superseded_at" IS NULL OR "issued_quantity" = 0);

-- Quantity invariants (base units).
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_status_ck" CHECK ("status" IN ('DRAFT','PENDING_APPROVAL','APPROVED','REJECTED','CANCELLED','CLOSED'));
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_approval_state_ck" CHECK ("approval_state" IN ('NOT_SUBMITTED','NOT_REQUIRED','PENDING','APPROVED','REJECTED'));
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_model_ck" CHECK ("accounting_model" IN ('CUSTODY','DIRECT'));
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_qty_ck" CHECK (
  "requested_quantity" > 0
  AND ("approved_quantity" IS NULL OR ("approved_quantity" >= 0 AND "approved_quantity" <= "requested_quantity"))
  AND "cancelled_quantity" >= 0 AND "issued_quantity" >= 0 AND "acknowledged_quantity" >= 0 AND "handover_rejected_quantity" >= 0
  AND "consumed_quantity" >= 0 AND "wasted_quantity" >= 0 AND "returned_quantity" >= 0
  AND "issued_quantity" + "cancelled_quantity" <= COALESCE("approved_quantity", 0)
  AND "acknowledged_quantity" + "handover_rejected_quantity" <= "issued_quantity"
  AND "consumed_quantity" + "wasted_quantity" + "returned_quantity" <= "acknowledged_quantity");
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_variant_key_ck" CHECK ("variant_key" = COALESCE("variant_id", ''));

-- Execution history is append-only (same trigger as the stock ledger).
CREATE TRIGGER "material_events_immutable" BEFORE UPDATE OR DELETE ON "material_events"
  FOR EACH ROW EXECUTE FUNCTION inventory_ledger_immutable();
