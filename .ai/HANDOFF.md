# Project Handoff Brief for AI Agents & Engineers

## 1. Executive Summary for Resuming Agent

Welcome to the **Advanced Task Management Platform (ATMP)**.

- **Current State**: Phase 0 (Foundation, Requirements, Architecture, Documentation, and AI Memory Setup) has been **100% completed and verified**.
- **Application Code**: By strict architectural mandate, zero functional application code or UI screens were created in Phase 0.
- **Next Phase**: **Phase 1 — Backend Foundation** (Awaiting user approval and prompt).

---

## 2. Critical Blockers to Respect
1. **OTP Provider Documentation**:
   - `STATUS: BLOCKED`
   - Primary auth is Mobile OTP. Do NOT select a vendor, mock vendor responses, or write auth flows until the user supplies the official documentation.
2. **Mobile Frontend Implementation**:
   - `STATUS: BLOCKED`
   - Do NOT scaffold mobile applications until the dedicated Phase 8 Mobile Master Prompt is provided.

---

## 3. Key Architectural Decisions
- **Decoupled Architecture**: `backend/`, `web-frontend/`, and `mobile-frontend/` are independent codebases communicating via OpenAPI contracts in `contracts/api/`.
- **Backend Pattern**: Modular Monolith with strict domain boundaries and event-driven communication.
- **Data Model**: PostgreSQL 16+ relational core with strict `workspace_id` tenant isolation on all queries.
- **Error Standards**: RFC 7807 Problem Details for all API errors.

---

## 4. Repository Status (2026-11-30)
- Project is published to GitHub: `https://github.com/beastzmartin/intellixbot` (branch `main`).
- The remote had one placeholder commit (`Initial commit`, containing only a placeholder `README.md`). The project commit sits on top of it; no force push was used.
- The working folder is not a git repo by default; it was initialized locally and linked to the remote.

## 5. Immediate Action Item
Do NOT begin implementing code autonomously. Present the Phase 0 Initialization Report to the project owner and await the next master prompt.
