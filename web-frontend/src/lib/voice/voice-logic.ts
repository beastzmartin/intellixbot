/**
 * Voice Intelligence Engine, web side (Part 03): the session state machine shared by every voice input,
 * the Web Speech API helpers for live dictation, and the workspace voice capabilities from the server.
 *
 * Two kinds of input, never confused in the UI:
 *  - Live dictation: the browser's own recogniser (Web Speech API). True interim text while speaking.
 *  - Record and transcribe: a recording sent to POST /ai/transcribe after it is finished. A file endpoint, so
 *    text arrives after the recording, not while speaking.
 */

// ---- session state machine ----------------------------------------------------------------------------------

export type VoiceState =
  | 'idle'
  | 'requesting_permission'
  | 'recording'
  | 'paused'
  | 'processing'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type VoiceEvent =
  | 'START'
  | 'PERMISSION_GRANTED'
  | 'PERMISSION_DENIED'
  | 'PAUSE'
  | 'RESUME'
  | 'STOP'
  | 'DONE'
  | 'FAIL'
  | 'CANCEL'
  | 'RESET';

const TRANSITIONS: Record<VoiceState, Partial<Record<VoiceEvent, VoiceState>>> = {
  idle: { START: 'requesting_permission', RESET: 'idle' },
  requesting_permission: { PERMISSION_GRANTED: 'recording', PERMISSION_DENIED: 'failed', CANCEL: 'cancelled', FAIL: 'failed' },
  recording: { PAUSE: 'paused', STOP: 'processing', CANCEL: 'cancelled', FAIL: 'failed' },
  paused: { RESUME: 'recording', STOP: 'processing', CANCEL: 'cancelled', FAIL: 'failed' },
  processing: { DONE: 'completed', FAIL: 'failed', CANCEL: 'cancelled' },
  completed: { START: 'requesting_permission', RESET: 'idle' },
  cancelled: { START: 'requesting_permission', RESET: 'idle' },
  failed: { START: 'requesting_permission', RESET: 'idle' },
};

/** Next state, or the same state when the event does not apply (a late event never corrupts the session). */
export function nextVoiceState(state: VoiceState, event: VoiceEvent): VoiceState {
  return TRANSITIONS[state][event] ?? state;
}

/** True while the microphone may be open; the UI must show the microphone indicator. */
export function micActive(state: VoiceState): boolean {
  return state === 'requesting_permission' || state === 'recording' || state === 'paused';
}

// ---- Web Speech API -----------------------------------------------------------------------------------------

export interface RecognitionAlternativeLike {
  transcript: string;
}
export interface RecognitionResultLike {
  isFinal: boolean;
  0: RecognitionAlternativeLike;
  length: number;
}

/**
 * Folds one `result` event into the session text. Final results are appended once (by index, so a browser that
 * repeats a final result does not duplicate it); interim text is replaced on every event.
 */
export function foldRecognition(
  confirmed: string[],
  results: ArrayLike<RecognitionResultLike>,
  resultIndex: number,
): { confirmed: string[]; interim: string } {
  const next = [...confirmed];
  let interim = '';
  for (let i = resultIndex; i < results.length; i++) {
    const r = results[i];
    const text = (r?.[0]?.transcript ?? '').trim();
    if (!text) continue;
    if (r.isFinal) next[i] = text;
    else interim += (interim ? ' ' : '') + text;
  }
  return { confirmed: next, interim };
}

/** Confirmed segments of every recognition run, in order, as one text. */
export function joinSegments(segments: ReadonlyArray<string | undefined>): string {
  return segments.filter((s): s is string => !!s && s.trim() !== '').join(' ').replace(/\s+/g, ' ').trim();
}

type RecognitionCtor = (new () => unknown) & {
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
};

export function recognitionConstructor(win: unknown = typeof window !== 'undefined' ? window : undefined): RecognitionCtor | null {
  const w = win as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor } | undefined;
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition ?? null;
}

/**
 * Whether this browser can recognise `lang` on the device itself. Only browsers that expose
 * `SpeechRecognition.available({processLocally: true})` can say so; every other answer is "no", because most
 * browsers send dictation audio to the vendor's service.
 */
export async function onDeviceRecognition(Ctor: RecognitionCtor | null, lang: string): Promise<boolean> {
  if (!Ctor || typeof Ctor.available !== 'function') return false;
  try {
    const status = await Ctor.available({ langs: [lang], processLocally: true });
    return status === 'available';
  } catch {
    return false;
  }
}

/** Plain-language message for a SpeechRecognition `error` event code. */
export function recognitionErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone or speech recognition is blocked. Allow it in the browser’s site settings.';
    case 'audio-capture':
      return 'No microphone is available, or another app is using it.';
    case 'network':
      return 'The browser’s speech service could not be reached. Your text so far is kept.';
    case 'language-not-supported':
      return 'This browser cannot recognise the chosen language. Pick another, or record and transcribe instead.';
    case 'no-speech':
      return 'No speech was heard. Try again closer to the microphone.';
    default:
      return 'Live dictation stopped. Your text so far is kept.';
  }
}

// ---- languages & capabilities ------------------------------------------------------------------------------

export interface VoiceLanguage {
  code: string;
  label: string;
  deviceTag: string | null;
  note: string;
}

export interface VoiceCapabilities {
  processing: 'CLOUD' | 'DEVICE_ONLY';
  /** Platform switch for browser / device live dictation (missing on older servers: allowed). */
  device?: { allowed: boolean };
  cloud: {
    allowed: boolean;
    streaming: false;
    models: Array<{ id: string; free: boolean }>;
    paidFallbackAllowed: boolean;
    maxAudioBytes: number;
    maxAudioSeconds: number;
    formats: string[];
  };
  preferDeviceForLiveDictation: true;
  languages: VoiceLanguage[];
  disclosure: string | null;
}

/** Fallback when the server cannot be asked: cloud allowed (the server still enforces its own policy). */
export const FALLBACK_LANGUAGES: VoiceLanguage[] = [
  { code: 'auto', label: 'Detect automatically', deviceTag: null, note: '' },
  { code: 'en', label: 'English', deviceTag: 'en-IN', note: '' },
  { code: 'hi', label: 'Hindi', deviceTag: 'hi-IN', note: '' },
  { code: 'hinglish', label: 'Hinglish (mixed)', deviceTag: 'en-IN', note: '' },
  { code: 'as', label: 'Assamese', deviceTag: 'as-IN', note: 'Accuracy not yet benchmarked.' },
  { code: 'bn', label: 'Bengali', deviceTag: 'bn-IN', note: 'Accuracy not yet benchmarked.' },
];

/**
 * What to tell the person when the browser refuses or cannot open the microphone. The permission prompt is only
 * ever triggered by their own tap on record; a refusal offers uploading a recording instead.
 */
export function microphoneErrorMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError')
    return 'Microphone access was blocked. Allow it in the browser’s site settings, or upload a recording.';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError')
    return 'No microphone was found. Connect one or upload a recording.';
  if (name === 'NotReadableError' || name === 'TrackStartError')
    return 'The microphone is in use by another app or tab. Close it and try again.';
  return 'The microphone could not be started. Try again or upload a recording.';
}

/** BCP-47 tag for the browser recogniser; "auto" falls back to the page language, then Indian English. */
export function deviceTagFor(code: string, languages: VoiceLanguage[] = FALLBACK_LANGUAGES, pageLang?: string): string {
  const tag = languages.find((l) => l.code === code)?.deviceTag;
  return tag || pageLang || 'en-IN';
}

