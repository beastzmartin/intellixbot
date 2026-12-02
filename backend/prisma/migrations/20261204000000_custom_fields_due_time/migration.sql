-- Custom fields engine (options, scopes, typed values) and per-workspace personal due time.

-- AlterTable
ALTER TABLE "custom_fields" ADD COLUMN     "created_by" TEXT,
ADD COLUMN     "placeholder" TEXT,
ADD COLUMN     "required_since" TIMESTAMP(3),
ADD COLUMN     "updated_by" TEXT;

-- AlterTable
ALTER TABLE "task_custom_field_values" ADD COLUMN     "boolean_value" BOOLEAN,
ADD COLUMN     "date_value" TIMESTAMP(3),
ADD COLUMN     "member_id" TEXT,
ADD COLUMN     "number_value" DECIMAL(30,10),
ADD COLUMN     "option_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "updated_by" TEXT;

-- AlterTable
ALTER TABLE "user_workspace_states" ADD COLUMN     "default_due_time_override" TEXT,
ADD COLUMN     "default_due_time_updated_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "workspace_task_policies" ADD COLUMN     "default_due_time_updated_at" TIMESTAMP(3),
ADD COLUMN     "default_due_time_updated_by" TEXT;

-- CreateTable
CREATE TABLE "custom_field_options" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "custom_field_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#64748b',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_field_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_field_scopes" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "custom_field_id" TEXT NOT NULL,
    "department_id" TEXT,
    "project_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "custom_field_scopes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "custom_field_options_workspace_id_idx" ON "custom_field_options"("workspace_id");

