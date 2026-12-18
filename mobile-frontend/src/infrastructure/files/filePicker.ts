/**
 * Device file picking backed by `@react-native-documents/picker` (DEC-132).
 *
 * Checks whether the `RNDocumentPicker` TurboModule (or custom `AtmpDocumentPicker`,
 * or browser file input on Web) is linked before opening the picker, and FAILS
 * CLOSED with `FILE_PICKER_UNAVAILABLE` in environments without native linking
 * (such as unlinked shells or default Node Jest tests). Screens check
 * `isAvailable()` first and keep asset-ID linking usable without it.
 *
 * The adapter returns a file reference only (`uri`, `name`, `mimeType`,
 * `sizeBytes`). Bytes are streamed from the `uri` at upload time.
 */

import type {pick as LibPickFn} from '@react-native-documents/picker';
import {NativeModules, Platform} from 'react-native';

import {classifyNativeError} from '../native/nativeErrors';
import {getNativeModule, getTurboModule} from '../native/turboModule';

export interface PickedFile {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface FilePickerAdapter {
  isAvailable(): boolean;
  /** Resolves null when the person cancels. Throws FILE_PICKER_UNAVAILABLE when not linked. */
  pickFile(options?: PickFileOptions): Promise<PickedFile | null>;
}

export const FILE_PICKER_UNAVAILABLE = 'FILE_PICKER_UNAVAILABLE';

export interface PickFileOptions {
  /** Narrows the system picker; the caller still validates what comes back. */
  readonly kind?: 'any' | 'audio' | 'receipt';
}

interface NativePickerShape {
  pickDocument?: (mimeTypes?: string[]) => Promise<unknown>;
}

interface DocumentPickerModuleShape {
  pick: typeof LibPickFn;
  types?: {audio?: string; allFiles?: string; images?: string; pdf?: string};
  errorCodes: {OPERATION_CANCELED: string};
  isErrorWithCode: (err: unknown) => err is {code: string};
}

function legacyNativeModule(): NativePickerShape | null {
  return getNativeModule<NativePickerShape>('AtmpDocumentPicker');
}

function hasDocumentPickerRuntime(): boolean {
  if (Platform.OS === 'web') {
    return (globalThis as {document?: unknown}).document != null;
  }
  const hasTurbo = getTurboModule('RNDocumentPicker') != null;
  const hasNative = (NativeModules as Record<string, unknown>).RNDocumentPicker != null;
  return hasTurbo || hasNative;
}

function loadDocumentPickerModule(): DocumentPickerModuleShape | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-documents/picker') as Partial<DocumentPickerModuleShape>;
    if (typeof mod?.pick === 'function' && typeof mod?.isErrorWithCode === 'function' && mod.errorCodes != null) {
      return mod as DocumentPickerModuleShape;
    }
    return null;
  } catch {
    return null;
  }
}

/** Accepts only a well-formed native answer; anything else is treated as no file. */
export function normalisePickedFile(raw: unknown): PickedFile | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const uri = typeof r.uri === 'string' ? r.uri : null;
  const name = typeof r.name === 'string' ? r.name : typeof r.fileName === 'string' ? r.fileName : null;
  const mimeType = typeof r.mimeType === 'string' ? r.mimeType : typeof r.type === 'string' ? r.type : null;
  const size = typeof r.size === 'number' ? r.size : typeof r.sizeBytes === 'number' ? r.sizeBytes : null;
  if (uri == null || uri === '' || name == null || name === '' || size == null || !Number.isFinite(size)) {
    return null;
  }
  return {uri, name, mimeType: mimeType ?? 'application/octet-stream', sizeBytes: size};
}

const nativeAdapter: FilePickerAdapter = {
  isAvailable: () => hasDocumentPickerRuntime() || typeof legacyNativeModule()?.pickDocument === 'function',
  async pickFile(options?: PickFileOptions): Promise<PickedFile | null> {
    const audioOnly = options?.kind === 'audio';
    if (hasDocumentPickerRuntime()) {
      const lib = loadDocumentPickerModule();
      if (lib == null) {
        throw new Error(`${FILE_PICKER_UNAVAILABLE}: document picker module failed to load.`);
      }
      try {
        const audioType = lib.types?.audio;
        const receiptTypes = [lib.types?.images, lib.types?.pdf].filter((t): t is string => t != null);
        const picked = await lib.pick(
          audioOnly && audioType != null
            ? {allowMultiSelection: false, type: [audioType]}
            : options?.kind === 'receipt' && receiptTypes.length > 0
              ? {allowMultiSelection: false, type: receiptTypes}
              : {allowMultiSelection: false},
        );
        const first = Array.isArray(picked) ? picked[0] : picked;
        return normalisePickedFile(first ?? null);
      } catch (err) {
        if (lib.isErrorWithCode(err) && err.code === lib.errorCodes.OPERATION_CANCELED) {
          return null;
        }
        throw err;
      }
    }
    const legacy = legacyNativeModule();
    if (typeof legacy?.pickDocument === 'function') {
      try {
        return normalisePickedFile(await legacy.pickDocument(audioOnly ? ['audio/*'] : options?.kind === 'receipt' ? ['image/*', 'application/pdf'] : ['*/*']));
      } catch (err) {
        const classified = classifyNativeError(err, 'Unable to open file picker.');
        if (classified.kind === 'cancelled') {
          return null;
        }
        throw Object.assign(new Error(classified.message), {code: classified.code});
      }
    }
    throw new Error(`${FILE_PICKER_UNAVAILABLE}: picking files from the device needs a linked document picker.`);
  },
};

let active: FilePickerAdapter = nativeAdapter;

export function getFilePicker(): FilePickerAdapter {
  return active;
}

/** Test seam (and the hook for overrides in tests). */
export function setFilePickerAdapter(adapter: FilePickerAdapter | null): void {
  active = adapter ?? nativeAdapter;
}

/**
 * Reads a picked file as base64 for JSON uploads (project files take
 * `contentBase64`, repo unit 12). Uses fetch(uri) + FileReader, which React
 * Native supports for local uris; refuses anything over `maxBytes` before
 * reading. Fails with a clear message instead of guessing.
 */
export async function readPickedFileBase64(
  file: PickedFile,
  maxBytes: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ok: true; base64: string} | {ok: false; message: string}> {
  if (file.sizeBytes > maxBytes) {
    return {ok: false, message: 'This file is too large to upload from the phone.'};
  }
  try {
    const blob = await (await fetchImpl(file.uri)).blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read failed'));
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.readAsDataURL(blob);
    });
    const comma = dataUrl.indexOf(',');
    const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : '';
    return base64 === '' ? {ok: false, message: 'The file could not be read.'} : {ok: true, base64};
  } catch {
    return {ok: false, message: 'The file could not be read from the device.'};
  }
}
