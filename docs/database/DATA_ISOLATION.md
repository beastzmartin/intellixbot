# Multi-Tenant Data Isolation & Security Strategy

## 1. Multi-Tenancy Architecture

The platform adopts a **Pooled Multi-Tenant Architecture with Row-Level Discrimination and Workspace Scoping**:

```
+--------------------------------------------------------------------------+
|                  ORGANIZATION (Enterprise Boundary)                      |
|  - Manages subscription, global identity, aggregate compliance           |
+--------------------------------------------------------------------------+
                         |
                         v
+--------------------------------------------------------------------------+
|                  WORKSPACE (Data Isolation Boundary)                     |
|  - Strictly isolated data realm: Projects, Tasks, Comments, Files       |
|  - Users must hold active membership in workspace to access resources   |
+--------------------------------------------------------------------------+
```

---

## 2. Invariant Tenant Isolation Guardrails

1. **Mandatory Foreign Key Scoping**:
   - Every single relational table housing workspace-scoped data (`projects`, `tasks`, `comments`, `custom_fields`, `attachments`, `activity_logs`) MUST declare a non-nullable `workspace_id UUID REFERENCES workspaces(id)`.
2. **Context Injection via Token**:
   - The user's active `workspace_id` is cryptographically encoded within verified JWT claims or bound to the validated server session in Redis.
   - Client requests cannot override or specify an arbitrary `workspace_id` in headers or URL bodies without the server verifying membership permissions.
3. **Application Guard Enforcers**:
   - In the backend data access layer, a global repository middleware or Kysely/Prisma plugin automatically injects `AND workspace_id = :active_workspace_id` into every `SELECT`, `UPDATE`, and `DELETE` query.
4. **PostgreSQL Row-Level Security (RLS)**:
   - For defense-in-depth, PostgreSQL Row-Level Security policies can be activated on core tables:
   ```sql
   ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
   CREATE POLICY workspace_isolation_policy ON tasks
       USING (workspace_id = current_setting('app.current_workspace_id')::uuid);
   ```

---

## 3. Data Deletion, Retention & Recovery (GDPR Compliance)

- **Soft Deletion (`deleted_at`)**: Entities marked deleted retain a timestamp. They are excluded from all standard API views.
- **Trash Bin Recovery**: Users have a 30-day window to restore soft-deleted tasks or projects.
- **Hard Purge Worker**: A scheduled background BullMQ job sweeps soft-deleted records older than 30 days and performs hard cascade deletion.
- **Full Account Deletion**: When an organization or user requests hard deletion, a cascade purge wipes personal identifiable information (PII) while anonymizing audit trails.
