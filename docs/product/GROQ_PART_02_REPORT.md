# Groq integration — Part 02 of 04: voice intelligence (speech-to-text, translation, text-to-speech)

Date: 2026-12-16 · Branch `fix/bugs-and-misc-improvements` · **Uncommitted, not deployed**
Builds on Part 01 ([GROQ_PART_01_REPORT.md](GROQ_PART_01_REPORT.md)). Groq speech docs read 2026-12-16:
https://console.groq.com/docs/speech-to-text, /docs/text-to-speech, /docs/text-to-speech/orpheus, /docs/api-reference, /docs/models.

**Live Groq, real devices and live WhatsApp: NOT verified.** No Groq key exists here, no physical phone was used,
and no WhatsApp message was sent. Every result below is from local stand-ins and isolated `*_test` databases with
generated, silent PCM recordings.

## What Groq documents (and what that means here)

| Capability | Groq | Used as |
|---|---|---|
| Transcription `POST /audio/transcriptions` | `whisper-large-v3` ($0.111/h), `whisper-large-v3-turbo` ($0.04/h); flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav, webm; 25 MB (free tier); **min. 10 s billed**; `verbose_json` segments | Multipart upload; segments returned; 10 s minimum in estimates and cost |
| Translation `POST /audio/translations` | to **English only**; model table: only `whisper-large-v3` (turbo: no) | Explicit `audio.translate` feature; never a silent fallback |
| Speech `POST /audio/speech` | Orpheus **preview** models, English and Saudi Arabic only, **200 characters**, WAV, $22 / 1M characters (English) | Opt-in `audio.synthesize`; Hindi/Hinglish/Assamese/Bengali refused |
| Whisper language list | not published (“multilingual”) | ISO codes sent only when the person picks one; names mapped (Bengali → `bn`, Assamese → `as`) |

## Pipeline

`AiEngineService.transcribe()` and the new `translateAudio()` share one path (`runAudio`):
access + plan + feature policy → **voice policy (DEVICE_ONLY refuses before anything else)** → media validation
(byte signature, PCM-compatible WAV codec, size, WAV duration) → candidates filtered by provider capability and by
the provider's accepted formats (Groq does not take ADTS AAC) → per-minute rate limit → transcript cache (text only,
never audio) → **single-flight** (the same recording sent twice at once runs once) → credit reservation at the
priciest candidate → provider call with fallback, attempts and ambiguous-timeout exposure (Part 01) → ledger and
settlement. Each voice feature (task voice, voice comments, ideas, reports, WhatsApp voice notes) already called
`engine.transcribe`, so all of them are now provider-aware without per-feature code.

