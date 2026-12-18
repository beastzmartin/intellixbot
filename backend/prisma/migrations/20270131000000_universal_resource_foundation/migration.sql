-- Master Prompt 01: Intellix.Bot Universal Resource Foundation, Records Database, Inventory Master Data & Onboarding
-- STRICTLY ADDITIVE ONLY: No existing table or column is altered, truncated, or dropped.
-- Safe forward migration; manual rollback provided in prisma/rollbacks/20270131000000_universal_resource_foundation.down.sql

-- 1. Optional per-workspace activation & configuration state for Resource modules
CREATE TABLE "workspace_resource_modules" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "module_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DISABLED',
    "preset_key" TEXT,
    "enabled_features" TEXT NOT NULL DEFAULT '[]',
    "terminology_overrides" TEXT,
    "settings_json" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "activated_at" TIMESTAMP(3),
    "activated_by" TEXT,
    "disabled_at" TIMESTAMP(3),
    "disabled_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_resource_modules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workspace_resource_modules_key_check" CHECK ("module_key" IN ('records', 'inventory')),
    CONSTRAINT "workspace_resource_modules_status_check" CHECK ("status" IN ('DISABLED', 'ACTIVE', 'DISABLED_BY_PLAN'))
);

-- 2. Resumable 8-step workspace-scoped Resource & Inventory onboarding wizard state
CREATE TABLE "workspace_resource_onboarding" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NOT_STARTED',
    "current_step" INTEGER NOT NULL DEFAULT 1,
    "completed_steps" TEXT NOT NULL DEFAULT '[]',
    "selected_modules" TEXT NOT NULL DEFAULT '[]',
    "industry_template" TEXT,
    "preset_key" TEXT,
    "draft_payload" TEXT NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "completed_at" TIMESTAMP(3),
    "completed_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_resource_onboarding_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workspace_resource_onboarding_status_check" CHECK ("status" IN ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED')),
    CONSTRAINT "workspace_resource_onboarding_step_check" CHECK ("current_step" BETWEEN 1 AND 8)
);

-- 3. Concurrency-safe monotonic number sequences
CREATE TABLE "resource_number_sequences" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "prefix" TEXT NOT NULL DEFAULT 'REC',
    "next_value" INTEGER NOT NULL DEFAULT 1,
    "padding" INTEGER NOT NULL DEFAULT 4,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resource_number_sequences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_number_sequences_bounds_check" CHECK ("next_value" >= 1 AND "padding" BETWEEN 1 AND 12)
);

-- 4. Universal Records: Configurable Record Types
CREATE TABLE "resource_record_types" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "singular_name" TEXT NOT NULL,
    "plural_name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT NOT NULL DEFAULT 'Database',
    "color" TEXT NOT NULL DEFAULT '#4f46e5',
    "code_prefix" TEXT NOT NULL DEFAULT 'REC',
    "enable_hierarchy" BOOLEAN NOT NULL DEFAULT false,
    "allow_duplicate_names" BOOLEAN NOT NULL DEFAULT true,
    "show_in_navigation" BOOLEAN NOT NULL DEFAULT true,
    "is_system_template" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "resource_record_types_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_record_types_status_check" CHECK ("status" IN ('ACTIVE', 'ARCHIVED'))
);

-- 5. Typed Custom Field Definitions (shared across Record Types, Inventory Items, and Variants)
CREATE TABLE "resource_field_definitions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "scope_kind" TEXT NOT NULL,
    "record_type_id" TEXT,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "placeholder" TEXT,
    "field_type" TEXT NOT NULL,
    "config_json" TEXT,
    "options_json" TEXT,
    "default_value" TEXT,
    "is_required" BOOLEAN NOT NULL DEFAULT false,
    "is_unique" BOOLEAN NOT NULL DEFAULT false,
    "is_filterable" BOOLEAN NOT NULL DEFAULT true,
    "is_searchable" BOOLEAN NOT NULL DEFAULT true,
    "include_in_exports" BOOLEAN NOT NULL DEFAULT true,
    "view_role_keys" TEXT,
    "edit_role_keys" TEXT,
    "sort_order" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "resource_field_definitions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_field_definitions_scope_check" CHECK ("scope_kind" IN ('RECORD_TYPE', 'INVENTORY_ITEM', 'INVENTORY_VARIANT')),
    CONSTRAINT "resource_field_definitions_status_check" CHECK ("status" IN ('ACTIVE', 'ARCHIVED'))
);

