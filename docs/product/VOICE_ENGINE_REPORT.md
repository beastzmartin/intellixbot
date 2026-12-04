# Voice Intelligence Engine — Part 03 Report

Date: 2026-12-04 · Branch `feat/mobile-app` · Not committed.

## 1. What already existed (audit)

The AI module (`backend/src/modules/ai/`) already provided almost all of the server side, and Part 03 reuses it rather than adding a second AI configuration:

| Capability | Where | State before Part 03 |
|---|---|---|
| OpenRouter `POST /audio/transcriptions` (base64 `input_audio`) | `openrouter/openrouter.client.ts` | Yes |
| Encrypted platform / workspace OpenRouter keys (AES-256-GCM, workspace-bound) | `services/ai-settings.service.ts` | Yes |
| Format sniffing from bytes (not MIME), size and WAV-duration limits | `core/audio.ts`, `AiEngineService.transcribe` | Yes |
| Configurable model chain with fallbacks, catalog availability check | `AiEngineService.chain`, `ai-catalog.service.ts` | Yes |
| Bounded retries, exponential backoff, Retry-After, deadline | `AiEngineService.withFallback` | Yes |
| Ledger with reservation, provider-reported cost, budgets, rate limits, daily limits | `ai-ledger.service.ts` | Yes |
| Transcript cache by audio hash | `ai-cache.service.ts` | Yes |
| Transcript preview retention (opt-in, redacted, expiring) | `management/ai-control-hooks.service.ts` | Yes |
| Voice in AI Task Creator, Ideas, Reports (`*.ai_voice`) | tasks / ideas / reports AI modules | Yes |
| Text → structured tasks with server-built entity keys, timezone dates, warnings, confirm step | `tasks/ai/ai-task-drafting.ts`, `ai-task-creator.service.ts` | Yes |
| Web recorder: pause/resume/stop/discard, waveform, preview, upload, retry, language, device release | `web-frontend/.../VoiceCapture.tsx` | Yes |
| Mobile recorder: app backgrounding, cleanup | `mobile-frontend/.../useVoiceRecorder.ts` | Yes |

## 2. Model availability (checked 2026-12-04 against OpenRouter's public `GET /api/v1/audio/transcriptions/models`)

| Requested model | Listed | Notes |
|---|---|---|
| `fish-audio/transcribe-2-pro:free` | **No** | Not listed; only `fish-audio/transcribe-1` and `transcribe-1-pro`. No `:free` transcription model is listed at all. **Not enabled.** |
| `openai/whisper-large-v3-turbo` | Yes | Providers: Prime Intellect, DeepInfra, Groq. Already the platform default. |
| `mistralai/voxtral-mini-transcribe` | Yes | Providers: Mistral (eu, us). Newer `voxtral-mini-transcribe-3-0` also listed. Admin may add it as a fallback; the settings screen checks it against the live catalog. |

The public listing returns no prices and no language lists, so per-minute prices and supported languages are **not verified** here. The engine records the provider-reported cost per request when OpenRouter returns it, and an estimate otherwise (`costSource`).

## 3. Changes in Part 03

### Backend
- `core/voice-routing.ts` (new):
  - **Free/paid policy**: a model is free only if its id ends in `:free` or the catalog prices it at zero; unknown price counts as paid. With platform setting `transcriptionPaidFallback: false`, a free first model never falls back to a paid one.
  - **Per-model circuit breaker**: opens after 3 consecutive provider-health failures (timeouts, unavailable, network, provider rate limit), skips that model for 60 s, then lets exactly one trial through. Bad input or a missing key does not count.
  - Priority languages (auto, English, Hindi, Hinglish, Assamese) with honest notes; capability summary.
