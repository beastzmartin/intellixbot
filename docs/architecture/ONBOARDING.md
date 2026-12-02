# Onboarding

First-run flow for every account. The server decides who sees it, which steps apply and what comes next; clients only render the state.

## State

- `User.onboardingCompletedAt` is the single answer to "is onboarding over". Once set, every onboarding endpoint returns `COMPLETED` and changes nothing.
- `UserOnboarding` (`user_onboardings`, one row per user) holds the track, current step, completed and skipped steps, unsent input (`draft`, at most 8 KB), workspace and first action.
- `Workspace.creationKey` (unique, set only by the server) makes one-time creation idempotent: `onboarding:<userId>` and `personal:<userId>`.
- `UserWorkspaceState.checklistDismissedAt` remembers the dashboard checklist per person and workspace.

## Tracks

| Track | Who | Steps |
| --- | --- | --- |
| `OWNER` | Creates a workspace | Welcome, Workspace, Business, Team, First action |
| `MEMBER` | Invited, or added by an owner | Welcome, Profile, Team (only with `invitation.create`), First action (only with task or project creation) |
| `PERSONAL` | Chose to work alone | Welcome, Workspace, First action (in the personal workspace) |

External clients skip onboarding and go to the client portal. An account with a pending invitation starts as `MEMBER` without a workspace and may choose to set up its own instead. Steps are recomputed from live permissions on every request, and the saved workspace is checked for access again every time.

## API

All under `/api/v1/me/onboarding`, for the signed-in user only. Every change returns the new state.

| Call | Purpose |
| --- | --- |
| `GET /` | State |
| `PATCH /` | `{ draftStep, draft }` saves unsent input; `{ currentStep }` goes back |
| `POST /welcome` | `{ displayName?, timezone?, startOwn? }` |
| `POST /workspace` | `{ name }`: creates once, renames afterwards |
| `POST /join` | `{ invitationId }` or `{ link }`, optional `displayName`, `timezone` |
| `POST /business` | `{ businessName, industry?, teamSize?, timezone }` |
| `POST /profile` | `{ displayName, timezone }` |
| `POST /team` | Finishes the step |
| `POST /first-action` | `{ type: TASK or PROJECT, title, dueDate? }`: at most once |
| `POST /skip` | `{ step }`; skipping `WORKSPACE` selects `PERSONAL` |
| `GET /checklist?workspaceId=`, `POST /checklist/dismiss` | Dashboard checklist |

Logo, photo, departments and invitations use their existing endpoints (`/workspaces/:id/branding/logo/upload`, `/users/me/avatar/upload`, `/workspaces/:id/departments`, `/workspaces/:id/invitations/bulk`). Workspace, task, project and invitation work goes through the services that own it, so permissions, plan limits, tenancy and audit are the same as elsewhere.

`POST /users/me/onboarding` remains for older clients. It uses the same creation key and never creates a second workspace.

Error codes: `DISPLAY_NAME_REQUIRED`, `ONBOARDING_JOIN_REQUIRED`, `ONBOARDING_STEP_LOCKED`, `ONBOARDING_STEP_REQUIRED`, `ONBOARDING_STEP_NOT_AVAILABLE`, `ONBOARDING_WORKSPACE_REQUIRED`, `ONBOARDING_WORKSPACE_EXISTS`, `ONBOARDING_BUSY`, `WORKSPACE_NAME_EXISTS`, `INVITATION_LINK_INVALID`, `INVITATION_NOT_A_WORKSPACE`, `INVALID_TIMEZONE`, `DRAFT_TOO_LARGE`, plus those of the services used.

## Concurrency

Changes run one at a time per person (`lockedAt`, released in `finally`, taken over after 30 seconds). Workspace creation is also held by the unique key, and the first task by its idempotency key.

## Web

`components/onboarding/*`, route `/onboarding`. `ProtectedRoute` shows nothing behind an unfinished onboarding. Invitation acceptance and account activation continue into it. The checklist is `GettingStarted` on the dashboard. Uploaded images are private, so they are shown with `AssetImage`, which fetches them with the access token.
