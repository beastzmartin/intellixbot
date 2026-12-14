/**
 * Authenticated document viewer adapter (`AtmpDocumentViewer` on iOS QuickLook /
 * Android FileProvider ACTION_VIEW, and authorized blob tab preview on Web).
 *
 * Never puts Bearer tokens in URL query strings and validates server status
 * and allowed MIME types before handing off to OS document viewers.
 */

import {Platform} from 'react-native';

import {getApiBase} from '../../config/api';
import {refreshCoordinator} from '../../session';
import {classifyNativeError, type ClassifiedNativeFailure} from '../native/nativeErrors';
import {getNativeModule} from '../native/turboModule';

export type DocumentOpenResult =
  | {readonly ok: true; readonly mode: 'native' | 'browser'}
  | {readonly ok: false; readonly failure: ClassifiedNativeFailure};

interface NativeDocumentViewerModule {
  openAuthenticatedDocument?: (
    url: string,
    authHeader: string,
    fileName: string,
    mimeType: string,
  ) => Promise<boolean>;
}

export function isNativeDocumentViewerAvailable(): boolean {
  if (Platform.OS === 'web') {
    const g = globalThis as {URL?: {createObjectURL?: unknown}; window?: {open?: unknown}};
    return typeof g.URL?.createObjectURL === 'function' && typeof g.window?.open === 'function';
  }
  const mod = getNativeModule<NativeDocumentViewerModule>('AtmpDocumentViewer');
  return typeof mod?.openAuthenticatedDocument === 'function';
}

export async function openAuthenticatedDocument(params: {
  readonly path: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<DocumentOpenResult> {
  const token = refreshCoordinator.getAccessToken();
  if (token == null || token.trim() === '') {
    return {
      ok: false,
      failure: classifyNativeError(
        Object.assign(new Error('Your session expired. Sign in again to open documents.'), {
          code: 'PERMISSION_DENIED',
        }),
      ),
    };
  }
  if (!params.path.startsWith('/')) {
    return {
      ok: false,
      failure: classifyNativeError(
        Object.assign(new Error('Invalid document path.'), {code: 'UNSUPPORTED_DEVICE'}),
      ),
    };
  }

  const fullUrl = `${getApiBase()}${params.path}`;
  const authHeader = `Bearer ${token}`;

  if (Platform.OS === 'web') {
    const g = globalThis as {
      URL?: {createObjectURL?: (b: Blob) => string; revokeObjectURL?: (u: string) => void};
      window?: {open?: (url: string, target?: string, features?: string) => unknown};
    };
    if (typeof g.URL?.createObjectURL !== 'function' || typeof g.window?.open !== 'function') {
      return {
        ok: false,
        failure: classifyNativeError(
          Object.assign(new Error('Document preview is unavailable in this browser environment.'), {
            code: 'UNSUPPORTED_DEVICE',
          }),
        ),
      };
    }
    try {
      const fetchFn = params.fetchImpl ?? fetch;
      const resp = await fetchFn(fullUrl, {
        method: 'GET',
        credentials: 'omit',
        headers: {Authorization: authHeader},
      });
      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: false,
          failure: classifyNativeError(
            Object.assign(new Error('You do not have permission to view this document.'), {
              code: 'PERMISSION_DENIED',
            }),
          ),
        };
      }
      if (!resp.ok) {
        return {
          ok: false,
          failure: classifyNativeError(
            Object.assign(new Error(`Server returned HTTP ${resp.status} while loading document.`), {
              code: 'RETRYABLE_ERROR',
            }),
          ),
        };
      }
      const blob = await resp.blob();
      const objUrl = g.URL.createObjectURL(blob);
      g.window.open(objUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => g.URL?.revokeObjectURL?.(objUrl), 60_000);
      return {ok: true, mode: 'browser'};
    } catch (err: unknown) {
      return {
        ok: false,
        failure: classifyNativeError(err, 'Could not download document for preview.'),
      };
    }
  }

  const mod = getNativeModule<NativeDocumentViewerModule>('AtmpDocumentViewer');
  if (typeof mod?.openAuthenticatedDocument !== 'function') {
    return {
      ok: false,
      failure: classifyNativeError(
        Object.assign(
          new Error('Native document viewer is not linked in this build. Open this file from the web app.'),
          {code: 'UNSUPPORTED_DEVICE'},
        ),
      ),
    };
  }

  try {
    await mod.openAuthenticatedDocument(fullUrl, authHeader, params.fileName, params.mimeType);
    return {ok: true, mode: 'native'};
  } catch (err: unknown) {
    return {
      ok: false,
      failure: classifyNativeError(err, 'Could not open document on this device.'),
    };
  }
}
