-- Master Prompt 04 — industry template marketplace (installations and component provenance). Additive only.
CREATE TABLE "template_installations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "template_key" TEXT NOT NULL,
    "template_version" TEXT NOT NULL,
    "manifest_hash" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "selected_components" TEXT NOT NULL,
    "decisions" TEXT NOT NULL DEFAULT '{}',
    "results" TEXT NOT NULL DEFAULT '[]',
    "actor_id" TEXT NOT NULL,
    "error" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "finished_at" TIMESTAMP(3),
    CONSTRAINT "template_installations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "template_installations_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE,
    CONSTRAINT "template_installations_actor_fk" FOREIGN KEY ("actor_id") REFERENCES "users"("id"),
    CONSTRAINT "template_installations_status_ck" CHECK ("status" IN ('RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED'))
);
CREATE UNIQUE INDEX "template_installations_workspace_id_idempotency_key_key" ON "template_installations"("workspace_id", "idempotency_key");
CREATE INDEX "template_installations_workspace_id_template_key_started_at_idx" ON "template_installations"("workspace_id", "template_key", "started_at");
-- One installation runs at a time per workspace: quota checks and component reuse never interleave.
CREATE UNIQUE INDEX "template_installations_one_running_key" ON "template_installations"("workspace_id") WHERE "status" = 'RUNNING';

CREATE TABLE "template_component_mappings" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "template_key" TEXT NOT NULL,
    "component_key" TEXT NOT NULL,
    "component_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "source_version" TEXT NOT NULL,
    "installation_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    CONSTRAINT "template_component_mappings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "template_component_mappings_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE,
    CONSTRAINT "template_component_mappings_installation_fk" FOREIGN KEY ("installation_id") REFERENCES "template_installations"("id") ON DELETE CASCADE,
    CONSTRAINT "template_component_mappings_type_ck" CHECK ("component_type" IN ('UOM', 'CONVERSION', 'CATEGORY', 'LOCATION', 'ITEM', 'RECORD_TYPE', 'RECORD_FIELD')),
    CONSTRAINT "template_component_mappings_action_ck" CHECK ("action" IN ('CREATED', 'REUSED'))
);
CREATE UNIQUE INDEX "template_component_mappings_workspace_id_template_key_component_key_key" ON "template_component_mappings"("workspace_id", "template_key", "component_key");
CREATE INDEX "template_component_mappings_workspace_id_resource_id_idx" ON "template_component_mappings"("workspace_id", "resource_id");
