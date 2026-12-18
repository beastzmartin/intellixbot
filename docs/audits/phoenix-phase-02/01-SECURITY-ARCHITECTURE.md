# 01 — Security architecture

Project Phoenix, master prompt 02. Base commit `47d2774` (`fix/bugs-and-misc-improvements`), 2026-12-14.

## How a request is decided

```mermaid
flowchart LR
  A[Signed-in user] --> B[Active workspace membership]
  B --> C[Permission for the operation]
  C --> D[Scope: OWN, ASSIGNED, TEAM, DEPARTMENT, SELECTED_PROJECTS, ALL]
  D --> E[Project of the task and of every task above it]
  E --> F[Rule of the resource: author, approval state, employee scope]
  F --> G[Result or neutral refusal]
```

Each step is separate. `TASK_READ: ALL` covers every task the person could open; it does not open a private project.

## Where each decision lives

| Decision | Owner | Used by |
|---|---|---|
| Permission and scope | `AuthorizationService` | everything |
| Which projects are open | `ProjectAccessService.getAccessibleProjectIds`, `evaluateProjectAccess` | everything |
| One task | `assertTaskReadable` (`task-read-policy.helper.ts`) | detail, comments, files, time, watchers, links, labels, custom fields, approvals section |
| Many tasks | `readableTaskWhere` (query) and `isTaskEligibleForReadScope` (per row) | lists, departments, workload, search, presets, overview, time lists |
| Totals with their own people rule | `resolveProjectBoundary` | dashboards, action centre, project workload |
| Relations written to a task | `assertTaskReferencesInWorkspace` | create, update, move, labels, watchers, subtasks |
| Reports | `ReportScopeService.taskPredicate` / `boundary` | Report Center, live analytics |
| Map and address allowance | `LocationQuotaService` | Places, Routes, reverse geocoding |

No new authorization framework and no new dependency were added.

## Inherited privacy

Tasks nest five levels. A row shows its own project and at most its parent's, so a task can look open while it sits below a private one.

- **One task:** the whole chain above is read. A chain that is broken, circular or leaves the workspace is refused.
- **Many tasks:** `resolveInheritedHiddenTaskIds` finds such rows with one recursive query per request. The set is normally empty. `inheritedHiddenTaskSet` is a required argument of the row predicate, so TypeScript reports any list that forgets it.

## Caches

| Cache | Key | After access changes |
|---|---|---|
| Dashboard (20 s, memory and Redis) | workspace, user, permission revision, perspective, filters, **and a hash of the open projects and hidden tasks (new)** | the old copy is no longer addressed |
| Report exports (24 h, memory) | random token, bound to its user | report access is checked again at download (new) |
| Shared report response | none | `Cache-Control: private, no-store` (new) |
| Permission matrix | `AuthorizationService` versioning (PHX-016, section 05) | unchanged here |

## Trust assumptions

- Client-supplied workspace, project and list ids are only look-up keys. Ownership comes from the stored row.
- Workers run services with a named user and have that user's access. No unrestricted service identity was added.
- An already issued presigned file link works until it expires (30 to 900 seconds). Files already downloaded cannot be recalled.
