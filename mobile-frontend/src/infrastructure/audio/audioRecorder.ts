/**
 * Native audio recording & file-picking boundary.
 *
 * No unapproved third-party audio native dependencies are bundled in this repo
 * without native project setup. This module defines the strict adapter contract
 * and bridges to an optional native module (`NativeModules.AtmpAudioRecorder`)
 * or test/device adapter, failing closed with `AUDIO_RECORDER_UNAVAILABLE`
 * instead of synthesizing fake microphone recordings.
 */

import {NativeModules} from 'react-native';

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
  const mod = (NativeModules as Record<string, unknown>).AtmpAudioRecorder;
  if (typeof mod === 'object' && mod !== null) {
    return mod as NativeAudioModuleShape;
  }
  return null;
}

const defaultRecorderAdapter: AudioRecorderAdapter = {
  isAvailable: () => typeof getNativeAudioModule()?.startRecording === 'function',
  async startRecording(): Promise<void> {
    const mod = getNativeAudioModule();
    if (typeof mod?.startRecording !== 'function') {
      throw new Error('AUDIO_RECORDER_UNAVAILABLE: Native microphone recording requires native audio module linking.');
    }
    await mod.startRecording();
  },
  async pauseRecording(): Promise<void> {
    const mod = getNativeAudioModule();
    if (typeof mod?.pauseRecording === 'function') {
      await mod.pauseRecording();
    }
  },
  async resumeRecording(): Promise<void> {
    const mod = getNativeAudioModule();
    if (typeof mod?.resumeRecording === 'function') {
      await mod.resumeRecording();
    }
  },
  async stopRecording(): Promise<RecordedAudioPayload> {
    const mod = getNativeAudioModule();
    if (typeof mod?.stopRecording !== 'function') {
      throw new Error('AUDIO_RECORDER_UNAVAILABLE: Native microphone recording requires native audio module linking.');
    }
    return mod.stopRecording();
  },
  async cancelRecording(): Promise<void> {
    const mod = getNativeAudioModule();
    if (typeof mod?.cancelRecording === 'function') {
      await mod.cancelRecording();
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
    return mod.pickAudioFile();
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
