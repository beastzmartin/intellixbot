# API Contract Strategy & OpenAPI Governance

## 1. Single Source of Truth via OpenAPI 3.1

To eliminate contract drift between the backend and client applications (Web, Android, iOS), the platform enforces **Contract-First API Governance**:

```
contracts/
├── api/
│   ├── openapi.yaml           # Master OpenAPI 3.1 Specification
│   ├── auth.yaml              # Auth and OTP schemas
│   ├── tasks.yaml             # Tasks and subtask definitions
│   └── workspaces.yaml        # Workspace and project models
├── schemas/
│   ├── task.schema.json       # JSON Schema validation models
│   └── user.schema.json
└── events/
    └── realtime-events.json   # WebSocket event taxonomy
```

---

## 2. Automated Client Generation Pipeline

```mermaid
flowchart LR
    SPEC["OpenAPI 3.1 Contracts\n(contracts/api/*.yaml)"]
    
    subgraph Codegen["Automated Code Generation"]
        ORVAL["Orval / OpenAPI-TS\n(TypeScript Client Generator)"]
        KOTLIN_GEN["OpenAPI Generator\n(Kotlin SDK for Android)"]
        SWIFT_GEN["OpenAPI Generator\n(Swift SDK for iOS)"]
    end

    subgraph Targets["Generated Typed Client SDKs"]
        WEB_SDK["Web Client API Hooks\n(web-frontend/src/services)"]
        AND_SDK["Android Retrofit/Ktor SDK\n(mobile-frontend/android)"]
        IOS_SDK["iOS URLSession SDK\n(mobile-frontend/ios)"]
    end

    SPEC --> ORVAL --> WEB_SDK
    SPEC --> KOTLIN_GEN --> AND_SDK
    SPEC --> SWIFT_GEN --> IOS_SDK
```

1. **Zero Hand-Written API Fetchers**: Web and mobile clients consume strongly typed auto-generated SDKs directly derived from `contracts/api/`.
2. **Breaking Change Detection**: Continuous Integration runs `openapi-diff` on every pull request. Breaking contract mutations fail the build unless accompanied by a major version bump (`/api/v2/`).
