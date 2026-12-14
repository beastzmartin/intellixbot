# Phoenix section 05 — sign-in, roles and membership: results (2026-12-14)

Base commit `d7f9897`, branch `fix/bugs-and-misc-improvements`, changes uncommitted. No migration, no new dependency.

## Who can do what, before and after

Organization permissions come from the organization role. Workspace permissions come from the workspace role plus
personal overrides. An organization role reaches a workspace only for the keys in `ORG_INHERITED_WORKSPACE_CAPABILITIES`.

| Person | Before | After |
|---|---|---|
| Owner | Everything. Could be demoted by accepting an organization invitation | Everything. Cannot be changed by an invitation, a role reset or a conversion |
| Admin | Could be downgraded by opening a reusable link | An open link never changes an active member |
| Custom role | Could take the key `ADMIN` and open restricted projects. Could reset ADMIN to defaults it does not hold. Could add any permission to a pending invitation. Organization grants ignored scope | Grants at most what it holds, at most as widely. System keys are reserved |
| Manager | Kept removed rights for up to 15 s on another instance when Redis was down | Next request on any instance uses the committed rights |
| Employee who created a private project | Kept access after being removed from it | Access follows project membership |
| Edits all projects, does not manage members | Could open a restricted project by ID but not see it in lists | Neither, unless added |
| Guest / collaborator | Could get an internal custom role one at a time. Kept personal overrides after conversion. Could be converted before activating | Needs conversion, only while active. Overrides are cleared |
| External client | Treated as staff by role assignment and task routes. Shared files failed to open through the file route | Client portal and files shared with them only |

## What the same tests showed on the original code

| Check | Original code | Now |
|---|---|---|
| Ten parallel resends of one code | 10 messages sent | 1 sent, 9 told the code was replaced |
| One free seat, six transitions at once | 6 seats held with a limit of 2 | 2 held, 1 transition succeeds (150 rounds) |
| Grant removed on one instance, Redis down | Second instance still allows it | Second instance refuses it |

**Seats and isolation levels.** A lock alone was not enough. Invitation acceptance is SERIALIZABLE and fixes its view of
the data before it waits for the lock, so it counted old seats. Every seat decision now also writes the workspace row,
which makes PostgreSQL reject an old view, and the acceptance retries.

## Before deploying

1. **Creators without membership.** Creating a project for another owner now adds the creator as a manager. Older projects
   may have creators who relied on the old rule. Count them (read-only):
   ```sql
   SELECT p.id, p.name, p.visibility, p.created_by FROM projects p
   JOIN workspace_memberships m ON m.workspace_id = p.workspace_id AND m.user_id = p.created_by AND m.status = 'ACTIVE'
   WHERE p.deleted_at IS NULL AND p.visibility IN ('PRIVATE', 'RESTRICTED') AND p.owner_id <> p.created_by
     AND NOT EXISTS (SELECT 1 FROM project_members x WHERE x.project_id = p.id AND x.user_id = p.created_by);
   ```
   For each row, the owner decides whether to add the creator as a member.
2. **Request limit.** `THROTTLE_TTL` is in seconds and must be 1–3600; a value in milliseconds stops startup. The default
   limit (120 per minute per endpoint) now really applies: per session when signed in, per address otherwise. Anonymous web
   traffic comes from shared Cloudflare addresses, so watch 429 responses on `/auth/*` after release.
3. **NODE_ENV** must be set. Staging needs the same strong secrets as production.
4. **Copies linked across workspaces (PHX-001).** Count old inconsistent rows (read-only):
   ```sql
   SELECT count(*) FROM tasks t JOIN task_lists l ON l.id = t.task_list_id
   WHERE t.workspace_id <> l.workspace_id OR t.project_id IS DISTINCT FROM l.project_id;
   ```

## Running the tests

```bash
cd backend && npx jest --runInBand test/unit test/integration
npx jest --config ./test/jest-e2e.json --runInBand auth-membership-permissions
TEST_DATABASE_URL=<throwaway *_test url> npx jest --config ./test/jest-e2e.json --runInBand --forceExit phoenix-scope
```

`auth-membership-permissions` uses `task_management_phx05_test`. Create and migrate it first (see the file header).

## Working folder

PHX-028 (decimal attendance values) was being written in the same folder by another session on 2026-12-14. Section 05 was
therefore tested on a separate copy: the base commit plus only the section 04 and 05 files. The two sets of files do not
overlap. Commit them separately. `main` is two commits ahead of the base.

## Final regression

All 20 database suites of this section passed on 2026-12-14, after the seat fix and together with section 06 (the working folder compiles again): `auth-membership-permissions` 22 of 22, `multi-login-http` 46, `people-accounts` 31, `onboarding` 36, `cross-tenant` 12 and the others. An earlier attempt stopped because the local PostgreSQL was down after a restart of the Mac.

## Not verified

- A real Redis server (a double was used), two separate server processes, real WhatsApp or Google delivery, a device.
- Mobile Google sign-in: `@react-native-google-signin/google-signin` 13.3.1 cannot send a nonce, and no client ID is
  configured. It needs an SDK that supports `nonce` before it can be switched on.
