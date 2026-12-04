/**
 * Authorised task-attachment preview (repo unit 10).
 *
 * GET /attachments/{id}/download[?inline=1] streams the file after the server
 * re-checks task.read and project access (tasks.service.ts
 * getTaskAttachmentForDownload). Rules here:
 *  - The path is built from the attachment id the app already holds, never
 *    from a server-supplied URL; ids are checked against a strict pattern so a
 *    crafted id cannot add path segments or a query.
 *  - The in-memory access token is sent only to the configured API origin.
 *  - The response content type must equal the attachment's recorded type.
 *  - Nothing is written to disk. Images are shown by <Image> with the auth
 *    header; small text files are read into memory with a size cap. Other
 *    types need a native file module (react-native-blob-util, PROPOSED,
 *    MOB9-002) and are refused with a clear message.
 */

import {apiPaths, getApiBase} from '../../config/api';
import {TEXT_PREVIEW_MAX_BYTES, responseTypeMatches} from '../../features/tasks/collab/uploadRules';
import {refreshCoordinator} from '../../session';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function safeAttachmentPath(attachmentId: string, inline: boolean): string | null {
  if (!ID_RE.test(attachmentId)) {
    return null;
  }
  return `${apiPaths.attachmentDownload(attachmentId)}${inline ? '?inline=1' : ''}`;
}

export type ImageSourceResult =
  | {ok: true; source: {uri: string; headers: Record<string, string>}}
  | {ok: false; message: string};

/** An <Image> source for a validated relative path. Re-request it on each render cycle: tokens are short-lived. */
export function secureImageSource(path: string | null): ImageSourceResult {
  if (path == null) {
    return {ok: false, message: 'This file reference is not valid.'};
  }
  const token = refreshCoordinator.getAccessToken();
  if (token == null) {
    return {ok: false, message: 'Your session needs to be refreshed. Try again.'};
  }
  return {ok: true, source: {uri: `${getApiBase()}${path}`, headers: {Authorization: `Bearer ${token}`}}};
}

export function attachmentImageSource(attachmentId: string): ImageSourceResult {
  return secureImageSource(safeAttachmentPath(attachmentId, true));
}

/** Repo unit 12: project file download path, built from validated ids only. */
export function safeProjectFilePath(projectId: string, fileId: string): string | null {
  if (!ID_RE.test(projectId) || !ID_RE.test(fileId)) {
    return null;
  }
  return apiPaths.projectFileDownload(projectId, fileId);
}

export type TextPreviewResult =
  | {ok: true; text: string}
  | {ok: false; reason: 'expired' | 'denied' | 'offline' | 'too_large' | 'wrong_type' | 'failed' | 'invalid'; message: string};

/** Reads a small text file through a validated path; the response type must equal the expected type. */
export async function fetchSecureText(path: string | null, expectedMime: string, fetchImpl: typeof fetch = fetch): Promise<TextPreviewResult> {
  if (path == null) {
    return {ok: false, reason: 'invalid', message: 'This file reference is not valid.'};
  }
  const token = refreshCoordinator.getAccessToken();
  if (token == null) {
    return {ok: false, reason: 'expired', message: 'Your session needs to be refreshed. Try again.'};
  }
  let response: Response;
  try {
    response = await fetchImpl(`${getApiBase()}${path}`, {method: 'GET', credentials: 'omit', headers: {Authorization: `Bearer ${token}`}});
  } catch {
    return {ok: false, reason: 'offline', message: 'You are offline. Previews need a connection.'};
  }
  if (response.status === 401) {
    return {ok: false, reason: 'expired', message: 'Your session needs to be refreshed. Try again.'};
  }
  if (response.status === 403 || response.status === 404) {
    return {ok: false, reason: 'denied', message: 'You can no longer open this file.'};
  }
  if (!response.ok) {
    return {ok: false, reason: 'failed', message: 'The file could not be opened. Try again.'};
  }
  if (!responseTypeMatches(expectedMime, response.headers.get('content-type'))) {
    return {ok: false, reason: 'wrong_type', message: 'The server sent an unexpected file type.'};
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > TEXT_PREVIEW_MAX_BYTES) {
    return {ok: false, reason: 'too_large', message: 'This file is too large to preview on the phone.'};
  }
  const text = await response.text();
  if (text.length > TEXT_PREVIEW_MAX_BYTES) {
    return {ok: false, reason: 'too_large', message: 'This file is too large to preview on the phone.'};
  }
  return {ok: true, text};
}

export async function fetchAttachmentText(attachmentId: string, expectedMime: string, fetchImpl: typeof fetch = fetch): Promise<TextPreviewResult> {
  return fetchSecureText(safeAttachmentPath(attachmentId, true), expectedMime, fetchImpl);
}
