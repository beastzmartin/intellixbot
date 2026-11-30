# Baseline Architectural & Technical Assumptions

## 1. Technical Assumptions

1. **Network Connectivity**: Clients operate under normal broadband/cellular conditions; temporary disconnections are handled via optimistic UI and reconnection buffers.
2. **Database Scale Baseline**: Initial system design accommodates up to 1,000,000 active tasks and 50,000 active users prior to requiring database table partitioning.
3. **Browser Support**: Web frontend targets modern evergreen browsers (Chrome 100+, Safari 16+, Firefox 100+, Edge 100+). Legacy Internet Explorer is explicitly not supported.
4. **Mobile OS Support**: Future mobile applications will target Android 11+ (API Level 30+) and iOS 16+.

---

## 2. Product & Operational Assumptions

1. **Single Source of Truth**: The centralized backend is the sole authority for tenant isolation, permissions, and task data validity.
2. **Phone Number Uniqueness**: Each user identity is uniquely bound to an internationally normalized (E.164) mobile phone number.
3. **English as Base Locale**: Platform initializes with English (`en-US`) as the default system locale, architected for future i18n expansion.
