# Formal Definition of Done (DoD)

## 1. Feature Completion Criteria

A feature is NOT marked complete simply because UI mockups exist or basic code has been committed. Every work item must satisfy the following **Definition of Done** prior to being marked `VERIFIED`:

```
[ ] 1. Architecture Alignment: Implementation strictly complies with ARCHITECTURE.md.
[ ] 2. Static Typing & Linting: Zero TypeScript errors, zero lint warnings.
[ ] 3. Schema & API Contract: OpenAPI specification in contracts/ updated and matching implementation.
[ ] 4. Security & Tenant Validation:
    [ ] Enforces workspace_id isolation on all queries.
    [ ] Enforces RBAC/ABAC authorization guards.
    [ ] Implements DTO schema validation and input sanitization.
[ ] 5. Test Verification:
    [ ] Unit tests written and passing (> 85% line coverage).
    [ ] Integration test verifies route success and error responses.
    [ ] Error responses conform to RFC 7807 Problem Details.
[ ] 6. Real-Time & Event Dispatch: Relevant domain events emitted with standard envelope.
[ ] 7. Documentation & Memory Synchronization:
    [ ] CHANGELOG.md updated with Conventional Commit notes.
    [ ] .ai/PROGRESS.md and .ai/CURRENT_TASK.md updated.
```
