/**
 * Authenticated report downloads (Part 9).
 *
 * The backend issues a short-lived, person-bound link
 * (POST /workspaces/{w}/generated-reports/{id}/download-link →
 * `{url: "/workspaces/{w}/generated-reports/{id}/download?token=…", fileName, expiresAt}`)
 * and re-checks the session and every permission when the link is used.
 *
 * Rules enforced here:
 *  - The returned `url` must be a RELATIVE path for exactly this workspace and
 *    report; absolute URLs, other hosts, `..` and odd token characters are
 *    refused, so credentials are only ever sent to the configured API origin
 *    (the same origin certificate pinning protects).
 *  - The response content type must match the report's format.
 *  - Size is capped; nothing is written to disk, so there are no temporary
 *    files to clean up.
 *
 * Binary formats (PDF, XLSX) need a native file-system/share module to save or
 * preview a file. None is approved for this app yet (`react-native-blob-util`
 * is PROPOSED, see KNOWN_ISSUES MOB9-002), so only CSV is shared, as text,
 * through the system share sheet.
 */

import {Share} from 'react-native';

import {getApiBase} from '../../config/api';
import {refreshCoordinator} from '../../session';

export type ReportFormat = 'CSV' | 'XLSX' | 'PDF';

export const MAX_SHARE_BYTES = 512 * 1024;

const EXPECTED_TYPES: Record<ReportFormat, ReadonlyArray<string>> = {
  CSV: ['text/csv', 'application/csv', 'text/plain'],
  XLSX: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  PDF: ['application/pdf'],
};

const TOKEN_RE = /^[A-Za-z0-9_\-.]{16,4096}$/;

/** Only CSV can leave the app today; see the module note. */
export function canShareFormat(format: string): format is 'CSV' {
  return format === 'CSV';
}

/**
 * Accepts only `/workspaces/{workspaceId}/generated-reports/{reportId}/download?token=…`
 * for the given ids. Returns the safe relative path or null.
 */
export function validateReportDownloadPath(url: unknown, workspaceId: string, reportId: string): string | null {
  if (typeof url !== 'string' || url.length > 5000) {
    return null;
  }
  if (!url.startsWith('/') || url.startsWith('//') || url.includes('..') || url.includes('\\') || url.includes('#')) {
    return null;
  }
  const [pathPart, query, ...rest] = url.split('?');
  if (rest.length > 0 || query == null) {
    return null;
  }
  const expected = `/workspaces/${encodeURIComponent(workspaceId)}/generated-reports/${encodeURIComponent(reportId)}/download`;
  if (pathPart !== expected && pathPart !== `/workspaces/${workspaceId}/generated-reports/${reportId}/download`) {
    return null;
  }
  const params = query.split('&');
  const only = params[0];
  if (params.length !== 1 || only == null || !only.startsWith('token=')) {
    return null;
  }
  const token = only.slice('token='.length);
  if (!TOKEN_RE.test(token)) {
    return null;
  }
  return `${expected}?token=${token}`;
}

export function contentTypeMatches(format: ReportFormat, contentType: string | null): boolean {
  if (contentType == null) {
    return false;
  }
  const base = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  return EXPECTED_TYPES[format].includes(base);
}

export type DownloadTextResult =
  | {ok: true; text: string}
  | {ok: false; reason: 'expired' | 'denied' | 'offline' | 'too_large' | 'wrong_type' | 'failed'; message: string};

/**
 * Fetches a CSV report through a validated download path with the in-memory
 * access token. The caller obtains the path from the download-link request
 * just before (that request goes through the refresh coordinator).
 */
export async function fetchReportCsv(safePath: string, fetchImpl: typeof fetch = fetch): Promise<DownloadTextResult> {
  const token = refreshCoordinator.getAccessToken();
  if (token == null) {
    return {ok: false, reason: 'expired', message: 'Your session needs to be refreshed. Try again.'};
  }
  let response: Response;
  try {
    response = await fetchImpl(`${getApiBase()}${safePath}`, {
      method: 'GET',
      credentials: 'omit',
      headers: {Authorization: `Bearer ${token}`, Accept: 'text/csv'},
    });
  } catch {
    return {ok: false, reason: 'offline', message: 'You are offline. Downloads need a connection.'};
  }
  if (response.status === 401 || response.status === 410) {
    return {ok: false, reason: 'expired', message: 'The download link expired. Try again for a new one.'};
  }
  if (response.status === 403 || response.status === 404) {
    return {ok: false, reason: 'denied', message: 'You can no longer download this report.'};
  }
  if (!response.ok) {
    return {ok: false, reason: 'failed', message: 'The download failed. Try again.'};
  }
  if (!contentTypeMatches('CSV', response.headers.get('content-type'))) {
    return {ok: false, reason: 'wrong_type', message: 'The server sent an unexpected file type.'};
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > MAX_SHARE_BYTES) {
    return {ok: false, reason: 'too_large', message: 'This file is too large to share from the phone.'};
  }
  const text = await response.text();
  if (text.length > MAX_SHARE_BYTES) {
    return {ok: false, reason: 'too_large', message: 'This file is too large to share from the phone.'};
  }
  return {ok: true, text};
}

/** Opens the system share sheet with the CSV content. */
export async function shareCsv(fileName: string, text: string): Promise<void> {
  await Share.share({title: fileName, message: text});
}
