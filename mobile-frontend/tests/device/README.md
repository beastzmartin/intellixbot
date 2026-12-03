# Device checks (Part 3)

Status 2026-12-03: **not run.** This machine has no Xcode, CocoaPods, JDK or Android SDK, and the
`ios/` / `android/` native projects have not been generated yet (Part 1 left that step manual).

## Prerequisites

1. Generate native projects with React Native 0.76 (`npx @react-native-community/cli@15.0.1 init AtmpMobile --version 0.76.5`), copy `ios/` and `android/` here, apply `ios/NATIVE_CONFIG.md` and `android/NATIVE_CONFIG.md`.
2. `npm ci`, `cd ios && bundle exec pod install`.
3. Point `API_BASE_URL` at staging and use approved QA accounts.

## Checklist (record device, OS, build mode, observed fps, result)

| Area | Steps |
| --- | --- |
| Entry | Incomplete onboarding (gate + Check again); locked session (biometric) then unlock keeps scope; confirmed default; several workspaces (chooser); Personal only; zero memberships with a pending invite |
| Navigation | Tabs; Back and swipe-back inside each stack; switcher sheet drag-dismiss; after a switch, Back/swipe cannot reach the previous workspace; deferred detail route from another workspace refuses to render |
| Switch races | Throttle network; open People in A, switch to B, release A — B never shows A rows; rapid A→B→C ends in C; airplane mode mid-switch → offline surface; sign out during a switch; downgrade role while a detail is open (foreground the app) → tree resets |
| RBAC | One account, two workspaces with different grants; Personal vs Organization; guest / external client sees no Directory and no prefetch (network log) |
| Directories & invitations | Pagination, search, empty vs empty-search vs denied vs offline; Received vs Sent; double-tap Send/Accept; expired / already-used; resend cooldown; revoke; accept then the workspace appears in the switcher and is entered only through it |
| Account Security | Both 403 gates; cancelled / expired / successful step-up; other-device revoke vs current-device sign-out; one tap → at most one change |
| Platform | Light + dark (#fafafa/#ffffff, #141415/#19191b); safe areas (notch, home indicator, Android gesture nav); largest text size; VoiceOver + TalkBack labels and the "Now in …" announcement with focus on the header; Reduce Motion (no stack animation); 500+ row list scroll at 60–120 fps |
