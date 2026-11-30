# Engineering Contribution Guidelines & Quality Standards

## 1. Engineering Philosophy

We build high-performance, enterprise-grade software. All contributions—whether authored by human engineers or autonomous AI coding agents—must adhere to strict quality, architectural, and security standards.

---

## 2. Git Workflow & Branching Conventions

We follow a structured trunk-based or GitHub-flow development model:

### Branch Naming Conventions
- `feature/[module]-[description]` (e.g., `feature/auth-otp-validation`)
- `fix/[module]-[description]` (e.g., `fix/task-reorder-bug`)
- `docs/[description]` (e.g., `docs/api-standards-update`)
- `refactor/[module]-[description]` (e.g., `refactor/redis-pubsub-adapter`)

### Commit Message Format (Conventional Commits)
All commit messages must follow the [Conventional Commits v1.0.0](https://www.conventionalcommits.org/) specification:
```
<type>(<scope>): <short description>

[optional body]

[optional footer(s)]
```
- `type`: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `chore`
- `scope`: `backend`, `web`, `mobile`, `contracts`, `infra`, `docs`
- *Example*: `feat(backend): implement phone number e164 normalization validator`

---

## 3. Pull Request Standards & Quality Gates

Every pull request must fulfill the following criteria prior to merge:
1. **Passing CI Pipeline**: 100% pass rate on linting, static type checking, unit tests, and integration tests.
2. **Zero Regressions**: No broken existing contracts or invalidated assumptions.
3. **Traceability**: Linked to an approved Requirement ID (`REQ-XXX`) from [REQUIREMENTS.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/REQUIREMENTS.md).
4. **Documentation Sync**: Any contract, schema, or workflow change must update the corresponding Markdown documentation in `docs/` and memory files in `.ai/`.
5. **No Secret Ingestion**: Automated Git pre-commit hooks and CI scanners will reject any PR containing suspected API keys, tokens, or plaintext credentials.

---

## 4. Code Style & Tooling Invariants

- **Formatting**: Prettier with 2 spaces, trailing commas, single quotes (except JSON/Markdown). Enforced by EditorConfig and Git hooks.
- **Linting**: ESLint with strict TypeScript rules. `any` types are prohibited unless wrapped in documented type guards.
- **Architectural Isolation**: Code in `web-frontend/` must never import internal code from `backend/` or vice-versa. Shared models must reside strictly in `contracts/`.
