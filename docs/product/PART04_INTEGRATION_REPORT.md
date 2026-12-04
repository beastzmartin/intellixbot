# Part 04 — UI/UX, Super Admin AI Controls & Production Integration

Date: 2026-12-04 · Branch `feat/mobile-app` · Not committed. Builds on Parts 01–03 (`LOCATION_TASKS_REPORT.md`, `TASK_CREATION_PARITY.md`, `VOICE_ENGINE_REPORT.md`).

## 1. What changed

### Super Admin (AI Control Center → AI models → **Voice** tab)
New `GET/PUT /api/v1/platform/ai/control/voice` (`ai.read` / `ai.manage`, every change audited with a reason):

| Control | Setting | Default |
|---|---|---|
| Cloud transcription on/off (global) | `transcriptionEnabled` | on |
| Browser / device dictation allowed | `deviceDictationEnabled` | on |
| Free model may fall back to paid | `transcriptionPaidFallback` | on (keeps prior behaviour) |
| Longest recording | `maxAudioSeconds` (existing) | 15 min |
| Transcriptions at once per server / allowed to wait | `maxConcurrentTranscriptions` / `transcriptionQueueLimit` | 4 / 16 |
| Languages offered | `voiceLanguages` ⊆ auto, en, hi, hinglish, as | all |
| Engine order, free/paid, catalog availability | read-only here; edited on **Defaults** | — |
| Local engine (whisper.cpp) | shown as *Not installed* | — |
| Retention | recordings never stored; transcript previews per Settings → Privacy; cache TTL | — |

Already present and reused (not rebuilt): global AI kill switch; per plan / module / workspace / role / user feature rules; workspace budgets and daily limits; per-feature daily limits; API-key storage with masked hints (keys are never returned in full); provider routing (order, ignore, sort, data-collection policy); model catalog sync with price history; connection test.

Per-workspace voice privacy: **AI workspaces → Edit → "Keep voice on the device"** (`voiceProcessing: DEVICE_ONLY`).

### Usage and cost
Usage totals add: text vs transcription request counts, transcription cost, **free** (provider-reported zero cost), **paid** (any cost), and **unconfirmed** (cost still our estimate) requests. Existing: breakdowns by workspace, model, feature, provider, operation and day; estimated vs provider-reported cost; failures, retries, fallbacks; budgets and rate limits.

### Production behaviour
- Transcription concurrency gate per server instance with a bounded wait queue; a full queue answers `429 AI_RATE_LIMITED` before anything is reserved in the ledger. Limits change without a restart.
- Platform transcription switch refuses every `*.ai_voice` / `audio.*` request (`403 AI_DISABLED`).

### Realtime
- Web: listeners now drop events whose `workspaceId` (workspace channels) or `projectId` (project channels) differs from the channel, so another workspace's events cannot reach the current screen after a switch (Socket.IO delivers by event name, not by room). Mobile already filtered by workspace.

### UI
- **Web task creation**: two columns on large screens — main (title, description, subtasks, checklist, attachments) and properties (assignee, project, dates, priority, location and other fields, rules, advanced settings). Single column below `lg`. Dialog widens to `max-w-5xl`.
- **Mobile task creation**: full-screen, persistent keyboard-safe **Create task** button showing the number of requirements; Full Create sections from Part 02.
- **Location**: "Try again" after a failed, outside-area or low-accuracy reading (web and mobile), alongside existing acquiring state, distance/accuracy, directions and permission recovery.
- **Voice**: recording pulse and waveform animation respect `prefers-reduced-motion`; voice input is hidden when the platform switches device dictation off.

## 2. Configuration

1. Super Admin → AI → AI models → **Defaults**: choose transcription model order (only catalog-listed models are accepted).
2. **Voice** tab → Edit: switches, limits, languages. A reason is required and audited.
3. Per workspace: AI → Workspaces → Edit → "Keep voice on the device".
4. Transcript preview retention: AI → Settings → Privacy.
No environment variables or migrations are needed: settings live in the existing `ai_platform_settings` / workspace AI config JSON.

## 3. API documentation
`contracts/api/openapi.json` re-exported (`npm run openapi:export`): new `GET/PUT /api/v1/platform/ai/control/voice`, `GET /api/v1/workspaces/{workspaceId}/ai/voice/capabilities`. Mobile generated types regenerated; `check:api-drift` passes.

## 4. QA — what was and was not tested

| Area | Result |
|---|---|
| Backend `tsc` | 0 errors |
| Backend unit | 48/48 suites, 456/456 tests |
| Backend integration | 7/7 suites, 33/33 tests |
| Web `tsc`, ESLint (`src`) | 0 errors |
| Web unit | 174/174 (incl. `realtime-scope`, `voice-session`) |
| Mobile `tsc` (`src`) | 0 errors |
| Mobile Jest | 1017 passed, 72 skipped |
| Mobile ESLint | 20 errors: 16 known baseline (`tests/unit/tasks/schemas.test.ts`) + 4 `import/order` in `TaskDetailScreen.tsx` / `TenantNavigator.tsx` not touched in Part 04 |
| Mobile API / permission drift | pass / 230 keys match |
| PostgreSQL E2E | **Not run** in Part 04 |
| Browser walkthrough (web two-column form, admin Voice tab, live dictation) | **Not done**: the QA backend could not be started from this session (sandbox refused the start script), so no signed-in UI |
| Physical Android / iOS (GPS, native recognition, accessibility) | **Not done**: no native projects in the repo, no devices |
| Live OpenRouter transcription, free/paid routing against real providers, cost reporting with real data | **Not done** (no approved key/budget for testing) |
| Large task lists, concurrent activity load | **Not done** |
| Light/dark themes | Uses existing theme tokens; not visually checked |

## 5. Known limitations
- Transcription still runs inside the request (bounded by the gate). A background-job API (submit, poll, cancel) needs client changes; not built.
- The gate and circuit breaker are per server instance; with several instances the global limit is `instances × maxConcurrentTranscriptions`. A Redis-backed limiter would make it global.
- Audio up to 25 MB is held in memory while transcribed (OpenRouter takes base64 in JSON); streaming upload to the provider is not possible with this endpoint.
- Native mobile speech recognition and whisper.cpp remain proposals (`VOICE_ENGINE_REPORT.md`).
- Web form layout change is structural only; the sections themselves keep their previous design.
