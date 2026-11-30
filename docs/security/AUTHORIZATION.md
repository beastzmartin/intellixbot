# Granular Authorization & Access Control Architecture

## 1. Dual-Tier Authorization Model (RBAC + ABAC)

The platform evaluates authorization using a dual-tier approach:
1. **Tier 1: Role-Based Access Control (RBAC)**: Coarse-grained roles determining base capabilities within an Organization or Workspace.
2. **Tier 2: Attribute-Based Access Control (ABAC)**: Fine-grained contextual evaluation (e.g., *Is the user an assignee of this private task? Is this task in a confidential project?*).

```mermaid
flowchart TD
    REQ["Incoming API Request\n(e.g., PATCH /tasks/9021)"] --> AUTH["Auth Guard\n(Validates JWT & Identity)"]
    AUTH --> TENANT["Tenant Guard\n(Matches workspace_id of task to user's active session)"]
    TENANT --> RBAC["RBAC Evaluator\n(Does user role permit task editing?)"]
    RBAC --> ABAC["ABAC Evaluator\n(Is task restricted? Is user assignee / creator?)"]
    ABAC --> PERMIT["Allow Execution"]
    
    TENANT -- "Cross-tenant leak detected" --> REJECT_403["HTTP 403 Forbidden"]
    RBAC -- "Insufficient Role" --> REJECT_403
    ABAC -- "Attribute Mismatch" --> REJECT_403
```

---

## 2. Resource-Level Ownership Rules

- **Projects**: Can be designated `PUBLIC` (visible to all workspace members) or `PRIVATE` (visible strictly to invited team members).
- **Tasks**: Inherit project permissions. Direct assignees and task creators retain edit access to their specific tasks regardless of global project viewer status.
- **Comments**: Authors can edit or delete their own comments within 15 minutes of posting. Workspace Admins can delete abusive comments at any time.
- **Audit Logging**: Any authorization denial triggers a security audit event logged with user ID, IP address, target resource ID, and timestamp.
