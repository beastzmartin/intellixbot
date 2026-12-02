# Custom fields and default due time

Both live in Tasks > Tasks Settings (`/settings/tasks`, tabs Fields and Default due time). They extend the modules that
already existed (`custom-fields`, `task-settings`, `tasks`); there is no second settings system or task API.

## Custom fields

| Concern | Where |
| --- | --- |
| Types, validation, storage form, display, sort, filter | `custom-fields/custom-field-types.ts` (pure, one definition) |
| Who may see or edit a field; masking of history | `custom-fields/custom-field-visibility.ts` |
| Definitions, scope, values, lifecycle | `custom-fields/services/custom-fields.service.ts` |
| Web helpers (the server repeats every check) | `web-frontend/src/lib/tasks/custom-fields.ts` |
| Web inputs and display | `web-frontend/src/components/tasks/fields/` |

**Data.** `custom_fields`, `custom_field_options`, `custom_field_scopes` (one department or project per row),
`task_custom_field_values` (canonical `value` text plus typed mirrors `number_value`, `date_value`, `boolean_value`,
`option_keys`, `member_id`). Options are stored by key, members by ID, date and time as UTC. A new type is an entry in
`custom-field-types.ts` and an input; no table changes.

**Scope** is decided only by `appliesTo`. A task belongs to its main and additional departments; a subtask with none
follows its parent. Child departments are not implied. A restricted field with no rows left applies nowhere.

**Answers are kept** when a task moves out of scope or a field is archived; they show under Earlier answers and cannot be
changed until the field applies again.

**Required fields**
- Creating: every applicable required field the person may edit needs an answer. Defaults count. Zero and "No" are answers;
  a checkbox set to "must be ticked" needs a tick.
- Editing: a required answer cannot be cleared. A field that starts to apply because the same request changes the
  department, project or type must be answered when the request carries custom fields (the full form does).
- `required_since` is set when a field becomes required. Older tasks are never forced, at edit or completion.
- Recurrences, duplicates, client requests and moves cannot show a form; they are asked when completed. Subtasks are exempt.

**Lifecycle.** Archive, never delete, once answers exist. A used option is archived, an unused one removed. A type change
with answers is allowed only where every stored value stays valid; `forceTypeChange` is ignored.

**Writing.** Everything is checked before the task transaction and written inside it, with the definitions locked
(`FOR SHARE`) so they cannot change type in between. Problems come back as `error.fieldIssues[]`.

**Extension point.** `CustomFieldsService.typedValues(workspaceId, taskId)` gives automations and other engines typed answers.
Approval rules already use stored answers, defaults included.

### Permissions
`custom_field.view/create/update/archive/restore/manage` and the older `task_settings.fields.manage`. Owners and
administrators have all. Managers no longer have `custom_field.manage` by default; given one of these as an individual
permission with a scope below ALL (for example DEPARTMENT), they manage only fields of departments they lead.
Guests and project collaborators see only fields shared with clients. `viewRoleKeys`/`editRoleKeys` limit a field further;
values of such fields are left out of history, filters, sorting and reports.

## Default due time

`TaskDeadlineService` (`task-settings/services/task-deadline.service.ts`) is the only place that turns a date into a deadline:

1. the picked time; 2. the template's time; 3. the creator's own time in this workspace; 4. the project, department or
workspace time; 5. 19:00.

- A template's `dueTime` is put into the form as a picked time. A time set in a TEMPLATE settings scope also beats a personal time.
- Tasks of the system or of clients have no creator preference and follow the workspace.
- Wall-clock `HH:mm`, resolved in the task's zone or else the workspace's, stored in UTC. A time skipped by daylight saving
  moves forward; one that occurs twice means the first. Local values without an offset are never read in the server's zone.
- All-day tasks end at 23:59 local time. Starts and reminders never get a default.
- Moving only the date of an existing task keeps its time. `applyDefaultDueTime: true` asks for the default.
- A change of a setting touches no task. `default_due_time_applied` remembers how the time was chosen.
- Recurrence: a picked time is kept for ever, also for completion-based series. A date-only series uses the default in force
  when each task is made; tasks already made do not change.

Workspace time: `workspace_task_policies` (cached 10 s per process, cleared on change). Personal time:
`user_workspace_states.default_due_time_override`, one row per person and workspace; null means Same as workspace.
Changing the workspace time needs `task_settings.filters.manage` (the equivalent of `task_settings.manage_workspace`) or
`settings.update`; changes are in the task settings audit log.

## API
- `GET|POST /workspaces/:ws/custom-fields`, `GET .../context`, `GET .../applicable`, `PUT .../order`
- `PATCH|DELETE /custom-fields/:id`, `POST /custom-fields/:id/{duplicate,archive,restore}`
- `GET|PUT /tasks/:id/custom-fields`, `GET /tasks/:id/custom-field-form`, `POST|DELETE /tasks/:id/custom-fields/:fieldId/value`
- `GET /workspaces/:ws/task-settings/due-time`, `PUT .../workspace`, `PUT .../personal`, `GET .../resolve`
- Task create and update take `customFieldValues`; `POST /tasks/query` takes typed `customFieldFilters` and `sortBy: cf_<id>`.

## Tests
`backend/test/e2e/custom-fields-due-time.e2e-spec.ts` (run E2E with `--runInBand`: suites share one database),
`web-frontend/tests/unit/custom-fields.test.ts`.
