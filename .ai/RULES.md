# Permanent AI Agent Development Rules & Prohibitions

## 1. Operating Rules for AI Coding Assistants

1. **Pre-Execution Protocol**: Always read `AGENTS.md`, `PROJECT.md`, `.ai/MEMORY.md`, `.ai/CONTEXT.md`, `.ai/RULES.md`, `.ai/PROGRESS.md`, and `.ai/CURRENT_TASK.md` before taking any action.
2. **Phase Boundary Discipline**: Never advance to future development phases or write application code ahead of schedule.
3. **No Unapproved Technology Adoption**: Never introduce new npm packages, databases, or third-party dependencies without explicit user confirmation.
4. **Post-Execution Memory Sync**: Always update `.ai/PROGRESS.md`, `.ai/CURRENT_TASK.md`, `.ai/HANDOFF.md`, and `CHANGELOG.md` upon completing work.
5. **Mandatory Mobile UI Guide**: Any work on `mobile-frontend/` UI MUST read and strictly follow [`.ai/MOBILE_UI_GUIDE.md`](MOBILE_UI_GUIDE.md) (`INTELLIX.BOT — GRAPHITE 3.0`).

---

## 2. Absolute Prohibitions

- **DO NOT** invent OTP endpoints, fake verification routines, or mock SMS providers.
- **DO NOT** commit passwords, API keys, JWT secrets, or phone numbers.
- **DO NOT** scaffold mobile code or native projects until Phase 8 prompt is received.
- **DO NOT** bypass multi-tenant `workspace_id` isolation checks on any query.
- **DO NOT** create shallow placeholder files or mark unverified tasks as complete.
- **DO NOT** perform destructive git or filesystem commands (`rm -rf`, force push).
