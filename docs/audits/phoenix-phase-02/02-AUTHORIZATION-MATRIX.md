# 02 — Authorization matrix

Every row was executed over HTTP on PostgreSQL by `backend/test/e2e/phoenix-tenant-isolation-postgres.e2e-spec.ts` (T) or `phoenix-scope-postgres.e2e-spec.ts` (S), unless marked otherwise.

"Admin" is a workspace administrator who is **not** in the private project. "Member" is the private project's owner.

| Actor | Operation | Resource | Expected | Result |
|---|---|---|---|---|
| Admin | open | task, comments, files, time, links, watchers, custom fields, approval section of a private task, at depth 1 to 4 | 403 | PASS (T) |
| Member | open | the same | 200 | PASS (T) |
| Admin | delete | comment, file, time entry of a private subtask | 403, row unchanged | PASS (T) |
| Admin | follow | private subtask | 403, no watcher row | PASS (T) |
| Admin | open | projectless task and its subtask | 200 | PASS (T) |
| Admin | open | subtask in a circular chain | 403 | PASS (T) |
| Admin | copy | into private, foreign or archived list | 4xx, no row of any kind | PASS (T, S) |
| Admin | copy | into an open list | task and subtask created | PASS (T) |
| Owner | move | to a foreign, archived or mismatching list, or a foreign group | 4xx, task unchanged | PASS (T) |
| Admin | department list, detail, tasks, report, members, analytics | 3 open + 2 hidden tasks | 3 everywhere | PASS (T) |
| Owner | the same | the same | 5 everywhere | PASS (T) |
| Admin | workload | 120 open + 300 hidden minutes | 120 | PASS (T) |
| Owner | workload | the same | 420 | PASS (T) |
| HR role: view ALL, manage TEAM | upload, delete | document of somebody outside the team | 403, no storage call | PASS (T) |
| Employee, admin | general file upload | typed as an employee document | 403 | PASS (T) |
| Admin | upload, delete | employee document in scope | 201, 200 | PASS (T) |
| Admin | delete | document through another employee, or another workspace | 404 / 403 | PASS (T) |
| Owner | labels, watchers, milestone, workflow, owner, subtask owner, template project | one foreign id in a valid list | 4xx, nothing changed | PASS (T) |
| Employee | search | restricted task, another person's list, internal file | absent | PASS (T) |
| Same person, added to the project, then removed | search | restricted task | present, then absent | PASS (T) |
| Role with `activity.view` only | export the activity feed, CSV and JSON | workspace activity | 403 | PASS (T) |
| Admin (`audit.export`) | export | workspace activity | 200, contact columns empty | PASS (T) |
| Assigned employee | time on a shared task | own 100 s, colleague 1000 s | 100 | PASS (T) |
| Owner | the same | the same | 1100 | PASS (T) |
| Author | edit, delete | reviewer-approved entry | 409 | PASS (S) |
| Owner | delete | another person's personal template | 403 | PASS (T) |
| Admin | list, delete | template of a private project | absent, 403 | PASS (T) |
| Reader | open shared report | shared, then private, then shared again | 200, 404, only the new link works | PASS (T) |
| Other workspace's owner | open shared report, search | this workspace | 403 / 404 | PASS (T) |
| Suspended or removed member, guest, external client | task routes | any | refused | PASS (existing suites, section 05) |

Not executed: every theoretical combination, and the mobile apps on a device.
