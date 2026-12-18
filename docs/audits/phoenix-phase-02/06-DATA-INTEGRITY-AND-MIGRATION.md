# 06 — Data integrity and migration

## Migration

`20270125000000_phx011_workspace_map_allowance`: one new table (`location_workspace_provider_usage`) and three empty columns on `location_platform_config`. No stored value is changed. The rollback file drops only these. It was applied to a throwaway database, on top of all earlier migrations.

The backend needs this migration before it starts. `deploy-backend.sh` backs up and then runs `prisma migrate deploy`, which is the right order.

## Records that may already be inconsistent

The old move and copy code could leave tasks whose list, project or workspace do not agree. Nothing was repaired, and production was not queried. The new read rules already treat such rows safely: privacy wins.

Read-only checks for the owner to run or approve:

```sql
-- Task and list in different workspaces (PHX-001)
SELECT t.id, t.workspace_id, l.workspace_id AS list_workspace
FROM tasks t JOIN task_lists l ON l.id = t.task_list_id WHERE l.workspace_id <> t.workspace_id;

-- Task and list in different projects
SELECT count(*) FROM tasks t JOIN task_lists l ON l.id = t.task_list_id
WHERE l.project_id IS NOT NULL AND l.project_id IS DISTINCT FROM t.project_id;

-- Subtask and parent in different projects, or different workspaces
SELECT count(*) FILTER (WHERE c.project_id IS DISTINCT FROM p.project_id) AS other_project,
       count(*) FILTER (WHERE c.workspace_id <> p.workspace_id) AS other_workspace
FROM tasks c JOIN tasks p ON p.id = c.parent_task_id;

-- Labels of another workspace (PHX-006)
SELECT count(*) FROM task_labels tl JOIN tasks t ON t.id = tl.task_id JOIN labels l ON l.id = tl.label_id
WHERE l.workspace_id <> t.workspace_id;

-- Watchers without an active membership
SELECT count(*) FROM task_watchers w LEFT JOIN workspace_memberships m
  ON m.workspace_id = w.workspace_id AND m.user_id = w.user_id AND m.status = 'ACTIVE' WHERE m.id IS NULL;

-- Employee documents that the general upload route may have created: uploader was not HR
SELECT a.id, a.workspace_id, a.entity_id, a.owner_user_id, a.created_at FROM stored_file_assets a
WHERE a.entity_type = 'EMPLOYEE_DOCUMENT' AND a.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM audit_logs l WHERE l.action = 'employee.document.uploaded' AND l.resource_id = a.entity_id AND l.user_id = a.owner_user_id);

-- Link tokens on reports that are not shared (harmless now, never taken up again)
SELECT count(*) FROM report_definitions WHERE share_token IS NOT NULL AND visibility <> 'SHARED';
```

**If rows are found:** take the workspace and project from the list only after a person has looked at them, one workspace at a time, with a backup. A mismatch can be a legitimate subtask of another project, so there is no automatic repair.

## Database constraints

A composite foreign key (list and workspace together) would add a second line of defence for PHX-001. It cannot be added before the first query returns nothing on production, so it is proposed, not made.
