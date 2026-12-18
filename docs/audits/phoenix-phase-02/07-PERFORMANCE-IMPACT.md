# 07 — Performance

One administrator, 12,000 tasks in two workspaces (half of them subtasks), 150 projects (a third private) and 30 departments each, 18,000 time entries. Local PostgreSQL, median of five requests. Query count is Prisma model calls; raw SQL is not counted. These numbers compare the two versions and say nothing about production speed.

| Request | Queries before | after | ms before | after |
|---|---|---|---|---|
| Department list (30) | 69 | 19 | 25 | 30 |
| Department page | 5 | 17 | 5 | 21 |
| Department tasks | 14 | 15 | 43 | 44 |
| Department members | 9 | 17 | 12 | 22 |
| Workload | 17 | 20 | 192 | 199 |
| Task list | 16 | 17 | 432 | 442 |
| Task detail (subtask) | 47 | 48 | 62 | 85 |
| Search | 29 | 36 | 34 | 44 |
| Time entries | 15 | 16 | 27 | 35 |
| Workspace overview | 22 | 35 | 19 | 34 |
| Administrator dashboard, not cached | 27 | 47 | 486 | 547 |

The extra queries read the person's access, so they do not grow with the number of tasks or departments. The department list no longer makes two queries per department.

The query for tasks below a closed project took 5 ms. It uses the existing `parent_task_id` index. No index was added.

**Limits that were there before and remain:** the task list and workload load all candidate rows into memory. The activity feed reads the latest 400 entries of each kind before filtering, so an export holds at most that many, and a person with little access may see fewer entries than exist.
