# AI Coding Agent Operating Protocol & Master Directives

> **CRITICAL DIRECTIVE**: This document defines the mandatory operating guidelines, execution protocols, and behavioral constraints for all AI coding assistants, models, and autonomous agents working within this repository. Compliance is strictly enforced across all development phases.

---

## 1. Core Operating Principles

1. **Architecture First, Code Second**
   - Never implement features or make code modifications without first validating alignment with the overarching system architecture ([ARCHITECTURE.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/ARCHITECTURE.md)).
   - Respect repository modularity: Backend, Web Frontend, and Mobile Frontend are isolated applications.

2. **Server-Authoritative Paradigm**
   - The centralized backend is the single source of truth for all business logic, authorization, tenancy isolation, and state validation.
   - Frontend clients (Web, Android, iOS) are untrusted presentation layers. Never trust client-supplied IDs, permissions, or calculations.

3. **Persistent Memory Maintenance**
   - AI models do not possess persistent cross-session weights or platform-level conversation memory.
   - The files in [`.ai/`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/) constitute the permanent, portable memory of this project. You MUST read them prior to taking any action and update them upon completing any work.

4. **Zero Assumptions on Blocked Dependencies**
   - Primary user authentication relies on Mobile Number + OTP.
   - The OTP provider documentation has not yet been supplied. This dependency is strictly marked:
     - `STATUS: BLOCKED`
     - `DEPENDENCY: OTP Provider Documentation`
     - `IMPLEMENTATION: NOT STARTED`
   - Do NOT select an OTP vendor (e.g., Twilio, MSG91, Firebase Auth), mock production vendor responses, or invent SMS provider schemas until explicit documentation is provided by the project owner.

5. **No Premature Implementation or Scaffolding**
   - Adhere strictly to the active development phase specified in [`.ai/PROGRESS.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/PROGRESS.md) and [ROADMAP.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/ROADMAP.md).
   - In Phase 0, do NOT create UI mockups in code, do NOT scaffold frameworks, and do NOT write functional database adapters.

---

## 2. Mandatory Protocol: Step-by-Step Execution

### Step 1: Pre-Execution Context Ingestion
Before executing any prompt or command, you MUST read the following foundational documents:
1. [`AGENTS.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/AGENTS.md) (This file)
2. [`PROJECT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/PROJECT.md)
3. [`.ai/MEMORY.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/MEMORY.md)
4. [`.ai/CONTEXT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/CONTEXT.md)
5. [`.ai/RULES.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/RULES.md)
6. [`.ai/PROGRESS.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/PROGRESS.md)
7. [`.ai/CURRENT_TASK.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/CURRENT_TASK.md)
8. [`.ai/HANDOFF.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/HANDOFF.md)
9. Relevant domain documentation in [`docs/`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/)
10. [`.ai/MOBILE_UI_GUIDE.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/MOBILE_UI_GUIDE.md) (Mandatory for any work on `mobile-frontend/` UI)

