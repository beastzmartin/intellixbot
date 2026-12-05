-- Prompt 5 (HIER-011, HIER-018, HIER-019): Staged cleanup + DB constraints for direct self-links,
-- same-workspace references, and indexed hierarchy traversal.

-- 1. Staged cleanup before constraint validation (preserves valid rows, repairs provably invalid refs)
DELETE FROM "employee_reporting_relationships" err
WHERE err."user_id" = err."manager_user_id"
   OR NOT EXISTS (
        SELECT 1 FROM "workspace_memberships" wm
        WHERE wm."workspace_id" = err."workspace_id" AND wm."user_id" = err."user_id"
      )
   OR NOT EXISTS (
        SELECT 1 FROM "workspace_memberships" wm
        WHERE wm."workspace_id" = err."workspace_id" AND wm."user_id" = err."manager_user_id"
      );

UPDATE "workspace_memberships" wm
SET "reporting_manager_id" = NULL
WHERE wm."reporting_manager_id" = wm."user_id"
   OR (
        wm."reporting_manager_id" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "workspace_memberships" mgr
          WHERE mgr."workspace_id" = wm."workspace_id" AND mgr."user_id" = wm."reporting_manager_id"
        )
      );

UPDATE "employees" e
SET "reporting_manager_id" = NULL
WHERE e."user_id" IS NOT NULL AND e."reporting_manager_id" = e."user_id";

UPDATE "employees" e
SET "primary_manager_employee_id" = NULL
WHERE e."primary_manager_employee_id" = e."id"
   OR (
        e."primary_manager_employee_id" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "employees" mgr
          WHERE mgr."workspace_id" = e."workspace_id" AND mgr."id" = e."primary_manager_employee_id"
        )
      );

UPDATE "employees" e
SET "secondary_manager_employee_id" = NULL
WHERE e."secondary_manager_employee_id" = e."id"
   OR (
        e."secondary_manager_employee_id" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "employees" sec
          WHERE sec."workspace_id" = e."workspace_id" AND sec."id" = e."secondary_manager_employee_id"
        )
      );

UPDATE "departments" d
SET "parent_department_id" = NULL
WHERE d."parent_department_id" = d."id"
   OR (
        d."parent_department_id" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "departments" p
          WHERE p."workspace_id" = d."workspace_id" AND p."id" = d."parent_department_id"
        )
      );

