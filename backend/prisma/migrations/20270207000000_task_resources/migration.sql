-- Master Prompt 03, Stage 03 — task ↔ record links, task material requirements, service kits.
-- Additive only. Planning documents: nothing here holds or moves stock.

-- Workspace-scoped key so links can reference records of the same workspace only.
CREATE UNIQUE INDEX "resource_records_workspace_id_id_key" ON "resource_records"("workspace_id", "id");

-- ---------------------------------------------------------------------------
-- Task ↔ record links (section 7)
-- ---------------------------------------------------------------------------
CREATE TABLE "task_record_links" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "relationship_role" TEXT,
    -- Execution snapshot (title, number, type, phone, email, address) taken when linked.
    "snapshot_json" TEXT NOT NULL DEFAULT '{}',
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "removed_at" TIMESTAMP(3),
    "removed_by" TEXT,

    CONSTRAINT "task_record_links_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "task_record_links_workspace_id_task_id_idx" ON "task_record_links"("workspace_id", "task_id");
CREATE INDEX "task_record_links_workspace_id_record_id_idx" ON "task_record_links"("workspace_id", "record_id");
-- One active link per task/record pair, one active primary record per task.
CREATE UNIQUE INDEX "task_record_links_active_pair_key" ON "task_record_links"("task_id", "record_id") WHERE "removed_at" IS NULL;
CREATE UNIQUE INDEX "task_record_links_active_primary_key" ON "task_record_links"("task_id") WHERE "removed_at" IS NULL AND "is_primary";

ALTER TABLE "task_record_links" ADD CONSTRAINT "task_record_links_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "task_record_links" ADD CONSTRAINT "task_record_links_task_fk" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;
-- RESTRICT: a record with task history cannot be hard-deleted (archive keeps history).
ALTER TABLE "task_record_links" ADD CONSTRAINT "task_record_links_record_fk" FOREIGN KEY ("workspace_id", "record_id") REFERENCES "resource_records"("workspace_id", "id") ON DELETE RESTRICT;
ALTER TABLE "task_record_links" ADD CONSTRAINT "task_record_links_creator_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id");

-- ---------------------------------------------------------------------------
-- Service material kits (section 9) — versions and their lines are immutable.
-- ---------------------------------------------------------------------------
CREATE TABLE "service_recipes" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "applies_to" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "service_recipes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_recipes_status_ck" CHECK ("status" IN ('ACTIVE', 'ARCHIVED'))
);
CREATE UNIQUE INDEX "service_recipes_workspace_id_code_key" ON "service_recipes"("workspace_id", "code");
CREATE UNIQUE INDEX "service_recipes_workspace_id_id_key" ON "service_recipes"("workspace_id", "id");
CREATE INDEX "service_recipes_workspace_id_status_idx" ON "service_recipes"("workspace_id", "status");

CREATE TABLE "service_recipe_versions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "recipe_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "expected_duration_minutes" INTEGER,
    "change_note" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "service_recipe_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_recipe_versions_version_ck" CHECK ("version" >= 1)
);
CREATE UNIQUE INDEX "service_recipe_versions_recipe_id_version_key" ON "service_recipe_versions"("recipe_id", "version");
CREATE UNIQUE INDEX "service_recipe_versions_workspace_id_id_key" ON "service_recipe_versions"("workspace_id", "id");

CREATE TABLE "service_recipe_lines" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "recipe_version_id" TEXT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "line_kind" TEXT NOT NULL DEFAULT 'MATERIAL',
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "variant_key" TEXT NOT NULL DEFAULT '',
    "quantity" DECIMAL(30,10) NOT NULL,
    "entered_quantity" DECIMAL(30,10) NOT NULL,
    "entered_uom_id" TEXT NOT NULL,
    "conversion_factor" DECIMAL(30,10) NOT NULL,
    "is_optional" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,

    CONSTRAINT "service_recipe_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_recipe_lines_kind_ck" CHECK ("line_kind" IN ('MATERIAL', 'TOOL')),
    CONSTRAINT "service_recipe_lines_qty_ck" CHECK ("quantity" > 0 AND "entered_quantity" > 0 AND "conversion_factor" > 0)
);
CREATE UNIQUE INDEX "service_recipe_lines_recipe_version_id_line_no_key" ON "service_recipe_lines"("recipe_version_id", "line_no");

