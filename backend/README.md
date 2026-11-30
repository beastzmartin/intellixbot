# Advanced Task Management Platform (ATMP) — Centralized Backend

[![Architecture: Modular Monolith](https://img.shields.io/badge/Architecture-Modular_Monolith-blue.svg)](file:///Users/muzammil/Documents/Task%20Management%20System%20/ARCHITECTURE.md)
[![Framework: NestJS 10](https://img.shields.io/badge/Framework-NestJS_10-red.svg)](https://nestjs.com)
[![ORM: Prisma](https://img.shields.io/badge/ORM-Prisma_5-green.svg)](https://prisma.io)
[![Database: PostgreSQL 16+](https://img.shields.io/badge/Database-PostgreSQL_16-blue.svg)](https://postgresql.org)
[![Cache: Redis 7.2+](https://img.shields.io/badge/Cache-Redis_7.2-red.svg)](https://redis.io)

Enterprise-grade, high-concurrency centralized API-first backend acting as the authoritative single source of truth for Web, Android, and iOS clients.

---

## 1. Architectural Highlights

- **API-First Modular Monolith**: Strictly defined domain module boundaries (`auth`, `users`, `workspaces`, `tasks`, `health`, `system`).
- **Standardized API Envelope**: All successful responses wrapped in `{ success: true, data: T, meta: { requestId, timestamp } }`.
- **RFC 7807 Error Responses**: Machine-readable error format `{ success: false, error: { code, message, details }, meta: { requestId } }`.
- **Security by Default**:
  - Helmet for secure HTTP response headers (CSP, HSTS, frameguard).
  - Strict CORS origin whitelisting.
  - Rate limiting via `@nestjs/throttler` (Token bucket algorithm).
  - Request body validation via `class-validator` (rejecting unwhitelisted properties).
- **Observability & Traceability**:
  - Request correlation IDs (`x-request-id`) injected via middleware and propagated through logs and responses.
  - Structured Pino logging with automatic response duration benchmarking.
- **Health & Readiness Probes**:
  - `GET /api/v1/health`: Overall health and uptime.
  - `GET /api/v1/health/live`: Process liveness probe.
  - `GET /api/v1/health/ready`: Deep dependency readiness check testing active connections to PostgreSQL and Redis.
- **OpenAPI 3.1 Documentation**: Interactive Swagger UI at `/api/docs` and exported machine-readable specification at `contracts/api/openapi.json`.

---

## 2. Directory Layout

```
backend/
├── src/
│   ├── main.ts                    # Application bootstrap & security configuration
│   ├── app.module.ts              # Root dependency composition module
│   │
│   ├── config/                    # Centralized environment configuration
│   │   ├── app.config.ts          # Application ports, prefixes, CORS, and limits
│   │   ├── database.config.ts     # PostgreSQL connection config
│   │   ├── redis.config.ts        # Redis cache config
│   │   └── env.validation.ts      # Startup schema validator (class-validator)
│   │
│   ├── common/                    # Cross-cutting filters, guards, and interceptors
│   │   ├── filters/               # Global RFC 7807 HttpExceptionFilter
│   │   ├── interceptors/          # TransformResponseInterceptor, LoggingInterceptor
│   │   ├── interfaces/            # Standard ApiResponse, ApiErrorResponse contracts
│   │   └── middleware/            # RequestIdMiddleware (x-request-id injection)
│   │
│   ├── core/                      # Foundational infrastructure providers
│   │   ├── database/              # PrismaService (connection lifecycle & health)
│   │   └── cache/                 # RedisService (connection lifecycle & key ops)
│   │
│   └── modules/                   # Domain API Modules
│       ├── health/                # Health, liveness, and readiness controllers
│       └── system/                # System info and platform metadata
│
├── prisma/
│   └── schema.prisma              # Database schema & Prisma client generator
│
├── test/
│   ├── unit/                      # Unit tests (env validation, interceptors)
│   ├── integration/               # Integration tests (health checks, DB stubs)
│   ├── e2e/                       # End-to-end API tests (Supertest)
│   └── jest-e2e.json              # E2E test runner configuration
│
├── Dockerfile                     # Multi-stage production container build
├── compose.yaml                   # Local orchestration (PostgreSQL + Redis + App)
├── .env.example                   # Annotated environment variable template
├── .env                           # Local development configuration
└── package.json                   # Dependencies, scripts, and Jest config
```

---

## 3. Local Development Instructions

### Step 1: Install Dependencies
```bash
cd backend
npm install
```

### Step 2: Configure Environment Variables
```bash
cp .env.example .env
# Verify DATABASE_URL and REDIS_HOST settings in .env
```

### Step 3: Start Local Infrastructure (Docker Compose)
If Docker is installed:
```bash
docker compose -f compose.yaml up -d
```
This spins up:
- PostgreSQL 16 on port `5432` (`task_management_dev`)
- Redis 7.2 on port `6379`

### Step 4: Generate Prisma Client
```bash
npm run prisma:generate
```

### Step 5: Start Backend Development Server
```bash
npm run start:dev
```
The server will boot at: `http://localhost:4000/api/v1`

### Step 6: Access API Documentation
Open your browser to:
`http://localhost:4000/api/docs`

---

## 4. Development & Quality Commands

| Command | Purpose |
| :--- | :--- |
| `npm run start:dev` | Starts local server with hot module replacement (watch mode) |
| `npm run build` | Compiles production TypeScript bundle to `dist/` |
| `npm run start:prod` | Runs compiled production server |
| `npm run typecheck` | Validates TypeScript static types with zero emit |
| `npm run lint` | Runs ESLint analysis |
| `npm run lint:fix` | Automatically fixes auto-fixable lint issues |
| `npm run format:check` | Verifies code formatting with Prettier |
| `npm run format` | Auto-formats code with Prettier |
| `npm test` | Runs all unit and integration tests |
| `npm run test:unit` | Runs pure unit tests |
| `npm run test:integration`| Runs service and controller integration tests |
| `npm run test:e2e` | Runs end-to-end API HTTP tests |
| `npm run test:cov` | Generates test coverage report |
| `npm run prisma:generate` | Generates typed Prisma Client from `schema.prisma` |
| `npm run prisma:migrate` | Runs database schema migrations locally |

---

## 5. API Endpoints Catalog (Phase 1)

| HTTP Method | Route | Description | Auth Required? | Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/health` | General application health and uptime | No | `VERIFIED` |
| `GET` | `/api/v1/health/live` | Process liveness probe | No | `VERIFIED` |
| `GET` | `/api/v1/health/ready` | Deep infrastructure readiness probe | No | `VERIFIED` |
| `GET` | `/api/v1/system/info` | System metadata and active phase | No | `VERIFIED` |
| `GET` | `/api/docs` | Interactive Swagger UI documentation | No | `VERIFIED` |