- **Hinglish**: no language is forced; a romanised Hindi-English style example is prepended to the prompt so
  Whisper keeps Latin script; vocabulary follows (prompt capped at 800 characters ≈ Groq's 224 tokens).
- **Vocabulary**: unchanged sources (task creator: members and projects visible to the requester; WhatsApp: the
  sender's own catalog). No directory or document is sent.
- **Original vs translated text**: translation returns English with `translated: true` and the detected
  `sourceLanguage`; voice comments keep the first machine transcript in `transcriptOriginal` when edited.
- **Streaming**: none. Uploaded audio is transcribed as a file; live dictation stays on-device (unchanged).

## Text-to-speech

`AiEngineService.synthesizeSpeech()` + `POST /workspaces/:id/ai/speech` (returns `audio/wav`, `no-store`, never
cached or logged). Off by default; a platform admin enables it with a synced SPEECH model and a documented voice
(`PUT /platform/ai/providers/speech`). Voice, language and length are checked against the model's documented
capabilities before anything is reserved. Billed per character (admin price per million characters; unknown price
never runs on platform credits).

**WhatsApp voice replies (`assistant.whatsapp_voice_reply`): BLOCKED.** Groq TTS returns WAV; WhatsApp does not
accept WAV and the codebase has no approved audio converter. The feature key exists (off); the providers overview
reports `BLOCKED_NO_APPROVED_AUDIO_CONVERTER`. Prerequisite: an owner-approved converter (e.g. ffmpeg to OGG/Opus,
`PROPOSED`) and media upload through the existing IntellixAPI channel.

## Downstream features

- **Voice-to-task**: drafting already resolved relative dates in the workspace time zone, warned on ambiguous
  dates and created tasks idempotently. New: a spoken first name that matches several members and was not said in
  full is **left unassigned** with every candidate listed (`resolveAmbiguousAssignees`), instead of the model's pick
  with a warning. The WhatsApp preview still asks "who?" for it (and never falls back to assigning the sender).
- **Voice comments** (`TaskVoiceCommentService`): segments, language, original transcript, edit attribution,
  attempts; recordings over 90 s are transcribed in the background (`PROCESSING`); author-only, atomically claimed
  retry (`POST /tasks/:t/comments/:c/transcript/retry`, max 5 attempts, stale runs after 15 min) and edit
  (`PATCH …/transcript`). A failure never deletes or changes the comment or its audio.
- **Ideas / reports voice**: unchanged services, now provider-aware through the engine; MIME allowlist added to
  their upload endpoints. Report drafting still cites Report Center facts only.
- **WhatsApp voice notes**: unchanged flow (webhook dedupe, trusted media fetch, linked user and workspace
  resolution, quota, preview + confirmation), now provider-aware; DEVICE_ONLY refuses at the engine.

## Web and mobile

The existing recorders already had record/stop, timer, preview, discard, permission guidance, upload and
duplicate-submit guards, so they were not rebuilt. Added: voice-comment transcript states (Transcribing…, failed
with *Try again*, edited), author-only edit with the machine transcript kept, and timestamps (web); retry/edit and
clearer microphone-permission messages (mobile); Bengali in the web fallback language list; shared
`microphoneErrorMessage` (web).

## Database: migration `20270128000000_groq_voice_intelligence` (additive)

Widens `ai_models_kind_check` to `TEXT, TRANSCRIPTION, SPEECH, MODERATION` (**fixes a Part 01 defect**: a real Groq
model list includes TTS and guard models, which the old check rejected, failing the whole sync). Adds
`task_comments.transcript_{segments,language,original,edited_at,edited_by,attempts,updated_at}`.

## API

New: `POST /workspaces/:id/ai/translate-audio` (+ `/upload`), `POST /workspaces/:id/ai/speech`,
`PUT /platform/ai/providers/speech`, `POST /tasks/:t/comments/:c/transcript/retry`,
`PATCH /tasks/:t/comments/:c/transcript`. `transcribe` responses gain `segments` (and `sourceLanguage`).
Model price entry now takes the unit of the model kind (tokens, audio hour, million characters).

## Verification

Backend `tsc` 0, `nest build` ok, ESLint 0 on touched files (pre-existing Prettier lines in `ai-task-drafting.ts` left); unit full sweep 116/116 suites, 1,343 tests (new `groq-voice` 16/16, `task-voice-comments` 10/10; `voice-routing` expectation updated for Bengali); PG e2e `groq-voice-postgres` 12/12, `groq-provider` 14/14, `groq-migration` 3/3, `ai-engine` 36/36, `ai-task-creator` 11/11, `ai-ideas-reports` 14/14, `ai-control-center` 50/51 and `whatsapp-drafting` 35/36 (both failures pre-existing); OpenAPI 1,557 → 1,563 paths (none removed). Web `tsc` 0 in src/tests, `npm test` 335/335 (new `voice-intelligence` 3). Mobile `tsc` 0, new `microphone-permission` 3/3 + `voice-capabilities` 4/4. **Not verified: live Groq, real devices, live WhatsApp.** Mandatory cases → tests:
multipart (unit + e2e); valid/invalid media, oversized, unsupported format (unit + e2e); device-only (e2e: transcribe,
translate, task voice upload, voice comment; zero provider calls); language selection and Hinglish (unit + e2e);
ambiguous names (unit; WhatsApp suite); timezone deadlines (existing `ai-task-creator` e2e); voice comment failures
(unit + e2e); WhatsApp webhook replay (existing `whatsapp-drafting` e2e); cross-workspace media (e2e); voice-to-task
authorization (existing suites + MIME gate); TTS capability validation (unit + e2e); audio billing and retry
idempotency (e2e single-flight/cache, comment retry claims); OpenRouter voice regression (e2e); browser microphone
denial (web unit); mobile permission denial (mobile unit).

## Not supported / not verified

- Live Groq speech, real microphones on Android/iOS, browsers other than the test runner, live WhatsApp.
- Groq word-level timestamps (segment level only), Groq `url` input (deliberately unused: no remote fetching).
- Hindi/Hinglish/Assamese/Bengali speech synthesis (no Groq model documents it).
- WhatsApp voice replies (blocked, above). Real-time streaming transcription (none; not simulated).
- Whisper accuracy for Assamese and Bengali is not benchmarked.