### Step 2: In-Development Execution Rules
- **Scope Containment**: Modify only files strictly relevant to the active assignment. Do not refactor unrelated modules or rewrite working code.
- **Contract Verification**: Backend endpoints and frontend consumption MUST adhere to OpenAPI specs in [`contracts/api/`](file:///Users/muzammil/Documents/Task%20Management%20System%20/contracts/api/).
- **Security Checkpoints**: Every endpoint must enforce authentication, tenant verification, role/permission authorization, and input schema validation.
- **Error Handling**: Use RFC 7807 Problem Details format for error responses. No raw stack traces or database errors exposed to clients.
- **Typing & Clean Code**: Strict TypeScript / static typing everywhere. No `any` escapes without explicit architectural justification.
- **Mobile UI Guide Compliance**: Any work on `mobile-frontend/` UI MUST strictly follow [`.ai/MOBILE_UI_GUIDE.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/MOBILE_UI_GUIDE.md) (`INTELLIX.BOT — GRAPHITE 3.0`).

### Step 3: Post-Execution Memory Synchronization
Immediately after completing work, you MUST update:
1. [`.ai/PROGRESS.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/PROGRESS.md): Reflect completed tasks, verify test results, update completion percentages.
2. [`.ai/CURRENT_TASK.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/CURRENT_TASK.md): Mark status, note deliverables and verification notes.
3. [`.ai/DECISIONS.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/DECISIONS.md): Record any newly approved architectural or technical decisions.
4. [`.ai/KNOWN_ISSUES.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/KNOWN_ISSUES.md): Add any new bugs, blockers, or newly discovered technical debt.
5. [`.ai/NEXT_STEPS.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/NEXT_STEPS.md): Update the prioritized queue of upcoming tasks.
6. [`.ai/HANDOFF.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/HANDOFF.md): Ensure the handoff brief reflects the exact real-time state for the next agent session.
7. [`CHANGELOG.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/CHANGELOG.md): Record chronological changes adhering to Keep a Changelog standards.

---

## 3. Strict Prohibitions

- **NO FAKE IMPLEMENTATIONS**: Never produce placeholder code that appears functional but silently mocks logic or drops errors without user visibility.
- **NO SECRET LEAKS**: Never commit API keys, database credentials, JWT secrets, or phone numbers to repository files or AI memory documents.
- **NO DESTRUCTIVE GIT/FS ACTIONS**: Do not run `rm -rf`, reset Git history, or overwrite existing user code without explicit instruction.
- **NO PREMATURE MOBILE CODING**: Mobile frontend implementation is blocked until the official mobile master prompt is supplied.
- **NO SILENT TECH ADOPTION**: Any library or technology outside the documented tech stack must be presented as `PROPOSED` and receive formal approval before inclusion.

---

## 4. Deployment Protocol (Backend → Production VPS)

- **Always push to GitHub first, then update the backend.** Every backend change that should go live is committed, pushed to `origin` (https://github.com/beastzmartin/intellixbot), and only then deployed with `infrastructure/deploy/deploy-backend.sh`. The script refuses unpushed commits.
- **Web frontend changes also go to https://github.com/beastzmartin/web-frontend** (owner's standing rule, 2026-12-14). Its root is the contents of `web-frontend/`, synced from a commit, never from uncommitted files.
  - Its `main` auto-deploys dash.intellix.bot. Push to `main` only after tests and `npm run build` pass on Next 16 and the live backend already supports every request the web code sends (it rejects unknown fields).
  - If the backend is not deployed yet, push to a `release/...` branch there and merge it after the backend is live.
- Full procedure and server layout: [`docs/operations/VPS_DEPLOYMENT.md`](docs/operations/VPS_DEPLOYMENT.md).
- **Existing data must never be reset by a deploy, redeploy, rehost or update.** This is the project owner's standing rule. Users, workspaces, tasks, uploads and every other stored record must survive.
  - Data lives in the Docker volumes `intellixbot_pg_data`, `intellixbot_redis_data` and `intellixbot_uploads`. Never run `docker compose down -v`, `docker volume rm`/`prune`, `docker system prune --volumes`, or delete or recreate these volumes.
  - Migrations on the server run only with `prisma migrate deploy`. Never run `prisma migrate reset`, `prisma db push --force-reset`/`--accept-data-loss`, seed scripts that truncate, or `DROP`/`TRUNCATE` against the live database.
  - A migration that drops or rewrites a column or table must keep the data: copy it first or keep the old column, and say so in the change.
  - `deploy-backend.sh` backs up the database to `/opt/intellixbot/backups/` before migrating and stops if the backup fails. Do not remove that step.
  - Moving to a new server means copying the database (from a `pg_dump`) and the uploads volume across. Never start the new server with an empty database.
  - Ask the owner first, in chat, before any action that would delete or reset live data, even when a task seems to need it.
- Server access details are in the git-ignored `.private/SERVER_CREDENTIALS.md` (local only). App secrets live only on the server in `/opt/intellixbot/.env` and `backend.env`. Never copy either into tracked files, commits, chat or AI memory documents.
