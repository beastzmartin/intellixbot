/**
 * Native audio recording & file-picking boundary.
 *
 * No unapproved third-party audio native dependencies are bundled in this repo
 * without native project setup. This module defines the strict adapter contract
 * and bridges to an optional native module (`NativeModules.AtmpAudioRecorder`)
 * or test/device adapter, failing closed with `AUDIO_RECORDER_UNAVAILABLE`
 * instead of synthesizing fake microphone recordings.
 */

import {getFilePicker} from '../files/filePicker';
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

/**
 * Picks an audio file. No Android or iOS native module implements `AtmpAudioRecorder.pickAudioFile`, so the
 * picker used to fail on every device. It now uses the installed `@react-native-documents/picker`
 * (DEC-132) filtered to audio, and keeps the native method as a first choice if a build adds one.
 * Duration is unknown until the server reads the file (it enforces the limit), so it is reported as 0.
 */
const defaultPickerAdapter: AudioFilePickerAdapter = {
  isAvailable: () => typeof getNativeAudioModule()?.pickAudioFile === 'function' || getFilePicker().isAvailable(),
  async pickAudioFile(): Promise<RecordedAudioPayload | null> {
    const mod = getNativeAudioModule();
    if (typeof mod?.pickAudioFile === 'function') {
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
    }
    const picker = getFilePicker();
    if (!picker.isAvailable()) {
      throw new Error('AUDIO_PICKER_UNAVAILABLE: Picking audio files is not available in this build.');
    }
    const picked = await picker.pickFile({kind: 'audio'});
    if (picked == null) {
      return null;
    }
    const ext = picked.name.includes('.') ? picked.name.split('.').pop()?.toLowerCase() ?? '' : '';
    const isAudioMime = picked.mimeType.toLowerCase().startsWith('audio/');
    if (!isAudioMime && !(SUPPORTED_AUDIO_EXTENSIONS as ReadonlyArray<string>).includes(ext)) {
      throw new Error(`Choose an audio file (${SUPPORTED_AUDIO_EXTENSIONS.join(', ')}).`);
    }
    return {
      uri: picked.uri,
      fileName: picked.name,
      mimeType: isAudioMime ? picked.mimeType : audioMimeForExtension(ext),
      sizeBytes: picked.sizeBytes,
      durationSeconds: 0,
    };
  },
};

function audioMimeForExtension(ext: string): string {
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
    case 'mp4':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'wav':
      return 'audio/wav';
    case 'flac':
      return 'audio/flac';
    case 'ogg':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    default:
      return 'application/octet-stream';
  }
}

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
