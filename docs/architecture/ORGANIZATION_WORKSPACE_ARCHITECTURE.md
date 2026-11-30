# Organization & Workspace Architecture

## 1. Executive Summary

This document defines the structural hierarchy, lifecycle policies, and operational boundaries of Organizations, Workspaces, Teams, and Memberships within the Advanced Task Management Platform (ATMP). 

ATMP supports personal productivity, small teams, and large enterprise organizations within a single unified multi-tenant architecture. The foundational resource boundary for task management is the **Workspace**.

---

## 2. Structural Hierarchy

```mermaid
graph TD
    User["User Account (Mobile Phone Identity)"] -->|Default Provisioning| PW["Personal Workspace (Private, Uncoupled)"]
    User -->|Owns or Joins| Org["Organization (Enterprise Boundary)"]
    User -->|Owns or Joins| SW["Standalone Team Workspace (No Org)"]
    
    Org -->|Contains 1..N| OW["Organization Workspaces (e.g. Engineering, Marketing)"]
    Org -->|Contains 1..N| Teams["Functional Teams (e.g. Frontend Core, QA)"]
    
    Teams -.->|Assigned To| OW
    
    subgraph Multi-Tenant Resource Boundaries
        PW
        SW
        OW
    end
```

### Hierarchy Rules
1. **Users** authenticate globally via mobile number and WhatsApp OTP. A user is not tied to a single organization.
2. **Organizations** are enterprise containers governing billing, enterprise security policies, domain restrictions, teams, and high-level role delegations.
3. **Workspaces** are the authoritative data boundaries for projects, task lists, tasks, views, custom fields, and documents.
4. **Teams** exist within an Organization to group members functionally across departments or working squads.

---

## 3. Workspace Types & Semantics

| Workspace Type | Organization Scoped | Visibility Default | Creation Policy | Archiving / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- |
| **`PERSONAL`** | No (Strictly Uncoupled) | `PRIVATE` | Idempotently provisioned upon user onboarding | **NEVER** archivable, deletable, or transferable |
| **`TEAM` (Standalone)** | No | `INTERNAL` / `PRIVATE` | Created by any authenticated user | Archivable & transferable; deletable by supreme owner |
| **`ORGANIZATION`** | Yes (Linked to Org) | `INTERNAL` | Created by Org Owner/Admin or permitted Member | Archivable & transferable; deletable by Org/Workspace Owner |

### The Personal Workspace Standard
- Every user receives a unique, private personal workspace (`My Workspace`, slug `personal-<userId>`).
- It is provisioned automatically during user onboarding completion or dynamically on first access.
- It contains personal tasks, private notes, and personal productivity views.
- It cannot be deleted, archived, or transferred, ensuring a user always has a private workspace regardless of organizational membership changes.

---

## 4. Organization Lifecycle

1. **Creation**:
   - Any authenticated user can create an organization (`POST /api/v1/organizations`).
   - The creator is atomically registered as the Supreme `OWNER` with an active `OrganizationMembership`.
   - A default organization workspace (`General Workspace`, slug `<org-slug>-general`) is provisioned in the same atomic transaction.
2. **Settings Management**:
   - Organization Owners and Admins can update settings, logos, allowed email domains, default language, and timezone (`PATCH /api/v1/organizations/:id`).
3. **Archiving & Restoration**:
   - An organization can be archived (`POST /api/v1/organizations/:id/archive`). All write operations within its workspaces and teams are frozen.
   - An archived organization can be restored (`POST /api/v1/organizations/:id/restore`) by its Supreme Owner.
4. **Supreme Ownership Transfer**:
   - An organization has exactly one Supreme Owner (`ownerId`).
   - Ownership can be transferred exclusively by the current Supreme Owner to an active member (`POST /api/v1/organizations/:id/transfer-ownership`).
   - The former owner is demoted to the `ADMIN` role.

---

## 5. Workspace Lifecycle

1. **Creation**:
   - Standalone: Created directly by caller (`POST /api/v1/workspaces`). Caller becomes Supreme Owner.
   - Org-scoped: Created within an organization (`POST /api/v1/workspaces` with `organizationId` or `POST /api/v1/organizations/:id/workspaces`). Requires `workspace.create` permission in the organization.
2. **Leaving Workspaces (Last Owner Protection)**:
   - A member can voluntarily leave a workspace (`POST /api/v1/workspaces/:id/leave`).
   - **Protection Rule**: A Supreme Owner CANNOT leave their workspace. They must explicitly transfer ownership first to prevent orphaned resources.
3. **Archiving & Deletion**:
   - Workspaces can be archived and restored by authorized actors.
   - Archiving freezes task creation and modifications.

---

## 6. Functional Teams

- Teams exist at the organization scope (`Team`, `TeamMember`).
- Teams enable group-based task assignment, workspace access granting, and notifications.
- Team members must be active members of the parent organization.
- Teams support `LEADER` and `MEMBER` roles within the team.
