# Engineering Coding Standards & Guidelines

## 1. Core Engineering Principles

1. **Strict TypeScript & Static Typing**: `noImplicitAny: true`, strict null checks enabled across all codebases. Use of `any` is strictly prohibited.
2. **Explicit Dependency Injection / Inversion of Control**: Business services must not instantiate database connections directly; dependencies are injected via interfaces.
3. **Structured Logging**: All logs must be output as structured JSON (via Pino) containing `timestamp`, `level`, `requestId`, `workspaceId`, `userId`, and `message`. No `console.log`.
4. **Input Validation Invariant**: All input payloads must pass validation pipes (Zod / Class-Validator) before entering service logic.

---

## 2. Naming Conventions

- **Files & Directories**: `kebab-case` (e.g., `task-assignee.service.ts`, `use-keyboard-shortcut.ts`).
- **Classes & Interfaces**: `PascalCase` (e.g., `TaskRepository`, `IOtpProvider`).
- **Functions & Methods**: `camelCase` (e.g., `findTasksByWorkspaceId()`, `calculateRemainingMinutes()`).
- **Constants & Enums**: `UPPER_SNAKE_CASE` (e.g., `DEFAULT_PAGE_SIZE`, `TaskStatus.IN_PROGRESS`).
- **Database Tables & Columns**: `snake_case` (e.g., `task_activity_logs`, `workspace_id`).