ALTER TABLE "service_recipes" ADD CONSTRAINT "service_recipes_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "service_recipe_versions" ADD CONSTRAINT "service_recipe_versions_recipe_fk" FOREIGN KEY ("workspace_id", "recipe_id") REFERENCES "service_recipes"("workspace_id", "id") ON DELETE CASCADE;
ALTER TABLE "service_recipe_lines" ADD CONSTRAINT "service_recipe_lines_version_fk" FOREIGN KEY ("workspace_id", "recipe_version_id") REFERENCES "service_recipe_versions"("workspace_id", "id") ON DELETE CASCADE;
ALTER TABLE "service_recipe_lines" ADD CONSTRAINT "service_recipe_lines_item_fk" FOREIGN KEY ("workspace_id", "item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "service_recipe_lines" ADD CONSTRAINT "service_recipe_lines_variant_fk" FOREIGN KEY ("workspace_id", "variant_id") REFERENCES "inventory_variants"("workspace_id", "id");
ALTER TABLE "service_recipe_lines" ADD CONSTRAINT "service_recipe_lines_uom_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "inventory_uoms"("id");

CREATE OR REPLACE FUNCTION service_recipe_version_immutable() RETURNS trigger AS $$
BEGIN
  -- Rows may only disappear with their workspace/recipe (cascade); edits are never allowed.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Service kit versions are immutable; publish a new version instead.' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "service_recipe_versions_immutable" BEFORE UPDATE ON "service_recipe_versions"
  FOR EACH ROW EXECUTE FUNCTION service_recipe_version_immutable();
CREATE TRIGGER "service_recipe_lines_immutable" BEFORE UPDATE ON "service_recipe_lines"
  FOR EACH ROW EXECUTE FUNCTION service_recipe_version_immutable();

-- ---------------------------------------------------------------------------
-- Task material requirements (section 8) — revisioned planning lines.
-- ---------------------------------------------------------------------------
CREATE TABLE "task_material_requirement_revisions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "reason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "recipe_id" TEXT,
    "recipe_version" INTEGER,
    "actor_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),

    CONSTRAINT "task_material_requirement_revisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "task_material_requirement_revisions_source_ck" CHECK ("source" IN ('MANUAL', 'RECIPE')),
    CONSTRAINT "task_material_requirement_revisions_rev_ck" CHECK ("revision" >= 1)
);
CREATE UNIQUE INDEX "task_material_requirement_revisions_task_id_revision_key" ON "task_material_requirement_revisions"("task_id", "revision");
CREATE INDEX "task_material_requirement_revisions_workspace_id_task_id_idx" ON "task_material_requirement_revisions"("workspace_id", "task_id");

CREATE TABLE "task_material_requirements" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "line_no" INTEGER NOT NULL,
    "line_kind" TEXT NOT NULL DEFAULT 'MATERIAL',
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "variant_key" TEXT NOT NULL DEFAULT '',
    "quantity" DECIMAL(30,10) NOT NULL,
    "entered_quantity" DECIMAL(30,10) NOT NULL,
    "entered_uom_id" TEXT NOT NULL,
    "conversion_factor" DECIMAL(30,10) NOT NULL,
    "preferred_location_id" TEXT,
    "required_date" DATE,
    "is_optional" BOOLEAN NOT NULL DEFAULT false,
    "estimated_unit_cost" DECIMAL(30,10),
    "substitute_item_id" TEXT,
    "recipe_id" TEXT,
    "recipe_version" INTEGER,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "superseded_at" TIMESTAMP(3),

    CONSTRAINT "task_material_requirements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "task_material_requirements_kind_ck" CHECK ("line_kind" IN ('MATERIAL', 'TOOL')),
    CONSTRAINT "task_material_requirements_qty_ck" CHECK ("quantity" > 0 AND "entered_quantity" > 0 AND "conversion_factor" > 0),
    CONSTRAINT "task_material_requirements_cost_ck" CHECK ("estimated_unit_cost" IS NULL OR "estimated_unit_cost" >= 0)
);
CREATE UNIQUE INDEX "task_material_requirements_task_rev_line_key" ON "task_material_requirements"("task_id", "revision", "line_no");
CREATE INDEX "task_material_requirements_workspace_id_task_id_idx" ON "task_material_requirements"("workspace_id", "task_id");
CREATE INDEX "task_material_requirements_workspace_id_item_id_idx" ON "task_material_requirements"("workspace_id", "item_id");
-- Each item/variant appears once among the current lines of a task.
CREATE UNIQUE INDEX "task_material_requirements_current_item_key" ON "task_material_requirements"("task_id", "item_id", "variant_key") WHERE "superseded_at" IS NULL;

ALTER TABLE "task_material_requirement_revisions" ADD CONSTRAINT "tmr_revisions_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "task_material_requirement_revisions" ADD CONSTRAINT "tmr_revisions_task_fk" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;
ALTER TABLE "task_material_requirement_revisions" ADD CONSTRAINT "tmr_revisions_recipe_fk" FOREIGN KEY ("workspace_id", "recipe_id") REFERENCES "service_recipes"("workspace_id", "id");
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_task_fk" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_revision_fk" FOREIGN KEY ("task_id", "revision") REFERENCES "task_material_requirement_revisions"("task_id", "revision") ON DELETE CASCADE;
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_item_fk" FOREIGN KEY ("workspace_id", "item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_variant_fk" FOREIGN KEY ("workspace_id", "variant_id") REFERENCES "inventory_variants"("workspace_id", "id");
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_substitute_fk" FOREIGN KEY ("workspace_id", "substitute_item_id") REFERENCES "inventory_items"("workspace_id", "id");
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_location_fk" FOREIGN KEY ("workspace_id", "preferred_location_id") REFERENCES "resource_locations"("workspace_id", "id");
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_uom_fk" FOREIGN KEY ("entered_uom_id") REFERENCES "inventory_uoms"("id");
ALTER TABLE "task_material_requirements" ADD CONSTRAINT "tmr_recipe_fk" FOREIGN KEY ("workspace_id", "recipe_id") REFERENCES "service_recipes"("workspace_id", "id");
