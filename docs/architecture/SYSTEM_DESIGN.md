# System Design & Core Architectural Blueprint

## 1. Architectural Strategy & Design Principles

The Advanced Task Management Platform is built to satisfy three foundational non-functional constraints:
1. **Low-Latency Responsiveness**: Sub-100ms API interactions and 60fps UI rendering across large datasets (10,000+ tasks).
2. **Deterministic Multi-Client Consistency**: Single source of truth backend coordinating Web, Android, and iOS clients without race conditions.
3. **Operational Simplicity & Scalability**: Modular Monolith design that eliminates distributed systems tax during initial phases while maintaining clean extraction paths for microservices.

```mermaid
flowchart TB
    subgraph Clients["Presentation Layer (Independent Codebases)"]
        W["Web Application\n(React/Next.js)"]
        M_A["Mobile Client (Android)\n(Touch & Offline First)"]
        M_I["Mobile Client (iOS)\n(Touch & Offline First)"]
    end

    subgraph Ingress["Ingress & Edge Services"]
        CDN["Edge CDN (Cloudflare/CloudFront)\nStatic Assets & Edge Caching"]
        ALB["Application Load Balancer\nTLS 1.3 Termination & Path Routing"]
        WAF["WAF & DDoS Mitigation\nRate Limiting & IP Reputation"]
    end

    subgraph BackendApp["Centralized Backend Infrastructure (Modular Monolith)"]
        GW["API Gateway & Routing Layer\n(/api/v1/* & /ws)"]
        
        subgraph AuthAndSecurity["Security & Core"]
            AUTH["Auth & Session Manager\n(OTP, JWT, Refresh Tokens)"]
            PERM["Authorization & RBAC/ABAC\n(Tenant Scoping Guard)"]
        end

        subgraph CoreDomains["Domain Services"]
            TASK_SVC["Task & Hierarchy Engine"]
            PROJ_SVC["Project & Folder Service"]
            ORG_SVC["Org & Workspace Service"]
            COLLAB_SVC["Real-Time & Comment Service"]
            NOTIF_SVC["Notification Ingestion Service"]
            AUTO_SVC["Workflow Automation Engine"]
        end

        subgraph InfrastructureLayer["Infrastructure Adapters"]
            WS_HUB["WebSocket Broadcast Hub\n(Socket.io / ws)"]
            JOB_PRODUCER["Job Producer (BullMQ)"]
            CACHE_ADAPTER["Cache Manager (Redis)"]
            DB_ADAPTER["ORM / Query Builder (Kysely/Prisma)"]
        end
    end

    subgraph AsyncAndCache["Asynchronous & Caching Infrastructure"]
        REDIS_CACHE[("Redis Cache Cluster\nSessions, Rate Limits, Hot State")]
        REDIS_PUBSUB[("Redis Pub/Sub\nCluster Event Broadcasting")]
        REDIS_QUEUE[("Redis Job Queue Store\nBullMQ Queues")]
        WORKER_POOL["Background Job Workers\n(Emails, Push, Recurrences, Cleanups)"]
    end

    subgraph PersistentStorage["Authoritative Persistence Layer"]
        PG_MASTER[("PostgreSQL 16 Primary\nACID Transactions, Multi-Tenant Tables")]
        PG_SLAVE[("PostgreSQL 16 Read Replica\nAnalytical & Reporting Queries")]
        BLOB_STORE[("S3 / Cloud Storage Bucket\nEncrypted Task Attachments & Avatars")]
    end

    W --> CDN
    W --> ALB
    M_A --> ALB
    M_I --> ALB

    ALB --> WAF --> GW
    GW --> AUTH --> PERM
    PERM --> CoreDomains

    CoreDomains --> WS_HUB
    CoreDomains --> JOB_PRODUCER
    CoreDomains --> CACHE_ADAPTER
    CoreDomains --> DB_ADAPTER

    WS_HUB <--> REDIS_PUBSUB
    JOB_PRODUCER --> REDIS_QUEUE
    REDIS_QUEUE --> WORKER_POOL
    CACHE_ADAPTER <--> REDIS_CACHE

    DB_ADAPTER --> PG_MASTER
    PG_MASTER -. Replication .-> PG_SLAVE
    WORKER_POOL --> PG_MASTER
    WORKER_POOL --> BLOB_STORE
    CoreDomains --> BLOB_STORE
```

---

## 2. Sub-System Boundary Definitions

### 2.1 Edge & Ingress Boundary
- **Role**: Terminates TLS 1.3, mitigates Layer 7 DDoS attacks, blocks abusive IPs, inspects rate-limiting headers, and routes traffic.
- **Rules**: Static assets (`/_next/static/*`, media) are cached aggressively at the edge. API endpoints (`/api/v1/*`) bypass caching unless explicitly tagged with Cache-Control headers for public read data.

### 2.2 Ingress Gateway & Security Boundary
- **Role**: Authenticates incoming requests, extracts and verifies JWTs or session cookies, validates tenant context (`workspace_id`), and rejects unauthenticated requests before reaching domain services.
- **Rules**: Zero untrusted requests penetrate past this boundary. If a request lacks a valid token or attempts cross-tenant manipulation, it terminates here with HTTP 401 or 403.

### 2.3 Domain Services (Modular Monolith) Boundary
- **Role**: Encapsulates business logic, domain invariants, entity life cycles, and transaction boundaries.
- **Rules**: Modules communicate via strictly typed internal interfaces or in-process domain events. Direct database queries across domain table boundaries are prohibited without going through the responsible domain service.

### 2.4 Asynchronous Worker Boundary
- **Role**: Offloads time-consuming operations (e.g., OTP dispatch, mobile push notifications, recurring task scheduling, email notifications, activity digest calculations) from the synchronous HTTP request path.
- **Rules**: Workers are stateless, idempotent, and handle failures using exponential backoff and dead-letter queues (DLQ).

### 2.5 Authoritative Persistence Boundary
- **Role**: Provides durability, ACID transaction guarantees, and multi-tenant isolation.
- **Rules**: Direct database access is strictly reserved for the backend service. Frontend clients are strictly prohibited from connecting to persistence engines.

---

## 3. Communication Protocols

| Interface | Protocol | Transport | Serialization | Auth Mechanism |
| :--- | :--- | :--- | :--- | :--- |
| **Client -> API** | RESTful HTTP/2 | TLS 1.3 | JSON | JWT Bearer / HttpOnly Cookie |
| **Client <-> Real-Time** | WebSocket | WSS | JSON | Handshake Auth Token |
| **Backend -> Redis** | RESP3 | TCP / TLS | Binary / String | Redis Auth / VPC Peered |
| **Backend -> Postgres** | Postgres Wire | TCP / TLS | Binary | Scram-SHA-256 / IAM Auth |
| **Worker <-> Backend** | Event Queues | Redis / BullMQ | JSON | Internal Network Isolation |
