# Known Issues, Risks & Technical Constraints

## 1. External Blockers
- **ISSUE-001**: **Missing OTP Service Provider Documentation**
  - **Severity**: Critical (Blocks Phase 2)
  - **Status**: `BLOCKED`
  - **Impact**: Backend auth module cannot integrate SMS dispatch SDK or implement provider-specific callback webhooks until documentation is supplied.
- **ISSUE-002**: **Missing Mobile Application Master Prompt**
  - **Severity**: High (Blocks Phase 8)
  - **Status**: `BLOCKED`
  - **Impact**: Mobile frontend implementation is halted pending prompt delivery.

---

## 2. Architectural Risks & Mitigations
- **RISK-001**: **Deep Subtask Hierarchy Query Performance**
  - **Description**: Highly nested subtasks (depth > 5) can cause high query latency if retrieved naively.
  - **Mitigation**: Implemented Recursive CTEs with depth bounds (`depth < 10`) and composite parent indexing.
- **RISK-002**: **Concurrent Editing Conflicts in Real-Time**
  - **Description**: Two users editing the same task simultaneously could overwrite changes.
  - **Mitigation**: Implemented entity versioning with optimistic locking and RFC 7807 409 Conflict rollback payloads.
- **RISK-003**: **Cross-Tenant Data Leakage**
  - **Description**: Broken Object Level Authorization (BOLA/IDOR) exposing tasks across workspaces.
  - **Mitigation**: Mandatory tenant isolation middleware filtering all queries by authenticated `workspace_id`.
