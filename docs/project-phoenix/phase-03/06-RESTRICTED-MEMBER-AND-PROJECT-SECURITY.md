# Phase 03 · 06 — Restricted members and projects (PHX-014, PHX-019)

## Member types (`backend/src/modules/people/member-types.ts`)

| Type | Kind | Where they work | Can take a workspace role by assignment |
|---|---|---|---|
| `GUEST`, `PROJECT_COLLABORATOR` | scoped | inside the app, selected projects and tasks only | only scoped roles; internal roles need guest → member conversion |
| `EXTERNAL_CLIENT` (`CLIENT`, `CLIENT_EXTERNAL` legacy) | client | client portal, its own visibility rules | never |
| employees, managers, admins | internal | everything their role grants | yes, within the actor's ceiling |

One list (`RESTRICTED_MEMBER_TYPES`) drives role assignment, overrides (`SCOPED_ACCOUNT_LIMIT`), `RestrictedScopeService`
and task routes, so a type cannot be restricted in one check and treated as staff in another.

## Parent and child access (PHX-014)

S05 `PHX-014 external clients stay out of internal task routes` (all passing in this phase):

| Resource on a shared deliverable | External client | Internal staff |
|---|---|---|
| The shared task (portal) | open and find | yes |
| Explicitly shared attachment (portal and `/files`) | download | yes |
| Internal attachment on the same task | refused | yes |
| Internal comments, dependencies, time entries, checklist items, relations | every task-scoped route refused | yes |
| Become staff through a role change | refused | — |

## Restricted projects (PHX-019)

One read policy, `ProjectAccessService`, serves list, detail, batch, selectors, workload and department filters.
Project creation history (`created_by`) is attribution only, not a grant. Creating a project for another owner adds the
creator as a manager, so they keep access through a real membership that can be removed.

S05 `gives every kind of person one answer, including a former creator`: owner, admin, member, non-member, guest,
"edits all projects but does not manage members", and a former creator get the same answer from list, detail and batch;
removing the creator's last membership removes access everywhere; attribution stays.

**Existing data (read-only check, owner action before deploy):** projects whose only access path for their creator
was the old creator rule:

```sql
SELECT p.id, p.name, p.visibility, p.created_by FROM projects p
JOIN workspace_memberships m ON m.workspace_id = p.workspace_id AND m.user_id = p.created_by AND m.status = 'ACTIVE'
WHERE p.deleted_at IS NULL AND p.visibility IN ('PRIVATE', 'RESTRICTED') AND p.owner_id <> p.created_by
  AND NOT EXISTS (SELECT 1 FROM project_members x WHERE x.project_id = p.id AND x.user_id = p.created_by);
```

The behaviour change already shipped with section 05 (backend release recorded in `c3d0bc7`). No rows are changed
automatically; the owner decides per row whether to add the creator as a member.

## Remaining product decisions

None new. Guest versus collaborator differences are those encoded above; client actions are the portal's existing set
(view, feedback, shared files, permitted checklist actions, sign-off).
