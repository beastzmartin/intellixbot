# DevOps & Continuous Deployment Strategy

## 1. Independent Deployment Pipelines

In accordance with system decoupling mandates, the Backend, Web Frontend, and Mobile Frontend maintain completely independent CI/CD release lifecycles:

```mermaid
flowchart LR
    subgraph BackendPipeline["Backend CI/CD Pipeline"]
        B_SRC["backend/ push"] --> B_TEST["Lint & Test"]
        B_TEST --> B_BUILD["Docker Build"]
        B_BUILD --> B_DEPLOY["Zero-Downtime Blue/Green Rollout"]
    end

    subgraph WebPipeline["Web Frontend CI/CD Pipeline"]
        W_SRC["web-frontend/ push"] --> W_TEST["Lint & Test"]
        W_TEST --> W_BUILD["Static / Edge Build"]
        W_BUILD --> W_DEPLOY["Global Edge Deployment"]
    end

    subgraph MobilePipeline["Mobile Pipeline (Phase 8)"]
        M_SRC["mobile-frontend/ push"] --> M_TEST["Lint & Test"]
        M_TEST --> M_BUILD["Fastlane / Cloud Build"]
        M_BUILD --> M_DEPLOY["Google Play & TestFlight"]
    end
```

---

## 2. Production Health Checks & Rollbacks

- **Health Endpoints**:
  - `GET /api/v1/health/live`: Checks process responsiveness.
  - `GET /api/v1/health/ready`: Verifies active connection to PostgreSQL primary and Redis cluster.
- **Zero-Downtime Blue/Green Strategy**: New container versions boot and verify readiness before traffic switches at the load balancer.
- **Automated Rollback**: If HTTP 5xx error rate exceeds 1% in the first 5 minutes post-deployment, traffic immediately reverts to the previous stable release.
