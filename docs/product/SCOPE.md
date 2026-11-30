# Project Scope Boundaries & Phased Delivery Strategy

## 1. Scope Governance Principles

To maintain commercial viability, engineering excellence, and schedule predictability, the platform enforces strict scope boundaries across all phases.

---

## 2. In-Scope vs. Out-of-Scope (Phase 0 – Phase 5)

### Strictly IN-SCOPE
- **Centralized API Architecture**: Modular Monolith Node.js/TypeScript backend with PostgreSQL and Redis.
- **Independent Web Client**: High-performance React/Next.js SPA with virtualized views, keyboard shortcuts, and dark/light modes.
- **Mobile Number + OTP Authentication**: Agnostic OTP verification service, session rotation, and multi-device tracking.
- **Multi-Tenant Hierarchy**: Organizations, Workspaces, Teams, Projects, Folders, Task Lists, Tasks, and Nested Subtasks.
- **Core Views**: Virtualized List View, Drag-and-Drop Kanban Board, Table View, Calendar View, and Smart Filters.
- **Real-Time Collaboration**: Redis-backed WebSockets for live task state updates, comments, @mentions, and presence.
- **Persistent AI Memory**: Repository-based `.ai/` tracking ensuring seamless transitions between AI coding agents.

### Strictly OUT-OF-SCOPE (Deferred to Future Phases)
- **Native Mobile Code Implementation in Phase 0**: Blocked until receipt of dedicated Phase 8 Mobile Master Prompt.
- **Premature Microservice Decomposition**: Retain Modular Monolith until traffic or domain boundaries objectively justify service extraction.
- **Live AI Model Inference in Early Phases**: Natural language task parsing and AI summarization are explicitly reserved for Phase 11.
- **Email & Password Authentication**: Out-of-scope; primary authentication is strictly Mobile Number + OTP.
- **Payment & Invoicing Gateway Integration**: Commercial subscription billing will be introduced post-Phase 7.
