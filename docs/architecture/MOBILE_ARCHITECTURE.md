# Mobile Application Architectural Blueprint

> **CRITICAL DIRECTIVE**: In strict adherence to project instructions, mobile application code implementation is **BLOCKED** until Phase 8 upon provision of the dedicated Mobile Master Prompt. This document outlines the architectural requirements, constraints, and integration contracts necessary to support seamless future mobile development.

---

## 1. Architectural Mandates for Mobile Clients

1. **Independent Codebase**: The mobile client resides in `mobile-frontend/` with its own build configurations, dependencies, state management, and navigation graph.
2. **No WebView Wrappers**: The mobile application must NOT be a simple responsive WebView wrapper. It must deliver native gesture handling, 60–120fps animations, OS-native bottom sheets, and hardware-backed biometric authentication.
3. **Shared API Contracts**: Both Android and iOS will consume the exact same backend endpoints and WebSocket events as the web frontend, respecting OpenAPI 3.1 contracts in `contracts/api/`.

---

## 2. High-Level Mobile Topology

```mermaid
graph TD
    subgraph MobileDevice["Mobile Device Client (Android & iOS)"]
        UI["Native Component Layer\n(React Native / Native UI)"]
        NAV["Navigation Architecture\n(Bottom Tabs & Native Stacks)"]
        STORE["Mobile State Store\n(Local Cache & UI State)"]
        OFFLINE["Offline Synchronization Queue\n(WatermelonDB / SQLite)"]
        SEC_STORE["Hardware Keychain / Keystore\n(Encrypted Refresh Tokens)"]
        PUSH_RECEIVER["OS Push Notification Receiver\n(FCM & APNs Handler)"]
    end

    subgraph CentralBackend["Centralized Backend Infrastructure"]
        API_GW["Backend API Gateway\n(/api/v1/*)"]
        WS_HUB["WebSocket Hub\n(/ws)"]
        PUSH_SRV["Push Notification Dispatcher\n(Apple APNs & Google FCM)"]
    end

    UI --> NAV
    UI --> STORE
    STORE <--> OFFLINE
    STORE --> SEC_STORE

    OFFLINE <--> API_GW
    STORE <--> WS_HUB
    PUSH_RECEIVER <-- PUSH_SRV
```

---

## 3. Offline-First & Data Synchronization Strategy

Mobile devices operate under unstable network conditions (intermittent cellular, tunnel dropouts, airplane mode). The mobile architecture must incorporate:
1. **Local Persistent Cache**: Fast relational storage on-device (SQLite / WatermelonDB) mirroring active user workspaces and tasks.
2. **Offline Mutation Queue**: When offline, user actions (task completion, status change, comment creation) are stored in a local SQLite queue with monotonic timestamps.
3. **Reconnection Synchronization**: Upon network restoration, the queue flushes sequentially to the backend. The server processes updates idempotently and returns authoritative state.
4. **Push-Triggered Sync**: Silent background push notifications wake the mobile app to fetch delta updates, ensuring the user opens an immediately up-to-date inbox.

---

## 4. Mobile Security & Credential Storage

- **Hardware Keystore**: Refresh tokens must never be written to unencrypted storage (such as Android `SharedPreferences` or iOS `UserDefaults`). They must use OS hardware-backed security modules (`Android KeyStore` / `iOS Keychain`).
- **Biometric Authentication**: Support for FaceID / Fingerprint unlock for rapid session re-authentication without re-requesting an SMS OTP.
- **Certificate Pinning**: Production mobile builds will enforce SSL/TLS certificate pinning to prevent man-in-the-middle (MITM) attacks on public Wi-Fi networks.
