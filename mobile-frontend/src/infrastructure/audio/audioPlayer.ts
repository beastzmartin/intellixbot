/**
 * Authenticated voice-comment playback adapter.
 *
 * Uses HTML5 `<Audio>` + Bearer-fetched Blob URLs in the React Native Web
 * preview when available, and delegates to an optional native `AtmpAudioPlayer`
 * TurboModule on device builds. When neither capability exists in the current
 * binary, it reports unavailable cleanly without simulating playback.
 */

import {Platform} from 'react-native';

import {getApiBase} from '../../config/api';
import {refreshCoordinator} from '../../session';
import {safeAttachmentPath} from '../downloads/secureAttachment';
import {getTurboModule, subscribeNativeEvent} from '../native/turboModule';

export interface PlaybackSnapshot {
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'error' | 'unavailable';
  positionSeconds: number;
  durationSeconds: number;
  errorMessage?: string | undefined;
}

export interface AudioPlayerSession {
  play(): Promise<void>;
  pause(): Promise<void>;
  dispose(): void;
}

export interface AudioPlayerAdapter {
  isSupported(): boolean;
  createSession(
    attachmentId: string,
    knownDurationSeconds: number | null,
    onUpdate: (snap: PlaybackSnapshot) => void,
  ): AudioPlayerSession;
}

interface NativeAudioPlayerSpec {
  play(url: string, authHeader: string): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
}

interface WebAudioElement {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  ontimeupdate: (() => void) | null;
  onloadedmetadata: (() => void) | null;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play(): Promise<void>;
  pause(): void;
}

type WebAudioConstructor = new (url: string) => WebAudioElement;

interface WebUrlApi {
  createObjectURL?: (blob: unknown) => string;
  revokeObjectURL?: (url: string) => void;
}

function getWebAudioConstructor(): WebAudioConstructor | undefined {
  return (globalThis as {Audio?: WebAudioConstructor}).Audio;
}

function getWebUrlApi(): WebUrlApi | undefined {
  return (globalThis as {URL?: WebUrlApi}).URL;
}

function findNativePlayer(): NativeAudioPlayerSpec | null {
  try {
    const mod = getTurboModule('AtmpAudioPlayer') as Partial<NativeAudioPlayerSpec> | null;
    if (mod != null && typeof mod.play === 'function' && typeof mod.pause === 'function') {
      return mod as NativeAudioPlayerSpec;
    }
  } catch {
    // Module absent in this binary.
  }
  return null;
}

class WebAudioPlayerSession implements AudioPlayerSession {
  private audio: WebAudioElement | null = null;
  private objectUrl: string | null = null;
  private disposed = false;

  constructor(
    private readonly attachmentId: string,
    private readonly knownDuration: number,
    private readonly onUpdate: (snap: PlaybackSnapshot) => void,
  ) {}

  async play(): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (this.audio != null) {
      try {
        await this.audio.play();
        this.emit('playing');
      } catch {
        this.onUpdate({
          status: 'error',
          positionSeconds: Math.floor(this.audio.currentTime || 0),
          durationSeconds: this.currentDuration(),
          errorMessage: 'Audio playback could not resume.',
        });
      }
      return;
    }

    const path = safeAttachmentPath(this.attachmentId, true);
    const token = refreshCoordinator.getAccessToken();
    if (path == null || token == null) {
      this.onUpdate({
        status: 'error',
        positionSeconds: 0,
        durationSeconds: this.knownDuration,
        errorMessage: token == null ? 'Session expired. Refresh and retry.' : 'Invalid voice attachment.',
      });
      return;
    }

