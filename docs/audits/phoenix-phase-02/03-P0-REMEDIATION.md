# 03 — P0 findings: PHX-001 to PHX-004

Commit `39bca8a` (the same day) had already worked on these four and recorded them as done. Run against real data, three of the four still leaked. "Before" below is that code (`47d2774`), measured with the same test file as "after".

## PHX-001 — where a task may be copied or moved

- **Already fixed, verified:** copying. The destination list is read inside the workspace, the project comes from the list, and the list is locked while the copy is written.
- **Still open, fixed now:** moving. `POST /tasks/:id/move` had the same fault the audit described for copying:
  - detaching accepted a list of another workspace;
  - an archived list, or a list of a different project than the one named, was accepted;
  - task group and milestone ids were not checked.
- **Also fixed:** a move re-homed only the first level of subtasks. It now takes the whole tree, except parts that belong to a different project, which stay private there.
- **Form behaviour kept:** the web edit form sends the old list together with a new project. That used to split the task between two projects; it now moves properly.

```mermaid
flowchart TD
  A[Copy or move] --> B{List in this workspace, active?}
  B -- no --> X[Refused, nothing written]
  B -- yes --> C[Project taken from the list]
  C --> D{May create and edit tasks there?}
  D -- no --> X
  D -- yes --> E{Group and milestone of that project?}
  E -- no --> X
  E -- yes --> F[One transaction: task, tree, approval hold]
```

PHX-020 stays in force: a copy that needs approval is created held, in the same transaction.

## PHX-002 — subtasks inherit privacy

**Root cause:** the rule looked one level up, and several lists did not load the parent at all. The main task list was one of them.

| Place | Before |
|---|---|
| Opening a subtask two or more levels below a private task | allowed |
| Task list, search, presets, workspace time list, activity | listed such tasks |
| Watchers | anybody with task access could read the list and follow a private task |
| Approval section | readable for any task |
| Related tasks in the task detail | private titles shown |

**Now:** one rule for the whole chain (document 01). Approvers and requesters keep their view of an approval outside their projects.

## PHX-003 — departments

**Still open, fixed now:** department cards, the department page and the open-task count per member counted every task. Only the task tab and report had been corrected, so the two disagreed and the difference revealed the hidden work. All of them now count in the database over the reader's tasks.

## PHX-004 — workload and dashboards

The workload page itself was correct apart from deep subtasks. These were not, and are fixed:

- administrator, manager and department-head dashboards: tasks, project names, approvals, activity, recorded time;
- custom dashboards, including a list of task titles;
- action centre and workspace overview;
- the project workload tab, which added each member's work in hidden projects;
- the project names offered in dashboard filters.

```mermaid
flowchart LR
  T[(Tasks)] --> W[Reader's task filter in the query]
  W --> L[List] & C[Counts] & S[Sums] & G[Charts]
```

## Evidence

The invariance test captures 30 screens for an administrator and a department head who are outside the project. It then creates a hidden task, logs time on it, makes it overdue and completes it. Before: 20 of the 30 changed for the administrator after the first step (one of them, the employee report, can also differ by row order alone). After: none, in all four steps, while the owner's figures change.

| Finding | Status |
|---|---|
| PHX-001 | VERIFIED_FIXED |
| PHX-002 | VERIFIED_FIXED |
| PHX-003 | VERIFIED_FIXED |
| PHX-004 | VERIFIED_FIXED |