-- 6. Dynamic Record Instances
CREATE TABLE "resource_records" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "record_type_id" TEXT NOT NULL,
    "record_number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "normalized_title" TEXT NOT NULL,
    "summary" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "owner_user_id" TEXT,
    "department_id" TEXT,
    "location_id" TEXT,
    "parent_record_id" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "primary_email" TEXT,
    "primary_phone" TEXT,
    "external_code" TEXT,
    "merged_into_record_id" TEXT,
    "merged_at" TIMESTAMP(3),
    "merged_by" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "resource_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_records_status_check" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED', 'MERGED'))
);

-- 7. Typed Custom Field Values
CREATE TABLE "resource_record_field_values" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "record_id" TEXT,
    "inventory_item_id" TEXT,
    "inventory_variant_id" TEXT,
    "field_definition_id" TEXT NOT NULL,
    "value_text" TEXT NOT NULL,
    "normalized_text" TEXT,
    "number_value" DECIMAL(30,10),
    "date_value" TIMESTAMP(3),
    "boolean_value" BOOLEAN,
    "option_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reference_id" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resource_record_field_values_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_record_field_values_single_owner_check" CHECK (num_nonnulls("record_id", "inventory_item_id", "inventory_variant_id") = 1)
);

-- 8. Typed Record Relationships
CREATE TABLE "resource_record_relationships" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "relationship_type" TEXT NOT NULL,
    "cardinality_mode" TEXT NOT NULL DEFAULT 'MANY_TO_MANY',
    "is_hierarchical" BOOLEAN NOT NULL DEFAULT false,
    "source_record_id" TEXT NOT NULL,
    "target_record_id" TEXT NOT NULL,
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resource_record_relationships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_record_relationships_distinct_check" CHECK ("source_record_id" <> "target_record_id"),
    CONSTRAINT "resource_record_relationships_cardinality_check" CHECK ("cardinality_mode" IN ('ONE_TO_ONE', 'ONE_TO_MANY', 'MANY_TO_MANY'))
);

-- 9. Saved Resource Views
CREATE TABLE "resource_saved_views" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "scope_kind" TEXT NOT NULL,
    "record_type_id" TEXT,
    "name" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'PRIVATE',
    "allowed_role_keys" TEXT,
    "filters_json" TEXT NOT NULL DEFAULT '{}',
    "sorting_json" TEXT NOT NULL DEFAULT '[]',
    "columns_json" TEXT NOT NULL DEFAULT '[]',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resource_saved_views_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_saved_views_scope_check" CHECK ("scope_kind" IN ('RECORDS', 'INVENTORY_ITEMS', 'LOCATIONS')),
    CONSTRAINT "resource_saved_views_visibility_check" CHECK ("visibility" IN ('PRIVATE', 'WORKSPACE', 'ROLE_SCOPED'))
);

-- 10. Immutable Duplicate Merge Audits
CREATE TABLE "resource_merge_audits" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "record_type_id" TEXT NOT NULL,
    "primary_record_id" TEXT NOT NULL,
    "duplicate_record_id" TEXT NOT NULL,
    "resolution_json" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resource_merge_audits_pkey" PRIMARY KEY ("id")
);

