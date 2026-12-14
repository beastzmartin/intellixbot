/**
 * Native audio recording & file-picking boundary.
 *
 * No unapproved third-party audio native dependencies are bundled in this repo
 * without native project setup. This module defines the strict adapter contract
 * and bridges to an optional native module (`NativeModules.AtmpAudioRecorder`)
 * or test/device adapter, failing closed with `AUDIO_RECORDER_UNAVAILABLE`
 * instead of synthesizing fake microphone recordings.
 */

import {classifyNativeError} from '../native/nativeErrors';
import {getNativeModule} from '../native/turboModule';

export interface RecordedAudioPayload {
  readonly uri?: string | undefined;
  readonly base64?: string | undefined;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly durationSeconds: number;
}

export interface AudioRecorderAdapter {
  isAvailable(): boolean;
  startRecording(): Promise<void>;
  pauseRecording(): Promise<void>;
  resumeRecording(): Promise<void>;
  stopRecording(): Promise<RecordedAudioPayload>;
  cancelRecording(): Promise<void>;
}

export interface AudioFilePickerAdapter {
  isAvailable(): boolean;
  pickAudioFile(): Promise<RecordedAudioPayload | null>;
}

interface NativeAudioModuleShape {
  startRecording?: () => Promise<void>;
  pauseRecording?: () => Promise<void>;
  resumeRecording?: () => Promise<void>;
  stopRecording?: () => Promise<RecordedAudioPayload>;
  cancelRecording?: () => Promise<void>;
  pickAudioFile?: () => Promise<RecordedAudioPayload | null>;
}

function getNativeAudioModule(): NativeAudioModuleShape | null {
  return getNativeModule<NativeAudioModuleShape>('AtmpAudioRecorder');
}

function wrapNativeAudioError(err: unknown, fallback: string): Error {
  const classified = classifyNativeError(err, fallback);
  return Object.assign(new Error(classified.message), {
    code: classified.code,
    failureKind: classified.kind,
  });
}

const defaultRecorderAdapter: AudioRecorderAdapter = {
  isAvailable: () => typeof getNativeAudioModule()?.startRecording === 'function',
  async startRecording(): Promise<void> {
    const mod = getNativeAudioModule();
    if (typeof mod?.startRecording !== 'function') {
      throw new Error('AUDIO_RECORDER_UNAVAILABLE: Native microphone recording requires native audio module linking.');
    }
    try {
      await mod.startRecording();
    } catch (err) {
      throw wrapNativeAudioError(err, 'Unable to start native microphone recording.');
    }
  },
  async pauseRecording(): Promise<void> {
    const mod = getNativeAudioModule();
    if (typeof mod?.pauseRecording === 'function') {
      try {
        await mod.pauseRecording();
      } catch (err) {
        throw wrapNativeAudioError(err, 'Unable to pause microphone recording.');
      }
    }
  },
  async resumeRecording(): Promise<void> {
    const mod = getNativeAudioModule();
    if (typeof mod?.resumeRecording === 'function') {
      try {
        await mod.resumeRecording();
      } catch (err) {
        throw wrapNativeAudioError(err, 'Unable to resume microphone recording.');
      }
    }
  },
  async stopRecording(): Promise<RecordedAudioPayload> {
    const mod = getNativeAudioModule();
    if (typeof mod?.stopRecording !== 'function') {
      throw new Error('AUDIO_RECORDER_UNAVAILABLE: Native microphone recording requires native audio module linking.');
    }
    try {
      return await mod.stopRecording();
    } catch (err) {
      throw wrapNativeAudioError(err, 'Unable to finalize microphone recording.');
    }
  },
  async cancelRecording(): Promise<void> {
    const mod = getNativeAudioModule();
    if (typeof mod?.cancelRecording === 'function') {
      await mod.cancelRecording().catch(() => undefined);
    }
  },
};

const defaultPickerAdapter: AudioFilePickerAdapter = {
  isAvailable: () => typeof getNativeAudioModule()?.pickAudioFile === 'function',
  async pickAudioFile(): Promise<RecordedAudioPayload | null> {
    const mod = getNativeAudioModule();
    if (typeof mod?.pickAudioFile !== 'function') {
      throw new Error('AUDIO_PICKER_UNAVAILABLE: Native audio file picker requires native document picker linking.');
    }
    try {
      return await mod.pickAudioFile();
    } catch (err) {
      const classified = classifyNativeError(err, 'Unable to pick audio file.');
      if (classified.kind === 'cancelled') {
        return null;
      }
      throw Object.assign(new Error(classified.message), {
        code: classified.code,
        failureKind: classified.kind,
      });
    }
  },
};

let activeRecorder: AudioRecorderAdapter = defaultRecorderAdapter;
let activePicker: AudioFilePickerAdapter = defaultPickerAdapter;

export function setAudioRecorderAdapter(adapter: AudioRecorderAdapter): void {
  activeRecorder = adapter;
}

export function setAudioFilePickerAdapter(adapter: AudioFilePickerAdapter): void {
  activePicker = adapter;
}

export function resetAudioAdapters(): void {
  activeRecorder = defaultRecorderAdapter;
  activePicker = defaultPickerAdapter;
}

export function getAudioRecorder(): AudioRecorderAdapter {
  return activeRecorder;
}

export function getAudioFilePicker(): AudioFilePickerAdapter {
  return activePicker;
}

export const SUPPORTED_AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'm4a', 'mp4', 'ogg', 'webm', 'aac'] as const;

export function validateAudioLimits(
  audio: Pick<RecordedAudioPayload, 'sizeBytes' | 'durationSeconds'>,
  limits: {maxAudioBytes: number; maxAudioSeconds: number},
): string | null {
  if (audio.sizeBytes <= 0) {
    return 'Audio file is empty.';
  }
  if (audio.sizeBytes > limits.maxAudioBytes) {
    const maxMb = Math.round(limits.maxAudioBytes / (1024 * 1024));
    return `Audio exceeds the ${maxMb} MB server limit.`;
  }
  if (audio.durationSeconds > limits.maxAudioSeconds) {
    const maxMins = Math.round(limits.maxAudioSeconds / 60);
    return `Audio exceeds the ${maxMins}-minute server limit.`;
  }
  return null;
}