-- CreateIndex
CREATE INDEX "custom_field_options_custom_field_id_sort_order_idx" ON "custom_field_options"("custom_field_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "custom_field_options_custom_field_id_key_key" ON "custom_field_options"("custom_field_id", "key");

-- CreateIndex
CREATE INDEX "custom_field_scopes_workspace_id_department_id_idx" ON "custom_field_scopes"("workspace_id", "department_id");

-- CreateIndex
CREATE INDEX "custom_field_scopes_workspace_id_project_id_idx" ON "custom_field_scopes"("workspace_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_field_scopes_custom_field_id_department_id_key" ON "custom_field_scopes"("custom_field_id", "department_id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_field_scopes_custom_field_id_project_id_key" ON "custom_field_scopes"("custom_field_id", "project_id");

-- CreateIndex
CREATE INDEX "custom_fields_workspace_id_is_archived_sort_order_idx" ON "custom_fields"("workspace_id", "is_archived", "sort_order");

-- CreateIndex
CREATE INDEX "task_custom_field_values_workspace_id_custom_field_id_numbe_idx" ON "task_custom_field_values"("workspace_id", "custom_field_id", "number_value");

-- CreateIndex
CREATE INDEX "task_custom_field_values_workspace_id_custom_field_id_date__idx" ON "task_custom_field_values"("workspace_id", "custom_field_id", "date_value");

-- CreateIndex
CREATE INDEX "task_custom_field_values_workspace_id_custom_field_id_membe_idx" ON "task_custom_field_values"("workspace_id", "custom_field_id", "member_id");

-- AddForeignKey
ALTER TABLE "custom_field_options" ADD CONSTRAINT "custom_field_options_custom_field_id_fkey" FOREIGN KEY ("custom_field_id") REFERENCES "custom_fields"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_scopes" ADD CONSTRAINT "custom_field_scopes_custom_field_id_fkey" FOREIGN KEY ("custom_field_id") REFERENCES "custom_fields"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_scopes" ADD CONSTRAINT "custom_field_scopes_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_scopes" ADD CONSTRAINT "custom_field_scopes_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A scope row names exactly one department or one project.
ALTER TABLE "custom_field_scopes" ADD CONSTRAINT "custom_field_scopes_one_target" CHECK (("department_id" IS NULL) <> ("project_id" IS NULL));

-- Due times are wall-clock HH:mm.
ALTER TABLE "user_workspace_states" ADD CONSTRAINT "user_workspace_states_due_time" CHECK ("default_due_time_override" IS NULL OR "default_due_time_override" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- Multi-select filters.
CREATE INDEX "task_custom_field_values_option_keys_idx" ON "task_custom_field_values" USING GIN ("option_keys");

-- Departments and projects move from JSON / project_id to scope rows. Records of another workspace are left behind.
DO $$
DECLARE f RECORD; ids JSONB; o JSONB; i INT; k TEXT; l TEXT;
BEGIN
  FOR f IN SELECT * FROM custom_fields LOOP
    BEGIN
      ids := COALESCE(NULLIF(f.scope_ids, '')::jsonb, '[]'::jsonb);
    EXCEPTION WHEN OTHERS THEN ids := '[]'::jsonb;
    END;
    IF f.project_id IS NOT NULL OR f.scope_type = 'PROJECT' THEN
      INSERT INTO custom_field_scopes (id, workspace_id, custom_field_id, project_id)
      SELECT gen_random_uuid()::text, f.workspace_id, f.id, p.id FROM projects p
      WHERE p.workspace_id = f.workspace_id
        AND (p.id = f.project_id OR (f.scope_type = 'PROJECT' AND jsonb_typeof(ids) = 'array' AND ids ? p.id))
      ON CONFLICT DO NOTHING;
      UPDATE custom_fields SET scope_type = 'PROJECT', project_id = NULL, scope_ids = NULL WHERE id = f.id;
    ELSIF f.scope_type = 'DEPARTMENT' THEN
      INSERT INTO custom_field_scopes (id, workspace_id, custom_field_id, department_id)
      SELECT gen_random_uuid()::text, f.workspace_id, f.id, d.id FROM departments d
      WHERE d.workspace_id = f.workspace_id AND jsonb_typeof(ids) = 'array' AND ids ? d.id
      ON CONFLICT DO NOTHING;
      UPDATE custom_fields SET scope_ids = NULL WHERE id = f.id;
    END IF;
    -- Restricted fields that named nothing used to appear everywhere.
    IF f.scope_type IN ('PROJECT', 'DEPARTMENT') AND f.project_id IS NULL AND (jsonb_typeof(ids) <> 'array' OR jsonb_array_length(ids) = 0) THEN
      UPDATE custom_fields SET scope_type = 'WORKSPACE' WHERE id = f.id;
    END IF;
    IF f.field_type IN ('SINGLE_SELECT', 'MULTI_SELECT') THEN
      BEGIN
        i := 0;
        FOR o IN SELECT * FROM jsonb_array_elements(COALESCE(NULLIF(f.configuration, '')::jsonb -> 'options', '[]'::jsonb)) LOOP
          k := CASE WHEN jsonb_typeof(o) = 'string' THEN o #>> '{}' ELSE o ->> 'value' END;
          l := CASE WHEN jsonb_typeof(o) = 'string' THEN o #>> '{}' ELSE COALESCE(o ->> 'label', o ->> 'value') END;
          IF COALESCE(k, '') <> '' THEN
            INSERT INTO custom_field_options (id, workspace_id, custom_field_id, key, label, sort_order, updated_at)
            VALUES (gen_random_uuid()::text, f.workspace_id, f.id, k, l, i, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;
            i := i + 1;
          END IF;
        END LOOP;
        UPDATE custom_fields SET configuration = (configuration::jsonb - 'options')::text WHERE id = f.id AND configuration IS NOT NULL AND configuration <> '';
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;
  END LOOP;
END $$;

UPDATE custom_fields SET required_since = created_at WHERE is_required;

-- Typed copies of values saved before this migration.
UPDATE task_custom_field_values v SET
  number_value = CASE WHEN f.field_type IN ('NUMBER','DECIMAL','CURRENCY','PERCENTAGE','RATING','DURATION') AND v.value ~ '^-?[0-9]{1,18}([.][0-9]{1,10})?$' THEN v.value::numeric END,
  boolean_value = CASE WHEN f.field_type IN ('CHECKBOX','BOOLEAN_YES_NO') THEN lower(v.value) IN ('true','yes','1') END,
  option_keys = CASE WHEN f.field_type = 'SINGLE_SELECT' AND v.value <> '' THEN ARRAY[v.value] ELSE '{}' END,
  member_id = CASE WHEN f.field_type = 'USER' THEN NULLIF(v.value, '') END
FROM custom_fields f WHERE f.id = v.custom_field_id;

-- A personal due time used to follow a person into every workspace; keep it where they are a member today.
INSERT INTO user_workspace_states (id, user_id, workspace_id, default_due_time_override, default_due_time_updated_at, updated_at)
SELECT gen_random_uuid()::text, p.user_id, m.workspace_id, p.default_due_time_override, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM user_workspace_preferences p JOIN workspace_memberships m ON m.user_id = p.user_id AND m.status = 'ACTIVE'
WHERE p.default_due_time_override ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
ON CONFLICT (user_id, workspace_id) DO UPDATE SET default_due_time_override = EXCLUDED.default_due_time_override, default_due_time_updated_at = EXCLUDED.default_due_time_updated_at;