-- 11. Nested Inventory Categories
CREATE TABLE "inventory_categories" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "path" TEXT NOT NULL DEFAULT '/',
    "depth" INTEGER NOT NULL DEFAULT 0,
    "default_classification" TEXT,
    "default_tracking_mode" TEXT,
    "default_uom_id" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "inventory_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_categories_status_check" CHECK ("status" IN ('ACTIVE', 'ARCHIVED')),
    CONSTRAINT "inventory_categories_depth_check" CHECK ("depth" >= 0 AND "depth" <= 20)
);

-- 12. Units of Measure
CREATE TABLE "inventory_uoms" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "dimension" TEXT NOT NULL,
    "is_base_unit" BOOLEAN NOT NULL DEFAULT false,
    "decimal_precision" INTEGER NOT NULL DEFAULT 2,
    "is_system_preset" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_uoms_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_uoms_dimension_check" CHECK ("dimension" IN ('COUNT', 'WEIGHT', 'VOLUME', 'LENGTH', 'AREA', 'TIME', 'PACKAGING')),
    CONSTRAINT "inventory_uoms_precision_check" CHECK ("decimal_precision" BETWEEN 0 AND 10),
    CONSTRAINT "inventory_uoms_status_check" CHECK ("status" IN ('ACTIVE', 'ARCHIVED'))
);

-- 13. Exact Decimal Unit Conversions
CREATE TABLE "inventory_uom_conversions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "item_id" TEXT,
    "from_uom_id" TEXT NOT NULL,
    "to_uom_id" TEXT NOT NULL,
    "factor" DECIMAL(30,10) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_uom_conversions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_uom_conversions_positive_check" CHECK ("factor" > 0 AND "from_uom_id" <> "to_uom_id")
);

-- 14. Inventory Master Catalog Items (strictly master data — zero stock quantity/balance columns)
CREATE TABLE "inventory_items" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "item_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "description" TEXT,
    "classification" TEXT NOT NULL DEFAULT 'STOCKABLE',
    "tracking_mode" TEXT NOT NULL DEFAULT 'NONE',
    "category_id" TEXT,
    "base_uom_id" TEXT NOT NULL,
    "default_purchase_uom_id" TEXT,
    "default_issue_uom_id" TEXT,
    "has_variants" BOOLEAN NOT NULL DEFAULT false,
    "variant_axes_json" TEXT,
    "brand" TEXT,
    "manufacturer" TEXT,
    "default_unit_cost" DECIMAL(18,4),
    "default_selling_price" DECIMAL(18,4),
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "tax_code" TEXT,
    "is_taxable" BOOLEAN NOT NULL DEFAULT false,
    "min_stock_threshold" DECIMAL(18,4),
    "reorder_point" DECIMAL(18,4),
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "primary_image_url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_items_classification_check" CHECK ("classification" IN ('STOCKABLE', 'NON_STOCKABLE', 'SERVICE', 'CONSUMABLE', 'ASSET_TYPE')),
    CONSTRAINT "inventory_items_tracking_check" CHECK ("tracking_mode" IN ('NONE', 'BATCH', 'SERIAL')),
    CONSTRAINT "inventory_items_status_check" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED')),
    CONSTRAINT "inventory_items_nonneg_check" CHECK (
      ("default_unit_cost" IS NULL OR "default_unit_cost" >= 0)
      AND ("default_selling_price" IS NULL OR "default_selling_price" >= 0)
      AND ("min_stock_threshold" IS NULL OR "min_stock_threshold" >= 0)
      AND ("reorder_point" IS NULL OR "reorder_point" >= 0)
    )
);

-- 15. Product Variants
CREATE TABLE "inventory_variants" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "attribute_signature" TEXT NOT NULL,
    "attributes_json" TEXT NOT NULL,
    "uom_id" TEXT,
    "default_unit_cost" DECIMAL(18,4),
    "default_selling_price" DECIMAL(18,4),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "inventory_variants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_variants_status_check" CHECK ("status" IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
    CONSTRAINT "inventory_variants_nonneg_check" CHECK (
      ("default_unit_cost" IS NULL OR "default_unit_cost" >= 0)
      AND ("default_selling_price" IS NULL OR "default_selling_price" >= 0)
    )
);

