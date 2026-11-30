# Departments & Organizational Structure Specification

## 1. Purpose & Domain Definition
Departments group people into functional teams (e.g. Engineering, Product, Marketing, Quality Assurance) to assign work, track completion progress, and maintain organizational accountability.

## 2. Hierarchical Relationships
```
Organization
  └── Workspace
        ├── Department (e.g. Engineering) [Parent]
        │     ├── Department (e.g. Quality Assurance) [Child, max depth 5]
        │     ├── Department Members (Roles: HEAD, MANAGER, MEMBER)
        │     └── Tasks (departmentId)
        └── Standalone Projects & Tasks
```

## 3. Data Integrity & Soft Deletion
- **Uniqueness**: Department names are unique per workspace (`@@unique([workspaceId, name])`).
- **Hierarchy Safety**: Parent departments are validated to prevent self-parenting and circular references (`DEPARTMENT_CYCLE_DETECTED`). Nesting is limited to a max depth of 5.
- **Preservation on Deletion**: Deleting or archiving a department soft-deletes the record (`deletedAt`) and unlinks child departments (`parentDepartmentId = null`), while leaving all historical tasks and employee profiles intact.
