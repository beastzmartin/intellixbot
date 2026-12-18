# 04 — PHX-005 to PHX-011 and PHX-039

| Finding | Severity | What was still open | Correction | Status |
|---|---|---|---|---|
| PHX-005 HR documents | P1 | The general upload route stored a file as anybody's employee document for any member. Scope was taken from "may view", not "may manage". Generating a document from a template and confirming one for somebody else had no scope check. A failed new version left a stray file. | Employee documents change only on the employee's routes. Both scopes must reach the employee. The stray file is withdrawn. | VERIFIED_FIXED |
| PHX-006 task relations | P1 | Label and watcher routes, subtask owner, move targets, template project and department, and the person taking over tasks from a removed project member were not checked. | Checked before any write. One bad id refuses the whole list. | VERIFIED_FIXED |
| PHX-007 search | P1 | Deep subtasks of private projects; the task rule differed from the task list's. | Search uses the task list's rule, before the text match and the limit. | VERIFIED_FIXED |
| PHX-008 activity export | P1 | Reading the feed was enough to download it. | `audit.export` is required. Contact columns stay empty, cells stay text. | VERIFIED_FIXED |
| PHX-009 time entries | P1 | The workspace list missed inherited privacy and filtered after taking 200 rows. An employee assigned to a task was refused their own entries on it. | Which task: task scope. Whose time: time scope. Both in the query. Approved entries stay locked (already fixed, verified again). | VERIFIED_FIXED |
| PHX-010 personal templates | P1 | Deletion was already fixed. Templates of private projects were listed to everybody, and anybody could turn a shared template into its author's personal one. | Project templates follow the project. Only the author can make one personal. | VERIFIED_FIXED |
| PHX-011 map allowance | P2 | One counter for all workspaces, checked before and counted after the call. | Own weekly counter per workspace, inside the platform's daily limit, reserved in one transaction before the call. Migration `20270125000000`. | VERIFIED_FIXED |
| PHX-039 report sharing | P2 | A file exported while the report was shared stayed downloadable for 24 hours after it was closed. An old link worked again when the report was shared later. Links without named recipients opened for nobody. The response could be cached. | Access is checked at download. Closing a report ends its link for good. `no-store`. | VERIFIED_FIXED |

"Verified" means executed over HTTP on PostgreSQL. Two exceptions: the failed new version was provoked at service level, and the Maps provider was a local stand-in, so no real Google call was made.

## HR document change

```mermaid
flowchart LR
  A[Request] --> B[Permission] --> C[Employee in this workspace]
  C --> D[Employee in manage scope and view scope] --> E[Document belongs to the employee]
  E --> F[Store file] --> G[Record it]
  G -- fails --> H[Withdraw the new file, keep the old one]
```

## Opening a shared report

```mermaid
flowchart LR
  A[Link] --> B{Shared right now?} -- no --> X[404]
  B -- yes --> C{Reader may use reports here, and is a recipient if any are named?} -- no --> X
  C -- yes --> D[Figures limited to what the reader may see]
```

A person without any report access in the workspace gets 403 before the link is looked at.

## Map allowance rules

- **Owner decision 2026-12-15:** weekly. Each workspace has a weekly allowance per service that resets on Monday at 00:00 UTC. The platform's daily limit still applies each day, so a workspace cannot take more than that in one day. Cached addresses and routes are free.
- A call counts once it is reserved, also when Google fails, because it may be billed.
- Without a configured number a workspace may use a quarter of a week of the platform limit (seven times the daily limit, divided by four). Platform staff can set another weekly number on the admin page.
- If the counters cannot be written, no call is made.