    this.onUpdate({status: 'loading', positionSeconds: 0, durationSeconds: this.knownDuration});
    try {
      const response = await fetch(`${getApiBase()}${path}`, {
        method: 'GET',
        credentials: 'omit',
        headers: {Authorization: `Bearer ${token}`},
      });
      if (!response.ok) {
        this.onUpdate({
          status: 'error',
          positionSeconds: 0,
          durationSeconds: this.knownDuration,
          errorMessage: response.status === 403 ? 'You do not have access to play this clip.' : 'Could not load audio.',
        });
        return;
      }
      const blob = await response.blob();
      if (this.disposed) {
        return;
      }
      const urlApi = getWebUrlApi();
      const AudioCtor = getWebAudioConstructor();
      if (urlApi?.createObjectURL == null || AudioCtor == null) {
        this.onUpdate({
          status: 'unavailable',
          positionSeconds: 0,
          durationSeconds: this.knownDuration,
          errorMessage: 'Audio playback is unavailable in environment.',
        });
        return;
      }
      const url = urlApi.createObjectURL(blob);
      this.objectUrl = url;
      const el = new AudioCtor(url);
      this.audio = el;
      el.ontimeupdate = () => this.emit(el.paused ? 'paused' : 'playing');
      el.onloadedmetadata = () => this.emit(el.paused ? 'paused' : 'playing');
      el.onended = () => {
        el.currentTime = 0;
        this.onUpdate({status: 'idle', positionSeconds: 0, durationSeconds: this.currentDuration()});
      };
      el.onerror = () => {
        this.onUpdate({
          status: 'error',
          positionSeconds: 0,
          durationSeconds: this.knownDuration,
          errorMessage: 'Could not decode voice clip.',
        });
      };
      await el.play();
      this.emit('playing');
    } catch {
      if (!this.disposed) {
        this.onUpdate({
          status: 'error',
          positionSeconds: 0,
          durationSeconds: this.knownDuration,
          errorMessage: 'Audio could not be streamed. Check connection.',
        });
      }
    }
  }

  async pause(): Promise<void> {
    if (this.audio != null) {
      this.audio.pause();
      this.emit('paused');
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.audio != null) {
      this.audio.pause();
      this.audio.ontimeupdate = null;
      this.audio.onloadedmetadata = null;
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio = null;
    }
    const urlApi = getWebUrlApi();
    if (this.objectUrl != null && urlApi?.revokeObjectURL != null) {
      urlApi.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }

  private currentDuration(): number {
    const raw = this.audio?.duration;
    if (raw != null && Number.isFinite(raw) && raw > 0) {
      return Math.round(raw);
    }
    return this.knownDuration;
  }

  private emit(status: 'playing' | 'paused'): void {
    if (this.disposed) {
      return;
    }
    this.onUpdate({
      status,
      positionSeconds: Math.floor(this.audio?.currentTime ?? 0),
      durationSeconds: this.currentDuration(),
    });
  }
}

const defaultAdapter: AudioPlayerAdapter = {
  isSupported: () => {
    if (Platform.OS === 'web') {
      return getWebAudioConstructor() != null && getWebUrlApi()?.createObjectURL != null;
    }
    return findNativePlayer() != null;
  },
  createSession: (attachmentId, knownDurationSeconds, onUpdate) => {
    const known = knownDurationSeconds ?? 0;
    if (Platform.OS === 'web' && getWebAudioConstructor() != null && getWebUrlApi()?.createObjectURL != null) {
      return new WebAudioPlayerSession(attachmentId, known, onUpdate);
    }
    const nativePlayer = findNativePlayer();
    if (nativePlayer != null) {
      let unsubscribeEvents: (() => void) | null = null;
      let disposed = false;
      const cleanupEvents = (): void => {
        unsubscribeEvents?.();
        unsubscribeEvents = null;
      };
      return {
        play: async () => {
          const path = safeAttachmentPath(attachmentId, true);
          const token = refreshCoordinator.getAccessToken();
          if (path == null || token == null) {
            onUpdate({status: 'error', positionSeconds: 0, durationSeconds: known, errorMessage: 'Session expired.'});
            return;
          }
          if (unsubscribeEvents == null) {
            unsubscribeEvents = subscribeNativeEvent<{
              status?: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
              positionSeconds?: number;
              durationSeconds?: number;
              errorMessage?: string;
            }>(nativePlayer, 'AtmpAudioPlayerEvent', ev => {
              if (disposed || ev == null) {
                return;
              }
              onUpdate({
                status: ev.status ?? 'playing',
                positionSeconds: Math.max(0, Math.floor(ev.positionSeconds ?? 0)),
                durationSeconds: Math.max(known, Math.floor(ev.durationSeconds ?? known)),
                ...(ev.errorMessage != null ? {errorMessage: ev.errorMessage} : {}),
              });
            });
          }
          onUpdate({status: 'loading', positionSeconds: 0, durationSeconds: known});
          try {
            await nativePlayer.play(`${getApiBase()}${path}`, `Bearer ${token}`);
            if (!disposed) {
              onUpdate({status: 'playing', positionSeconds: 0, durationSeconds: known});
            }
          } catch (err: unknown) {
            cleanupEvents();
            if (!disposed) {
              onUpdate({
                status: 'error',
                positionSeconds: 0,
                durationSeconds: known,
                errorMessage: err instanceof Error ? err.message : 'Could not stream native audio clip.',
              });
            }
          }
        },
        pause: async () => {
          await nativePlayer.pause();
          onUpdate({status: 'paused', positionSeconds: 0, durationSeconds: known});
        },
        dispose: () => {
          disposed = true;
          cleanupEvents();
          void nativePlayer.stop().catch(() => undefined);
        },
      };
    }
    return {
      play: async () => {
        onUpdate({
          status: 'unavailable',
          positionSeconds: 0,
          durationSeconds: known,
          errorMessage: 'Native audio playback requires the native audio module.',
        });
      },
      pause: async () => undefined,
      dispose: () => undefined,
    };
  },
};

let activePlayer: AudioPlayerAdapter = defaultAdapter;

export function setAudioPlayerAdapter(adapter: AudioPlayerAdapter): void {
  activePlayer = adapter;
}

export function resetAudioPlayerAdapter(): void {
  activePlayer = defaultAdapter;
}

export function getAudioPlayer(): AudioPlayerAdapter {
  return activePlayer;
}
