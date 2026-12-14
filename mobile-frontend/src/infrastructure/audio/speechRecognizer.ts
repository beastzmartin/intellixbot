/**
 * Native live audio transcription adapter (`AtmpSpeechRecognizer` on iOS/Android
 * backed by SFSpeechRecognizer / android.speech.SpeechRecognizer, plus Web
 * SpeechRecognition API on supported browsers).
 *
 * Strictly fail-closed: when OS speech recognition or microphone access is
 * unavailable, emits explicit `permission-denied`, `disabled-service`, or
 * `unsupported-device` failure states — never returns fabricated transcripts.
 */

import {Platform} from 'react-native';

import {classifyNativeError, type ClassifiedNativeFailure} from '../native/nativeErrors';
import {getNativeModule, subscribeNativeEvent} from '../native/turboModule';

export type LiveSpeechEvent =
  | {readonly type: 'ready'}
  | {readonly type: 'partial'; readonly text: string}
  | {readonly type: 'final'; readonly text: string}
  | {readonly type: 'end'}
  | {readonly type: 'error'; readonly failure: ClassifiedNativeFailure};

interface NativeSpeechModule {
  isAvailable?: () => Promise<boolean>;
  startListening?: (languageTag?: string | null) => Promise<void>;
  stopListening?: () => Promise<void>;
  cancelListening?: () => Promise<void>;
}

export interface SpeechRecognizerAdapter {
  isSupported(): Promise<boolean>;
  startListening(languageTag: string | undefined, onEvent: (event: LiveSpeechEvent) => void): Promise<void>;
  stopListening(): Promise<void>;
  cancelListening(): Promise<void>;
}

interface WebSpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: {error?: string}) => void) | null;
  onresult: ((ev: {results: ArrayLike<{isFinal?: boolean; 0?: {transcript?: string}}>}) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function getWebSpeechCtor(): (new () => WebSpeechRecognitionLike) | null {
  if (Platform.OS !== 'web') {
    return null;
  }
  const g = globalThis as unknown as {
    SpeechRecognition?: new () => WebSpeechRecognitionLike;
    webkitSpeechRecognition?: new () => WebSpeechRecognitionLike;
    isSecureContext?: boolean;
  };
  if (g.isSecureContext === false) {
    return null;
  }
  return g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
}

let activeStopSub: (() => void) | null = null;
let activeWebRec: WebSpeechRecognitionLike | null = null;

const defaultSpeechAdapter: SpeechRecognizerAdapter = {
  isSupported: async () => {
    if (Platform.OS === 'web') {
      return getWebSpeechCtor() != null;
    }
    const mod = getNativeModule<NativeSpeechModule>('AtmpSpeechRecognizer');
    if (typeof mod?.isAvailable !== 'function') {
      return false;
    }
    return Boolean(await mod.isAvailable().catch(() => false));
  },

  startListening: async (languageTag, onEvent) => {
    activeStopSub?.();
    activeStopSub = null;
    if (activeWebRec != null) {
      try {
        activeWebRec.abort();
      } catch {
        // Ignore cleanup errors.
      }
      activeWebRec = null;
    }

    if (Platform.OS === 'web') {
      const Ctor = getWebSpeechCtor();
      if (Ctor == null) {
        const failure = classifyNativeError(
          Object.assign(new Error('Live speech recognition is unsupported in this browser.'), {
            code: 'UNSUPPORTED_DEVICE',
          }),
        );
        onEvent({type: 'error', failure});
        throw Object.assign(new Error(failure.message), {code: failure.code});
      }
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      if (languageTag != null && languageTag !== 'auto') {
        rec.lang = languageTag;
      }
      rec.onstart = () => onEvent({type: 'ready'});
      rec.onend = () => onEvent({type: 'end'});
      rec.onerror = ev => {
        const errCode = ev.error === 'not-allowed' || ev.error === 'service-not-allowed'
          ? 'PERMISSION_DENIED'
          : ev.error === 'network'
            ? 'RETRYABLE_ERROR'
            : 'RETRYABLE_ERROR';
        onEvent({
          type: 'error',
          failure: classifyNativeError(
            Object.assign(new Error(`Speech recognition error: ${ev.error ?? 'unavailable'}`), {code: errCode}),
          ),
        });
      };
      rec.onresult = ev => {
        let finalText = '';
        let partialText = '';
        for (let i = 0; i < ev.results.length; i++) {
          const item = ev.results[i];
          const chunk = item?.[0]?.transcript ?? '';
          if (item?.isFinal) {
            finalText += chunk;
          } else {
            partialText += chunk;
          }
        }
        if (partialText.trim() !== '') {
          onEvent({type: 'partial', text: `${finalText} ${partialText}`.trim()});
        } else if (finalText.trim() !== '') {
          onEvent({type: 'final', text: finalText.trim()});
        }
      };
      activeWebRec = rec;
      rec.start();
      return;
    }

    const mod = getNativeModule<NativeSpeechModule>('AtmpSpeechRecognizer');
    if (typeof mod?.startListening !== 'function') {
      const failure = classifyNativeError(
        Object.assign(new Error('Native speech recognition module is not linked in this build.'), {
          code: 'UNSUPPORTED_DEVICE',
        }),
      );
      onEvent({type: 'error', failure});
      throw Object.assign(new Error(failure.message), {code: failure.code});
    }

    activeStopSub = subscribeNativeEvent<{type?: string; text?: string; code?: string; message?: string}>(
      mod,
      'AtmpSpeechEvent',
      ev => {
        if (ev?.type === 'ready') {
          onEvent({type: 'ready'});
        } else if (ev?.type === 'partial' && typeof ev.text === 'string') {
          onEvent({type: 'partial', text: ev.text});
        } else if (ev?.type === 'final' && typeof ev.text === 'string') {
          onEvent({type: 'final', text: ev.text});
        } else if (ev?.type === 'end') {
          onEvent({type: 'end'});
        } else if (ev?.type === 'error') {
          onEvent({
            type: 'error',
            failure: classifyNativeError(
              Object.assign(new Error(ev.message ?? 'Speech recognition failed.'), {code: ev.code}),
            ),
          });
        }
      },
    );

    try {
      await mod.startListening(languageTag ?? null);
    } catch (err: unknown) {
      activeStopSub?.();
      activeStopSub = null;
      const failure = classifyNativeError(err, 'Unable to start live speech transcription.');
      onEvent({type: 'error', failure});
      throw Object.assign(new Error(failure.message), {code: failure.code});
    }
  },

  stopListening: async () => {
    if (activeWebRec != null) {
      activeWebRec.stop();
      return;
    }
    const mod = getNativeModule<NativeSpeechModule>('AtmpSpeechRecognizer');
    await mod?.stopListening?.();
  },

  cancelListening: async () => {
    activeStopSub?.();
    activeStopSub = null;
    if (activeWebRec != null) {
      try {
        activeWebRec.abort();
      } catch {
        // Ignore abort cleanup error.
      }
      activeWebRec = null;
      return;
    }
    const mod = getNativeModule<NativeSpeechModule>('AtmpSpeechRecognizer');
    await mod?.cancelListening?.();
  },
};

let activeSpeechAdapter: SpeechRecognizerAdapter = defaultSpeechAdapter;

export function getSpeechRecognizer(): SpeechRecognizerAdapter {
  return activeSpeechAdapter;
}

export function setSpeechRecognizerAdapter(adapter: SpeechRecognizerAdapter | null): void {
  activeSpeechAdapter = adapter ?? defaultSpeechAdapter;
}

export function resetSpeechRecognizerAdapter(): void {
  activeSpeechAdapter = defaultSpeechAdapter;
}