-- 16. Workspace-Unique Item & Variant Identifiers (SKU, Barcode, QR, Part Number)
CREATE TABLE "inventory_item_identifiers" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "identifier_type" TEXT NOT NULL,
    "barcode_format" TEXT,
    "raw_value" TEXT NOT NULL,
    "normalized_value" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_item_identifiers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_item_identifiers_type_check" CHECK ("identifier_type" IN ('SKU', 'BARCODE', 'QR', 'INTERNAL_CODE', 'MANUFACTURER_PART')),
    CONSTRAINT "inventory_item_identifiers_status_check" CHECK ("status" IN ('ACTIVE', 'INACTIVE'))
);

-- 17. Hierarchical Warehouses, Branches, Zones, Aisles, Racks & Bins
CREATE TABLE "resource_locations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location_type" TEXT NOT NULL,
    "path" TEXT NOT NULL DEFAULT '/',
    "depth" INTEGER NOT NULL DEFAULT 0,
    "is_stock_holding" BOOLEAN NOT NULL DEFAULT true,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "address_line" TEXT,
    "city" TEXT,
    "state" TEXT,
    "country" TEXT,
    "postal_code" TEXT,
    "timezone" TEXT,
    "hrms_branch_id" TEXT,
    "workspace_location_id" TEXT,
    "department_id" TEXT,
    "manager_user_id" TEXT,
    "allowed_role_keys" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "resource_locations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_locations_type_check" CHECK ("location_type" IN ('BRANCH', 'WAREHOUSE', 'ZONE', 'AISLE', 'RACK', 'BIN', 'SITE', 'ROOM', 'COUNTER', 'OTHER')),
    CONSTRAINT "resource_locations_status_check" CHECK ("status" IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
    CONSTRAINT "resource_locations_depth_check" CHECK ("depth" >= 0 AND "depth" <= 20)
);

-- 18. Per-Item/Variant Location Thresholds & Default Bins
CREATE TABLE "inventory_item_locations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "location_id" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "preferred_bin_code" TEXT,
    "min_threshold" DECIMAL(18,4),
    "max_threshold" DECIMAL(18,4),
    "reorder_point" DECIMAL(18,4),
    "notes" TEXT,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_item_locations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_item_locations_nonneg_check" CHECK (
      ("min_threshold" IS NULL OR "min_threshold" >= 0)
      AND ("max_threshold" IS NULL OR "max_threshold" >= 0)
      AND ("reorder_point" IS NULL OR "reorder_point" >= 0)
    )
);

