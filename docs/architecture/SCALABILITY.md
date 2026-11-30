# Scalability, Performance & Reliability Architecture

## 1. Scalability Objectives & Performance Targets

The platform is engineered to support enterprise workloads spanning small teams to organizations with 50,000+ members.

| Metric | Target | Operational Assumption |
| :--- | :--- | :--- |
| **API Read P95 Latency** | < 100ms | Cached reads & indexed queries under standard load |
| **API Write P95 Latency** | < 200ms | ACID transaction committed to Postgres primary |
| **Real-time Event Latency** | < 250ms | Global broadcast from server to connected client |
| **Web FCP / LCP** | < 1.2s / < 2.0s | Optimized Next.js bundle, CDN edge caching |
| **Concurrent WebSockets** | 100,000+ | Horizontally autoscaled Node.js/Fastify WS nodes |
| **Database Task Capacity** | 100,000,000+ | Workspace-partitioned PostgreSQL tables |

---

## 2. Horizontal Elasticity & Compute Scaling

```mermaid
graph TD
    LB["Global Cloud Load Balancer (ALB / Nginx)"]
    
    subgraph ComputeCluster["Backend Container Auto-Scaling Group"]
        API1["API Node 1 (Fastify/Node)"]
        API2["API Node 2 (Fastify/Node)"]
        APIn["API Node N (Auto-Scaled)"]
    end

    subgraph WorkerCluster["Asynchronous Background Workers"]
        WRK1["Queue Worker 1 (BullMQ)"]
        WRKn["Queue Worker N (Auto-Scaled)"]
    end

    LB --> API1
    LB --> API2
    LB --> APIn

    API1 --> REDIS[("Redis Cluster\nCache + Pub/Sub + Queues")]
    API2 --> REDIS
    APIn --> REDIS

    REDIS --> WRK1
    REDIS --> WRKn
```

1. **Stateless API Tier**: API instances hold no local memory state. Session tokens are signed JWTs or validated via Redis. Any API instance can handle any client request.
2. **Dynamic Autoscaling**: Autoscaling policies monitor CPU utilization (> 70%) and event loop lag (> 40ms) to trigger container spin-up.
3. **Independent Worker Scaling**: Background queue workers scale independently based on BullMQ queue depth rather than web traffic.

---

## 3. Database Scaling & Query Optimization

1. **Connection Pooling**: PgBouncer / Prisma Accelerate sits between the API tier and PostgreSQL, managing thousands of ephemeral application connections with low database connection overhead.
2. **Primary-Replica Segregation**:
   - Write operations (INSERT, UPDATE, DELETE) route to PostgreSQL Primary.
   - Read-heavy queries (Analytics, full export, heavy report generation) route to Read Replicas.
3. **Partitioning Strategy**: Large tables (`tasks`, `task_activity_logs`, `audit_events`) will be partitioned by `workspace_id` or `created_at` once data volume exceeds 10 million rows.
4. **Query Budget**: No API query may perform sequential scans on production tables. Every query must resolve via selective B-Tree or GIN indexes.

---

## 4. Multi-Tier Caching Architecture

- **Tier 1: Browser / HTTP Edge Cache**: Static assets, avatars, and immutable attachments cached via CDN.
- **Tier 2: Redis In-Memory Cache**: Active user permissions, workspace memberships, and hot task lists cached with short TTLs (60–300s) and active cache invalidation on mutations.
- **Tier 3: Database Buffer Pool**: PostgreSQL RAM configured for 80% working set fit in memory.
