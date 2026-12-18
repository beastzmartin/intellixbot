# 08 — Remaining risks

## Owner decisions

| Question | Until decided |
|---|---|
| Who may download the activity feed | Holders of `audit.export`: owners and administrators by default. Other roles with only `activity.view` lose the button. |
| `project.export` exists but is not enforced: anybody who may see project reports can export the project | Unchanged. Enforcing it would stop Manager-role project owners from exporting their own project. |
| How an approved time entry is corrected | Stays locked; no correction flow exists |
| "Logged time" in workload remaining-hours mode counts everybody's entries on a visible task | Unchanged |

## Known and not changed here

- **Access preview** (`team-access.service.ts`) shows private project names to people who manage access. That looks intended.
- **HR performance totals** count all tasks of an employee as one number, for people with the HR performance permission.
- **Workspace storage use** includes files of private projects. It is the figure the plan is billed on.
- **Presigned file links** work until they expire, at most 15 minutes.
- **Offline development store:** it has no nested-privacy query, and its search is not filtered by project. Production refuses this mode.
- **Not a security fault:** the task's `predecessors` and `successors` relations are named the wrong way round in the Prisma schema, so the task detail shows a dependency without the other task, and the "blocked" filter looks at the task itself. `GET /tasks/:id/dependencies` is correct.

## Dependencies on other findings

- **PHX-016 (authorization cache):** a role or membership change takes effect through its versioning, verified in section 05. Project membership is read from the database each time, and the dashboard cache key now includes it.
- **PHX-020 (approval hold on new work):** done in section 06; its test file passes with these changes.

## Not verified

- Real phones and a real browser. Web and mobile were checked by types and unit tests.
- Real Google answers.
- Production data. The read-only queries in document 06 have not been run there.

## Before anything is published

The GitHub repository is public. These documents describe faults that are live until the backend is deployed. Deploy first, or make the repository private, before pushing them.