-- 19. Bulk Import & Export Jobs + Row Errors
CREATE TABLE "resource_bulk_jobs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "job_type" TEXT NOT NULL,
    "target_key" TEXT,
    "idempotency_key" TEXT,
    "file_asset_id" TEXT,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "file_size_bytes" INTEGER NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "duplicate_policy" TEXT NOT NULL DEFAULT 'FAIL',
    "rollback_on_failure" BOOLEAN NOT NULL DEFAULT false,
    "mapping_json" TEXT NOT NULL DEFAULT '{}',
    "validation_summary_json" TEXT,
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "processed_rows" INTEGER NOT NULL DEFAULT 0,
    "created_rows" INTEGER NOT NULL DEFAULT 0,
    "updated_rows" INTEGER NOT NULL DEFAULT 0,
    "skipped_rows" INTEGER NOT NULL DEFAULT 0,
    "failed_rows" INTEGER NOT NULL DEFAULT 0,
    "created_entity_ids_json" TEXT NOT NULL DEFAULT '[]',
    "error_message" TEXT,
    "locked_until" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "rolled_back_at" TIMESTAMP(3),
    "rolled_back_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resource_bulk_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resource_bulk_jobs_status_check" CHECK ("status" IN ('DRAFT', 'VALIDATED', 'QUEUED', 'RUNNING', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELLED', 'ROLLED_BACK')),
    CONSTRAINT "resource_bulk_jobs_dup_check" CHECK ("duplicate_policy" IN ('FAIL', 'SKIP', 'UPDATE'))
);

CREATE TABLE "resource_bulk_row_errors" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "row_number" INTEGER NOT NULL,
    "column_key" TEXT,
    "error_code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "raw_row_json" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resource_bulk_row_errors_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- Indexes & Partial Unique Constraints
-- ============================================================================

CREATE INDEX "workspace_resource_modules_workspace_id_status_idx" ON "workspace_resource_modules"("workspace_id", "status");
CREATE UNIQUE INDEX "workspace_resource_modules_workspace_id_module_key_key" ON "workspace_resource_modules"("workspace_id", "module_key");
CREATE UNIQUE INDEX "workspace_resource_onboarding_workspace_id_key" ON "workspace_resource_onboarding"("workspace_id");
CREATE UNIQUE INDEX "resource_number_sequences_workspace_id_scope_key_key" ON "resource_number_sequences"("workspace_id", "scope_key");

CREATE INDEX "resource_record_types_workspace_id_status_idx" ON "resource_record_types"("workspace_id", "status");
CREATE UNIQUE INDEX "resource_record_types_workspace_id_key_key" ON "resource_record_types"("workspace_id", "key");

CREATE INDEX "resource_field_definitions_workspace_id_scope_kind_record_t_idx" ON "resource_field_definitions"("workspace_id", "scope_kind", "record_type_id", "status");
CREATE UNIQUE INDEX "resource_field_definitions_ws_scope_null_rt_key_uq" ON "resource_field_definitions"("workspace_id", "scope_kind", "key") WHERE "record_type_id" IS NULL;
CREATE UNIQUE INDEX "resource_field_definitions_ws_scope_rt_key_uq" ON "resource_field_definitions"("workspace_id", "scope_kind", "record_type_id", "key") WHERE "record_type_id" IS NOT NULL;

CREATE INDEX "resource_records_workspace_id_record_type_id_status_idx" ON "resource_records"("workspace_id", "record_type_id", "status");
CREATE INDEX "resource_records_workspace_id_normalized_title_idx" ON "resource_records"("workspace_id", "normalized_title");
CREATE INDEX "resource_records_workspace_id_primary_email_idx" ON "resource_records"("workspace_id", "primary_email");
CREATE INDEX "resource_records_workspace_id_primary_phone_idx" ON "resource_records"("workspace_id", "primary_phone");
CREATE INDEX "resource_records_workspace_id_external_code_idx" ON "resource_records"("workspace_id", "external_code");
CREATE INDEX "resource_records_workspace_id_owner_user_id_idx" ON "resource_records"("workspace_id", "owner_user_id");
CREATE INDEX "resource_records_workspace_id_department_id_idx" ON "resource_records"("workspace_id", "department_id");
CREATE INDEX "resource_records_parent_record_id_idx" ON "resource_records"("parent_record_id");
CREATE UNIQUE INDEX "resource_records_workspace_id_record_type_id_record_number_key" ON "resource_records"("workspace_id", "record_type_id", "record_number");

CREATE INDEX "res_fv_ws_def_idx" ON "resource_record_field_values"("workspace_id", "field_definition_id");
CREATE INDEX "resource_record_field_values_record_id_idx" ON "resource_record_field_values"("record_id");
CREATE INDEX "resource_record_field_values_inventory_item_id_idx" ON "resource_record_field_values"("inventory_item_id");
CREATE INDEX "resource_record_field_values_inventory_variant_id_idx" ON "resource_record_field_values"("inventory_variant_id");
CREATE INDEX "res_fv_ws_def_num_idx" ON "resource_record_field_values"("workspace_id", "field_definition_id", "number_value");
CREATE INDEX "res_fv_ws_def_date_idx" ON "resource_record_field_values"("workspace_id", "field_definition_id", "date_value");
CREATE INDEX "res_fv_ws_def_text_idx" ON "resource_record_field_values"("workspace_id", "field_definition_id", "normalized_text");
CREATE UNIQUE INDEX "res_fv_record_field_uq" ON "resource_record_field_values"("record_id", "field_definition_id") WHERE "record_id" IS NOT NULL;
CREATE UNIQUE INDEX "res_fv_item_field_uq" ON "resource_record_field_values"("inventory_item_id", "field_definition_id") WHERE "inventory_item_id" IS NOT NULL;
CREATE UNIQUE INDEX "res_fv_variant_field_uq" ON "resource_record_field_values"("inventory_variant_id", "field_definition_id") WHERE "inventory_variant_id" IS NOT NULL;

CREATE INDEX "resource_record_relationships_workspace_id_source_record_id_idx" ON "resource_record_relationships"("workspace_id", "source_record_id");
CREATE INDEX "resource_record_relationships_workspace_id_target_record_id_idx" ON "resource_record_relationships"("workspace_id", "target_record_id");
CREATE UNIQUE INDEX "resource_record_relationships_workspace_id_relationship_typ_key" ON "resource_record_relationships"("workspace_id", "relationship_type", "source_record_id", "target_record_id");

CREATE INDEX "resource_saved_views_workspace_id_scope_kind_record_type_id_idx" ON "resource_saved_views"("workspace_id", "scope_kind", "record_type_id");
CREATE INDEX "resource_merge_audits_workspace_id_primary_record_id_idx" ON "resource_merge_audits"("workspace_id", "primary_record_id");
CREATE INDEX "resource_merge_audits_workspace_id_duplicate_record_id_idx" ON "resource_merge_audits"("workspace_id", "duplicate_record_id");

CREATE INDEX "inventory_categories_workspace_id_parent_id_status_idx" ON "inventory_categories"("workspace_id", "parent_id", "status");
CREATE INDEX "inventory_categories_workspace_id_path_idx" ON "inventory_categories"("workspace_id", "path");
CREATE UNIQUE INDEX "inventory_categories_ws_root_slug_uq" ON "inventory_categories"("workspace_id", "slug") WHERE "parent_id" IS NULL;
CREATE UNIQUE INDEX "inventory_categories_ws_parent_slug_uq" ON "inventory_categories"("workspace_id", "parent_id", "slug") WHERE "parent_id" IS NOT NULL;

CREATE INDEX "inventory_uoms_workspace_id_dimension_status_idx" ON "inventory_uoms"("workspace_id", "dimension", "status");
CREATE UNIQUE INDEX "inventory_uoms_workspace_id_code_key" ON "inventory_uoms"("workspace_id", "code");

CREATE INDEX "inventory_uom_conversions_workspace_id_item_id_from_uom_id__idx" ON "inventory_uom_conversions"("workspace_id", "item_id", "from_uom_id", "to_uom_id");
CREATE UNIQUE INDEX "inventory_uom_conv_global_uq" ON "inventory_uom_conversions"("workspace_id", "from_uom_id", "to_uom_id") WHERE "item_id" IS NULL;
CREATE UNIQUE INDEX "inventory_uom_conv_item_uq" ON "inventory_uom_conversions"("workspace_id", "item_id", "from_uom_id", "to_uom_id") WHERE "item_id" IS NOT NULL;

CREATE INDEX "inventory_items_workspace_id_status_classification_idx" ON "inventory_items"("workspace_id", "status", "classification");
CREATE INDEX "inventory_items_workspace_id_category_id_idx" ON "inventory_items"("workspace_id", "category_id");
CREATE INDEX "inventory_items_workspace_id_normalized_name_idx" ON "inventory_items"("workspace_id", "normalized_name");
CREATE UNIQUE INDEX "inventory_items_workspace_id_item_code_key" ON "inventory_items"("workspace_id", "item_code");

CREATE INDEX "inventory_variants_item_id_status_idx" ON "inventory_variants"("item_id", "status");
CREATE UNIQUE INDEX "inventory_variants_workspace_id_variant_code_key" ON "inventory_variants"("workspace_id", "variant_code");
CREATE UNIQUE INDEX "inventory_variants_workspace_id_item_id_attribute_signature_key" ON "inventory_variants"("workspace_id", "item_id", "attribute_signature");

CREATE INDEX "inventory_item_identifiers_workspace_id_item_id_status_idx" ON "inventory_item_identifiers"("workspace_id", "item_id", "status");
CREATE INDEX "inventory_item_identifiers_workspace_id_variant_id_idx" ON "inventory_item_identifiers"("workspace_id", "variant_id");
CREATE UNIQUE INDEX "inventory_item_identifiers_workspace_id_identifier_type_nor_key" ON "inventory_item_identifiers"("workspace_id", "identifier_type", "normalized_value");

CREATE INDEX "resource_locations_workspace_id_parent_id_status_idx" ON "resource_locations"("workspace_id", "parent_id", "status");
CREATE INDEX "resource_locations_workspace_id_location_type_status_idx" ON "resource_locations"("workspace_id", "location_type", "status");
CREATE INDEX "resource_locations_workspace_id_path_idx" ON "resource_locations"("workspace_id", "path");
CREATE UNIQUE INDEX "resource_locations_workspace_id_code_key" ON "resource_locations"("workspace_id", "code");
CREATE UNIQUE INDEX "resource_locations_ws_single_default_uq" ON "resource_locations"("workspace_id") WHERE "is_default" = true AND "status" = 'ACTIVE';

CREATE INDEX "inventory_item_locations_workspace_id_item_id_location_id_idx" ON "inventory_item_locations"("workspace_id", "item_id", "location_id");
CREATE UNIQUE INDEX "inventory_item_loc_item_uq" ON "inventory_item_locations"("workspace_id", "item_id", "location_id") WHERE "variant_id" IS NULL;
CREATE UNIQUE INDEX "inventory_item_loc_variant_uq" ON "inventory_item_locations"("workspace_id", "item_id", "variant_id", "location_id") WHERE "variant_id" IS NOT NULL;

CREATE INDEX "resource_bulk_jobs_workspace_id_status_created_at_idx" ON "resource_bulk_jobs"("workspace_id", "status", "created_at");
CREATE INDEX "resource_bulk_jobs_status_locked_until_idx" ON "resource_bulk_jobs"("status", "locked_until");
CREATE UNIQUE INDEX "resource_bulk_jobs_workspace_id_idempotency_key_key" ON "resource_bulk_jobs"("workspace_id", "idempotency_key");
CREATE INDEX "resource_bulk_row_errors_job_id_row_number_idx" ON "resource_bulk_row_errors"("job_id", "row_number");

-- ============================================================================
-- Foreign Keys
-- ============================================================================

ALTER TABLE "workspace_resource_modules" ADD CONSTRAINT "workspace_resource_modules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workspace_resource_onboarding" ADD CONSTRAINT "workspace_resource_onboarding_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_number_sequences" ADD CONSTRAINT "resource_number_sequences_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_record_types" ADD CONSTRAINT "resource_record_types_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_field_definitions" ADD CONSTRAINT "resource_field_definitions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_field_definitions" ADD CONSTRAINT "resource_field_definitions_record_type_id_fkey" FOREIGN KEY ("record_type_id") REFERENCES "resource_record_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_records" ADD CONSTRAINT "resource_records_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_records" ADD CONSTRAINT "resource_records_record_type_id_fkey" FOREIGN KEY ("record_type_id") REFERENCES "resource_record_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_records" ADD CONSTRAINT "resource_records_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "resource_records" ADD CONSTRAINT "resource_records_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "resource_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "resource_records" ADD CONSTRAINT "resource_records_parent_record_id_fkey" FOREIGN KEY ("parent_record_id") REFERENCES "resource_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "resource_record_field_values" ADD CONSTRAINT "resource_record_field_values_field_definition_id_fkey" FOREIGN KEY ("field_definition_id") REFERENCES "resource_field_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_record_field_values" ADD CONSTRAINT "resource_record_field_values_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "resource_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_record_field_values" ADD CONSTRAINT "resource_record_field_values_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_record_field_values" ADD CONSTRAINT "resource_record_field_values_inventory_variant_id_fkey" FOREIGN KEY ("inventory_variant_id") REFERENCES "inventory_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_record_relationships" ADD CONSTRAINT "resource_record_relationships_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_record_relationships" ADD CONSTRAINT "resource_record_relationships_source_record_id_fkey" FOREIGN KEY ("source_record_id") REFERENCES "resource_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_record_relationships" ADD CONSTRAINT "resource_record_relationships_target_record_id_fkey" FOREIGN KEY ("target_record_id") REFERENCES "resource_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_saved_views" ADD CONSTRAINT "resource_saved_views_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_saved_views" ADD CONSTRAINT "resource_saved_views_record_type_id_fkey" FOREIGN KEY ("record_type_id") REFERENCES "resource_record_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_merge_audits" ADD CONSTRAINT "resource_merge_audits_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_merge_audits" ADD CONSTRAINT "resource_merge_audits_record_type_id_fkey" FOREIGN KEY ("record_type_id") REFERENCES "resource_record_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_categories" ADD CONSTRAINT "inventory_categories_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_categories" ADD CONSTRAINT "inventory_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "inventory_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_categories" ADD CONSTRAINT "inventory_categories_default_uom_id_fkey" FOREIGN KEY ("default_uom_id") REFERENCES "inventory_uoms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_uoms" ADD CONSTRAINT "inventory_uoms_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_uom_conversions" ADD CONSTRAINT "inventory_uom_conversions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_uom_conversions" ADD CONSTRAINT "inventory_uom_conversions_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_uom_conversions" ADD CONSTRAINT "inventory_uom_conversions_from_uom_id_fkey" FOREIGN KEY ("from_uom_id") REFERENCES "inventory_uoms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_uom_conversions" ADD CONSTRAINT "inventory_uom_conversions_to_uom_id_fkey" FOREIGN KEY ("to_uom_id") REFERENCES "inventory_uoms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "inventory_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_base_uom_id_fkey" FOREIGN KEY ("base_uom_id") REFERENCES "inventory_uoms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_default_purchase_uom_id_fkey" FOREIGN KEY ("default_purchase_uom_id") REFERENCES "inventory_uoms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_default_issue_uom_id_fkey" FOREIGN KEY ("default_issue_uom_id") REFERENCES "inventory_uoms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_variants" ADD CONSTRAINT "inventory_variants_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_variants" ADD CONSTRAINT "inventory_variants_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_variants" ADD CONSTRAINT "inventory_variants_uom_id_fkey" FOREIGN KEY ("uom_id") REFERENCES "inventory_uoms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_item_identifiers" ADD CONSTRAINT "inventory_item_identifiers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_item_identifiers" ADD CONSTRAINT "inventory_item_identifiers_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_item_identifiers" ADD CONSTRAINT "inventory_item_identifiers_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "inventory_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_locations" ADD CONSTRAINT "resource_locations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_locations" ADD CONSTRAINT "resource_locations_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "resource_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "resource_locations" ADD CONSTRAINT "resource_locations_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_item_locations" ADD CONSTRAINT "inventory_item_locations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_item_locations" ADD CONSTRAINT "inventory_item_locations_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_item_locations" ADD CONSTRAINT "inventory_item_locations_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "inventory_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_item_locations" ADD CONSTRAINT "inventory_item_locations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "resource_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "resource_bulk_jobs" ADD CONSTRAINT "resource_bulk_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resource_bulk_row_errors" ADD CONSTRAINT "resource_bulk_row_errors_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "resource_bulk_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
