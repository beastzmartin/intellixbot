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