-- 2. Composite uniqueness for same-workspace FKs
CREATE UNIQUE INDEX IF NOT EXISTS "departments_workspace_id_id_key" ON "departments" ("workspace_id", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "employees_workspace_id_id_key" ON "employees" ("workspace_id", "id");

-- 3. Self-link CHECK constraints (added NOT VALID then VALIDATED)
ALTER TABLE "workspace_memberships"
  ADD CONSTRAINT "chk_wm_no_self_reporting"
  CHECK ("reporting_manager_id" IS NULL OR "reporting_manager_id" <> "user_id") NOT VALID;
ALTER TABLE "workspace_memberships" VALIDATE CONSTRAINT "chk_wm_no_self_reporting";

ALTER TABLE "employees"
  ADD CONSTRAINT "chk_emp_no_self_reporting_user"
  CHECK ("reporting_manager_id" IS NULL OR "user_id" IS NULL OR "reporting_manager_id" <> "user_id") NOT VALID;
ALTER TABLE "employees" VALIDATE CONSTRAINT "chk_emp_no_self_reporting_user";

ALTER TABLE "employees"
  ADD CONSTRAINT "chk_emp_no_self_primary_manager_emp"
  CHECK ("primary_manager_employee_id" IS NULL OR "primary_manager_employee_id" <> "id") NOT VALID;
ALTER TABLE "employees" VALIDATE CONSTRAINT "chk_emp_no_self_primary_manager_emp";

ALTER TABLE "employees"
  ADD CONSTRAINT "chk_emp_no_self_secondary_manager_emp"
  CHECK ("secondary_manager_employee_id" IS NULL OR "secondary_manager_employee_id" <> "id") NOT VALID;
ALTER TABLE "employees" VALIDATE CONSTRAINT "chk_emp_no_self_secondary_manager_emp";

ALTER TABLE "employee_reporting_relationships"
  ADD CONSTRAINT "chk_err_no_self_reporting"
  CHECK ("user_id" <> "manager_user_id") NOT VALID;
ALTER TABLE "employee_reporting_relationships" VALIDATE CONSTRAINT "chk_err_no_self_reporting";

ALTER TABLE "departments"
  ADD CONSTRAINT "chk_dept_no_self_parent"
  CHECK ("parent_department_id" IS NULL OR "parent_department_id" <> "id") NOT VALID;
ALTER TABLE "departments" VALIDATE CONSTRAINT "chk_dept_no_self_parent";

-- 4. Same-workspace foreign key constraints (PG 15+ partial column ON DELETE SET NULL)
ALTER TABLE "workspace_memberships"
  ADD CONSTRAINT "fk_wm_reporting_manager_same_ws"
  FOREIGN KEY ("workspace_id", "reporting_manager_id")
  REFERENCES "workspace_memberships" ("workspace_id", "user_id")
  ON DELETE SET NULL ("reporting_manager_id") NOT VALID;
ALTER TABLE "workspace_memberships" VALIDATE CONSTRAINT "fk_wm_reporting_manager_same_ws";

ALTER TABLE "employee_reporting_relationships"
  ADD CONSTRAINT "fk_err_member_same_ws"
  FOREIGN KEY ("workspace_id", "user_id")
  REFERENCES "workspace_memberships" ("workspace_id", "user_id")
  ON DELETE CASCADE NOT VALID;
ALTER TABLE "employee_reporting_relationships" VALIDATE CONSTRAINT "fk_err_member_same_ws";

ALTER TABLE "employee_reporting_relationships"
  ADD CONSTRAINT "fk_err_manager_same_ws"
  FOREIGN KEY ("workspace_id", "manager_user_id")
  REFERENCES "workspace_memberships" ("workspace_id", "user_id")
  ON DELETE CASCADE NOT VALID;
ALTER TABLE "employee_reporting_relationships" VALIDATE CONSTRAINT "fk_err_manager_same_ws";

ALTER TABLE "employees"
  ADD CONSTRAINT "fk_emp_primary_mgr_same_ws"
  FOREIGN KEY ("workspace_id", "primary_manager_employee_id")
  REFERENCES "employees" ("workspace_id", "id")
  ON DELETE SET NULL ("primary_manager_employee_id") NOT VALID;
ALTER TABLE "employees" VALIDATE CONSTRAINT "fk_emp_primary_mgr_same_ws";

ALTER TABLE "employees"
  ADD CONSTRAINT "fk_emp_secondary_mgr_same_ws"
  FOREIGN KEY ("workspace_id", "secondary_manager_employee_id")
  REFERENCES "employees" ("workspace_id", "id")
  ON DELETE SET NULL ("secondary_manager_employee_id") NOT VALID;
ALTER TABLE "employees" VALIDATE CONSTRAINT "fk_emp_secondary_mgr_same_ws";

ALTER TABLE "departments"
  ADD CONSTRAINT "fk_dept_parent_same_ws"
  FOREIGN KEY ("workspace_id", "parent_department_id")
  REFERENCES "departments" ("workspace_id", "id")
  ON DELETE SET NULL ("parent_department_id") NOT VALID;
ALTER TABLE "departments" VALIDATE CONSTRAINT "fk_dept_parent_same_ws";

-- 5. Indexed cycle-safe traversal helpers
CREATE INDEX IF NOT EXISTS "idx_ws_memberships_ws_mgr"
  ON "workspace_memberships" ("workspace_id", "reporting_manager_id")
  WHERE "reporting_manager_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_employees_ws_mgr"
  ON "employees" ("workspace_id", "reporting_manager_id")
  WHERE "deleted_at" IS NULL AND "reporting_manager_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_employees_ws_primary_mgr_emp"
  ON "employees" ("workspace_id", "primary_manager_employee_id")
  WHERE "deleted_at" IS NULL AND "primary_manager_employee_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_departments_ws_parent"
  ON "departments" ("workspace_id", "parent_department_id")
  WHERE "deleted_at" IS NULL AND "parent_department_id" IS NOT NULL;
