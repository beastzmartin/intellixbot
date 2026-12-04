/**
 * Device file picking (repo unit 10, task attachments).
 *
 * No document/image picker library is approved for this app yet
 * (`.ai/DECISIONS.md` DEC-132, PROPOSED). This adapter looks for a native
 * module `AtmpDocumentPicker.pickDocument()` and FAILS CLOSED with
 * `FILE_PICKER_UNAVAILABLE` when it is not linked. Screens check
 * `isAvailable()` first and keep every other file action (linking an existing
 * stored file, preview, remove) usable without it.
 *
 * The adapter returns a file reference only (uri, name, type, size). Bytes are
 * never read into JS or written anywhere by the app; the multipart upload
 * streams from the uri.
 */

import {NativeModules} from 'react-native';

export interface PickedFile {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface FilePickerAdapter {
  isAvailable(): boolean;
  /** Resolves null when the person cancels. Throws FILE_PICKER_UNAVAILABLE when not linked. */
  pickFile(): Promise<PickedFile | null>;
}

export const FILE_PICKER_UNAVAILABLE = 'FILE_PICKER_UNAVAILABLE';

interface NativePickerShape {
  pickDocument?: () => Promise<unknown>;
}

function nativeModule(): NativePickerShape | null {
  const mod = (NativeModules as Record<string, unknown>).AtmpDocumentPicker;
  return typeof mod === 'object' && mod !== null ? (mod as NativePickerShape) : null;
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
  isAvailable: () => typeof nativeModule()?.pickDocument === 'function',
  async pickFile(): Promise<PickedFile | null> {
    const mod = nativeModule();
    if (typeof mod?.pickDocument !== 'function') {
      throw new Error(`${FILE_PICKER_UNAVAILABLE}: picking files from the device needs a native document picker (pending approval).`);
    }
    return normalisePickedFile(await mod.pickDocument());
  },
};

let active: FilePickerAdapter = nativeAdapter;

export function getFilePicker(): FilePickerAdapter {
  return active;
}

/** Test seam (and the hook for the approved native module once it exists). */
export function setFilePickerAdapter(adapter: FilePickerAdapter | null): void {
  active = adapter ?? nativeAdapter;
}

/**
 * Reads a picked file as base64 for JSON uploads (project files take
 * `contentBase64`, repo unit 12). Uses fetch(uri) + FileReader, which React
 * Native supports for local uris; refuses anything over `maxBytes` before
 * reading. Fails with a clear message instead of guessing.
 */
export async function readPickedFileBase64(file: PickedFile, maxBytes: number, fetchImpl: typeof fetch = fetch): Promise<{ok: true; base64: string} | {ok: false; message: string}> {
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
    return {ok: false, message: 'The file could not be read on this device.'};
  }
}
