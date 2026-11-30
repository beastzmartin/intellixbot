# People & Workspace Membership Management

## 1. Overview
The People module (`/people`) manages all employees, managers, and administrators who have access to a workspace.

## 2. Roles & Permissions
- **OWNER**: Full administrative control, billing, ownership transfer, destructive actions.
- **ADMIN**: User invitations, role modification, workspace settings, department administration.
- **MANAGER**: Team and department management, task assignments, project creation.
- **MEMBER**: Standard task execution, commenting, time tracking, personal task feeds.
- **VIEWER**: Read-only observation across authorized projects.

## 3. Invitation Flow
1. Administrator opens **Add Person** and chooses Send invitation.
2. Specifies phone number or email, assigns initial role (`MEMBER` or `ADMIN`), and selects initial department.
3. System creates a pending invitation record with a secure 32-byte token.
4. Invitee accepts in-app or via link to join the workspace.

## 4. Adding People
One **Add Person** dialog serves every module: create a new account, send an invitation, add an existing user, or add several people (typed rows or CSV).

| Outcome | When |
| :--- | :--- |
| `CREATED` | New contact: pending account, activation link |
| `DRAFT_SAVED` | Activation method "Save as draft" |
| `EXISTING_USER_INVITED` | The contact belongs to an account; it is invited and left unchanged |
| `CLIENT_INVITED` | External client; client portal only, never an employee |
| `ALREADY_PROCESSED` | Same idempotency key submitted again |

## 5. Activation
1. The person opens `/activate` (the token is removed from the address bar) and accepts the terms.
2. They verify the invited WhatsApp number or email with a one-time code, plus MFA if their account uses it.
3. Optionally they choose a password. Passwords are never generated, sent, or visible to anyone else.
4. Departments, projects, permissions, modules, and expiry are applied, and they land on their role's dashboard.

## 6. States
Draft, Pending invitation, Pending verification, Activation expired, Active, Suspended, Expired, Archived, Removed. Removal keeps the global account, other workspaces, and history.

## 7. Enforcement
- Nobody may grant above their own permissions; the owner is protected; only the owner manages administrators; nobody changes their own access.
- Guests and collaborators are limited to selected projects and tasks on every route.
- Login-method limits apply to this workspace only and can only narrow the workspace policy.
- Message status shown is the provider's answer; nothing is reported as delivered without confirmation.
