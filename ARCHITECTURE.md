# Master System Architecture

## 1. High-Level Architectural Topology

The Advanced Task Management Platform is architected as an **independent, API-first Modular Monolith** serving multiple decoupled clients across Web and Mobile form-factors.

```mermaid
graph TD
    subgraph Clients["Presentation Layer (Untrusted Clients)"]
        WEB["Web Frontend\n(Next.js / React SPA)"]
        IOS["Mobile Client - iOS\n(Native / React Native)"]
        AND["Mobile Client - Android\n(Native / React Native)"]
    end

    subgraph Gateway["Edge & Gateway Layer"]
        CDN["Global CDN / Edge Cache\n(Assets & Static Content)"]
        LB["Application Load Balancer\n(Reverse Proxy & SSL Offload)"]
        WAF["WAF & Rate Limiting\n(DDoS & Abuse Defense)"]
    end

    subgraph Backend["Centralized Backend Infrastructure (Modular Monolith)"]
        API["REST & WebSocket API Gateway"]
        
        subgraph CoreModules["Domain Business Modules"]
            AUTH_MOD["Authentication & Session Module"]
            USER_MOD["User & Profile Module"]
            TENANT_MOD["Org & Workspace Module"]
            TASK_MOD["Task, Project & Hierarchy Module"]
            COLLAB_MOD["Real-time & Comments Module"]
            NOTIF_MOD["Notification Engine"]
            AUTO_MOD["Automation & Job Rules"]
            SEARCH_MOD["Search & Indexing Engine"]
        end

        subgraph EventLayer["Asynchronous Message Broker & Cache"]
            REDIS_CACHE["Redis Core\n(Sessions & App Cache)"]
            REDIS_PUB["Redis Pub/Sub\n(WebSocket Event Fan-out)"]
            BULL_QUEUE["BullMQ / Job Queue\n(Async Tasks & Emails)"]
        end
    end

    subgraph Persistence["Persistence & Storage Layer"]
        PG_PRIMARY[("PostgreSQL Primary\n(ACID Relational Core)")]
        PG_REPLICA[("PostgreSQL Read Replica\n(Analytics & Search)")]
        S3_STORAGE[("S3-Compatible Object Store\n(Attachments & Media)")]
    end

    WEB --> CDN
    WEB --> LB
    IOS --> LB
    AND --> LB

    LB --> WAF --> API
    API --> CoreModules
    CoreModules --> REDIS_CACHE
    CoreModules --> REDIS_PUB
    CoreModules --> BULL_QUEUE
    CoreModules --> PG_PRIMARY
    CoreModules --> S3_STORAGE
    PG_PRIMARY -.-> PG_REPLICA
```

---

## 2. Structural Separation of Codebases

The system enforces strict decoupling between the backend logic and client applications:

| Repository / Module | Responsibility | Deployment Lifecycle | Direct DB Access? |
| :--- | :--- | :--- | :--- |
| **`backend/`** | Business logic, state validation, persistence, auth authority, real-time dispatch, job scheduling | Independent containerized service (Docker/K8s/ECS) | **YES (Sole Authoritative Access)** |
| **`web-frontend/`** | Web user experience, virtualized views, desktop workflows, browser persistence | Independent static/SSR host (Vercel/Cloudflare/AWS) | **NO (API & WS Only)** |
| **`mobile-frontend/`** | Mobile user experience, touch ergonomics, offline storage, push handling | Independent App Store & Google Play binaries | **NO (API & WS Only)** |
| **`contracts/`** | Source of truth for OpenAPI 3.1 specs, JSON schemas, WebSocket event contracts | Versioned package / Git submodule | **N/A** |
| **`infrastructure/`** | Docker compose, Terraform IaC, Helm charts, CI/CD pipelines | Independent DevOps lifecycle | **N/A** |

---

## 3. Core Architectural Patterns

### 3.1 Modular Monolith
To prevent the premature overhead, network latency, distributed transaction complexity, and operational fragility of distributed microservices, the backend is organized as a **Modular Monolith**:
- Domain modules (Tasks, Workspaces, Users, Notifications) maintain distinct module boundaries, internal data access objects, and clean interface boundaries.
- Cross-module communication is performed via strictly typed internal service contracts or asynchronous in-process/Redis domain events.
- Circular dependencies between modules are strictly prohibited by CI linting and dependency analysis.
- Should scale demand it, any individual module (e.g., Notification Dispatch, Search Indexing) can be cleanly extracted into an independent microservice with zero core rewrites.

### 3.2 Server-Authoritative State & Conflict Resolution
- All state modifications (task updates, status changes, assignments) are validated and executed by the backend.
- Clients employ **Optimistic UI Updates** to ensure instantaneous local responsiveness, buffering actions in client state.
- In the event of concurrent modifications, the server enforces deterministic resolution via entity incrementing version integers (`version: number`) and Last-Write-Wins (LWW) field-level merging.
- If a server update is rejected (e.g., authorization revoked or dependency validation failure), the client state rollbacks gracefully with an inline user alert.

### 3.3 Multi-Tenant Isolation Paradigm
- Every workspace and organization operates under strict multi-tenant isolation.
- Every relational query targeting projects, tasks, comments, or attachments MUST explicitly enforce `workspace_id = :current_workspace_id`.
- Tenant context is extracted exclusively from validated server-side session tokens, never from unverified request parameters or headers.

---

## 4. API & Integration Topology

1. **Synchronous REST API**:
   - HTTP/2 over TLS 1.3.
   - Resource-oriented URLs following `/api/v1/[resource]`.
   - Idempotency keys (`Idempotency-Key` header) supported for state-mutating requests (e.g., task creation, billing actions).
2. **Asynchronous Real-Time Event Bus**:
   - WebSocket connection authenticated during handshake via temporary token.
   - Channel-based subscriptions (`workspace:{id}`, `project:{id}`, `task:{id}`).
   - Powered by Redis Pub/Sub for horizontal fan-out across multiple backend API container replicas.
3. **Pluggable Integration Architecture**:
   - External gateways (OTP providers, Sentry error tracking, S3 storage) are isolated behind generic provider interfaces.
   - Vendor SDKs are strictly wrapped in adapters to allow zero-downtime provider substitution.