- `AiEngineService`:
  - Workspace setting `voiceProcessing: 'CLOUD' | 'DEVICE_ONLY'`. With `DEVICE_ONLY`, every transcription feature (`audio.transcribe`, `tasks.ai_voice`, `ideas.ai_voice`, `reports.ai_voice`) is refused with `403 AI_CLOUD_AUDIO_DISABLED`; there is no fallback to cloud.
  - A transcription that times out is **not retried on the same model** (the provider may still bill the first request); it can only move to the next model, subject to the paid-fallback policy.
  - `GET /workspaces/{id}/ai/voice/capabilities` (requires `ai.use`): processing mode, usable cloud models (free flag), limits, formats, languages, disclosure. States `streaming: false` for cloud.
- `tasks/ai/ai-task-drafting.ts`: `AMBIGUOUS_ASSIGNEE` warning when a chosen member shares a first or full name with others ("assign to Rahul"), listing every candidate so the person picks before confirming.
- Settings DTOs and normalisers accept the two new fields with safe defaults (`transcriptionPaidFallback: true` keeps today's behaviour; `voiceProcessing: 'CLOUD'`).

### Web
- `lib/voice/voice-logic.ts`: common session state machine (idle → requesting permission → recording ⇄ paused → processing → completed / cancelled / failed), Web Speech result folding (finals kept once, interim replaced), on-device check via `SpeechRecognition.available({processLocally: true})`, error messages.
- `components/voice/LiveDictation.tsx`: **true live dictation** with interim text; pause/resume (new recognition run), stop, cancel, edit, copy, clear, "Use text"; confirmed text survives browser interruptions and tab hiding (the mic is released when the tab is hidden).
- `VoiceCapture` (AI tasks, Ideas, Reports): "Live dictation" vs "Record a voice note" (labelled "text appears after you stop"), server language list incl. Assamese, disclosure, mic-in-use message. A `DEVICE_ONLY` workspace gets live dictation only, and only if the browser confirms on-device recognition; otherwise voice is off with an explanation (most browsers send dictation audio to the vendor).
- `DictateButton` in task comments, approval review comments and the command palette (voice search). It only fills the text field; sending, approving or searching still needs the person.

### Mobile
- `features/ai/voice/voiceCapabilities.ts` + `VoiceCaptureBar`: follows the workspace policy (no recording offered in `DEVICE_ONLY`), Assamese, disclosure, "text appears after you stop", Cancel while recording.
- Generated API types regenerated (`npm run generate:api`); this also cleared drift left by Part 01's location routes.

## 4. What is honestly not done

1. **Native Android/iOS live recognition** needs a native speech module (for example `@react-native-voice/voice` or `expo-speech-recognition`). That is a new library: **PROPOSED, not adopted** (AGENTS.md). The app has no native projects in the repo yet.
2. **Local whisper.cpp provider**: needs a server binary and model files and a deployment decision: **PROPOSED, not built**.
3. **Chunked near-real-time cloud transcription** (segments, overlap, de-duplication, VAD) is not built. Cloud transcription is post-recording only and is labelled so.
4. **Benchmarks**: no WER/latency/cost results. They need representative business recordings (English, Hindi, Hinglish, Assamese; quiet and noisy) and paid provider calls with an approved key and budget. Method proposed: 30+ clips per language, reference transcripts, WER/CER per model, p50/p95 latency, ledger cost per audio minute.
5. **WhatsApp audio messages**: the workspace WhatsApp Cloud webhook (`integrations-hub/messaging/whatsapp-cloud.service.ts`) is signed and verified, but inbound messages are only used for STOP/START consent; audio is ignored. Turning a member's voice note into a task needs: sender → member mapping, media download through the Graph API, transcription as that member (`ai.use`, workspace voice policy), a **draft** (never a task) and confirmation in the app. Not built; it is the next voice item.
6. **AI structured output** does not yet generate reminders or location requirements (location must never be invented; the creator sets the site on the task).
7. Not verified in a browser, on devices, or against live OpenRouter.

## 5. Verification

See `.ai/PROGRESS.md`.
