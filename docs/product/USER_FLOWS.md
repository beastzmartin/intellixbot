# User Journeys & Core Interaction Flows

## 1. Flow 1: Mobile Number & OTP Onboarding

```mermaid
sequenceDiagram
    autonumber
    actor User as New / Returning User
    participant Web as Web / Mobile UI
    participant API as Backend Auth API
    participant SMS as SMS OTP Gateway
    participant DB as PostgreSQL DB

    User->>Web: Enters mobile number (+1 555 123 4567)
    Web->>API: POST /api/v1/auth/otp/request { phone: "+15551234567" }
    Note over API: 1. Validate E.164 phone format<br/>2. Check rate limit (3/10min)<br/>3. Generate secure OTP hash
    API->>SMS: Dispatch SMS with OTP
    SMS-->>User: SMS received: "Your code is 482910"
    API-->>Web: HTTP 200 { challengeId: "uuid", expiresAt: 300, resendIn: 60 }
    
    User->>Web: Enters 6-digit OTP code
    Web->>API: POST /api/v1/auth/otp/verify { challengeId: "uuid", code: "482910" }
    Note over API: 1. Verify code hash<br/>2. Check expiration<br/>3. Query existing user by phone
    
    alt New User
        API->>DB: INSERT INTO users (phone, is_active) VALUES (...)
        API-->>Web: HTTP 200 { isNewUser: true, tempToken: "jwt" }
        User->>Web: Completes profile (Name, Avatar, Workspace Name)
        Web->>API: POST /api/v1/auth/onboarding { name: "Alex Chen", workspaceName: "Alex's Tasks" }
        API->>DB: CREATE personal workspace & seed initial lists
    else Existing User
        API-->>Web: HTTP 200 { isNewUser: false, accessToken: "jwt", user: {...} }
    end
    Note over Web: Direct redirect to /workspace/dashboard
```

---

## 2. Flow 2: Zero-Latency Task Creation (Keyboard-First)

```mermaid
sequenceDiagram
    autonumber
    actor User as User
    participant Web as Web Frontend (UI)
    participant Cache as TanStack Cache
    participant API as Backend API
    participant DB as PostgreSQL DB
    participant WS as WebSocket Hub

    User->>Web: Presses "C" from any view
    Note over Web: Quick-Add Modal opens instantly
    User->>Web: Types "Review quarterly roadmap", sets Due Date "Tomorrow", Priority "High"
    User->>Web: Hits "Cmd + Enter"
    
    Note over Web: Optimistic Insertion: Task added to local view immediately!
    Web->>Cache: Insert optimistic task { id: "temp-uuid", status: "TODO" }
    Web-->>User: Modal closes, row visible in List/Kanban at 60fps
    
    Web->>API: POST /api/v1/tasks { title: "Review quarterly roadmap", priority: "HIGH", ... }
    API->>DB: INSERT INTO tasks (...) RETURNING id, version
    DB-->>API: Task ID #9021, Version 1
    API-->>Web: HTTP 201 { id: 9021, tempId: "temp-uuid", version: 1 }
    
    Web->>Cache: Reconcile "temp-uuid" -> #9021
    API->>WS: Broadcast task.created to workspace channel
```

---

## 3. Flow 3: Real-Time Collaborative Task Editing

```mermaid
sequenceDiagram
    autonumber
    actor Alice as Alice (Manager)
    participant API as Backend API
    participant WS as WebSocket Hub
    actor Bob as Bob (Engineer)

    Alice->>API: PATCH /api/v1/tasks/9021 { status: "IN_PROGRESS", version: 1 }
    Note over API: Verifies permission & version 1
    API-->>Alice: HTTP 200 { status: "IN_PROGRESS", version: 2 }
    
    API->>WS: Broadcast task.updated { taskId: 9021, status: "IN_PROGRESS", version: 2 }
    WS-->>Bob: Live Event Received
    Note over Bob: Task card smoothly animates from "Todo" to "In Progress" column on Bob's screen
```
