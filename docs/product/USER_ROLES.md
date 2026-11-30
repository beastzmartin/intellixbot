# User Roles, Personas & Authorization Model

## 1. User Personas

```
+--------------------------------------------------------------------------+
|                            USER PERSONA MATRIX                           |
+--------------------------------------------------------------------------+
| 1. SOLO KNOWLEDGE WORKER (Alex, Freelance Consultant)                    |
|    - Needs: Immediate task capture, mobile sync, zero configuration.     |
|    - Key Views: "My Tasks", "Today", Calendar.                           |
+--------------------------------------------------------------------------+
| 2. SPRINT LEAD / PM (Sarah, Engineering Lead)                            |
|    - Needs: Kanban boards, sprint backlogs, dependencies, workload.      |
|    - Key Views: Kanban, Timeline/Gantt, Team Analytics.                  |
+--------------------------------------------------------------------------+
| 3. TEAM MEMBER (Marcus, Senior Software Engineer)                        |
|    - Needs: Focused daily priorities, clear comments, keyboard shortcuts.|
|    - Key Views: "My Tasks", Kanban, Command Palette (`Cmd+K`).           |
+--------------------------------------------------------------------------+
| 4. ENTERPRISE ADMINISTRATOR (Elena, VP of Operations)                    |
|    - Needs: Audit logs, user provisioning, security controls, quotas.   |
|    - Key Views: Admin Console, Security Logs, Workspace Settings.        |
+--------------------------------------------------------------------------+
```

---

## 2. Role-Based Access Control (RBAC) Hierarchy

The platform implements a two-tier RBAC system: **Organization Level** and **Workspace/Project Level**.

```mermaid
graph TD
    subgraph OrgRoles["Organization Tier Roles"]
        ORG_OWNER["Organization Owner\nFull billing, deletion, governance"]
        ORG_ADMIN["Organization Admin\nMember management, org settings"]
        ORG_MEMBER["Organization Member\nStandard identity, creates workspaces"]
    end

    subgraph WorkspaceRoles["Workspace Tier Roles"]
        WS_OWNER["Workspace Owner\nWorkspace deletion, member roles"]
        WS_ADMIN["Workspace Admin\nProject creation, list management"]
        WS_MEMBER["Workspace Member\nTask creation, editing, comments"]
        WS_GUEST["Workspace Guest / Viewer\nAssigned task view & comment only"]
    end

    ORG_OWNER --> WS_OWNER
    ORG_ADMIN --> WS_ADMIN
    ORG_MEMBER --> WS_MEMBER
```

---

## 3. Granular Permission Capabilities Matrix

| Capability | Org Owner | Org Admin | WS Owner | WS Admin | WS Member | WS Guest |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Manage Billing & Subscription** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Delete Organization** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **View Audit Logs** | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Create / Delete Workspaces** | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Manage Workspace Members** | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| **Create Projects & Lists** | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Create & Edit Tasks** | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Assign Users & Change Due Dates** | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Comment & Attach Files** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **View Assigned Tasks** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Configure Automations** | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
