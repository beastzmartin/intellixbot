# Environment Configurations & Secret Management

## 1. Multi-Tier Environment Strategy

| Environment | Purpose | Infrastructure | Data Isolation |
| :--- | :--- | :--- | :--- |
| **Local (`development`)** | Local feature authoring | Docker Compose (Node, PG, Redis) | Local mock database |
| **Testing (`test` / CI)** | Automated CI pipeline execution | Ephemeral Docker containers | Fresh test database per run |
| **Staging (`staging`)** | Pre-production validation & QA | Isolated VPC / Kubernetes cluster | Anonymized synthetic data |
| **Production (`production`)** | Live commercial platform | Multi-AZ High Availability Cluster | Primary-Replica + PITR |

---

## 2. Environment Variables & Secret Hygiene

1. **Zero Secret Storage in Git**: `.env` and `.env.*` files are ignored in `.gitignore`. Only `.env.example` templates with non-sensitive placeholders are committed.
2. **Schema-Validated Environment Bootstrapping**: At application startup, the backend parses `process.env` through a strict Zod schema. If any mandatory variable (e.g., `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`) is missing or malformed, the process halts immediately with an explanatory error.
3. **Secret Storage in Production**: In production, secrets are injected via AWS Secrets Manager, HashiCorp Vault, or encrypted Kubernetes Secrets.

---

## 3. Actual Environment Templates & Fail-Closed Startup Rules

- **Templates**: [`backend/.env.example`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/.env.example) and [`web-frontend/.env.example`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/.env.example).
- **Runtime Validation (`backend/src/config/env.validation.ts`)**: When `NODE_ENV=production` or `NODE_ENV=staging`, `validateEnvironment()` fails closed on missing/short/`default_insecure` `OTP_HASH_SECRET`, `AUTH_ACCESS_TOKEN_SECRET`, or `AUTH_ENCRYPTION_KEY`, rejects wildcard `CORS_ALLOWED_ORIGINS=*`, and halts immediately if `DEFAULT_TEST_OTP` or `PLATFORM_ADMIN_MFA_OPTIONAL=true` are present (`docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`).
