import { API_CONFIG } from './config';
import { ApiError, ProblemDetails } from './errors';

export { API_CONFIG };

let accessToken: string | null = null;
let currentClientWorkspaceEpoch = 0;
const workspaceAbortControllers = new Set<AbortController>();

export function setClientWorkspaceEpoch(epoch: number) {
  currentClientWorkspaceEpoch = epoch;
}

export function abortStaleWorkspaceRequests() {
  Array.from(workspaceAbortControllers).forEach((ctrl) => {
    try {
      ctrl.abort();
    } catch { }
  });
  workspaceAbortControllers.clear();
}

function resolveOrigin(rawUrl: string): string | null {
  try {
    const fallbackBase =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'http://localhost';
    return new URL(rawUrl, fallbackBase).origin;
  } catch {
    return null;
  }
}

export function isTrustedApiUrl(endpointOrUrl: string): boolean {
  if (!/^https?:\/\//i.test(endpointOrUrl)) return true;
  const targetOrigin = resolveOrigin(endpointOrUrl);
  const apiOrigin = resolveOrigin(API_CONFIG.baseUrl);
  if (targetOrigin && apiOrigin && targetOrigin === apiOrigin) return true;
  if (
    typeof window !== 'undefined' &&
    window.location?.origin &&
    API_CONFIG.baseUrl.startsWith('/') &&
    targetOrigin === window.location.origin
  ) {
    return true;
  }
  return false;
}

function toApiRelativePath(endpointOrUrl: string): string {
  if (!/^https?:\/\//i.test(endpointOrUrl)) {
    return endpointOrUrl.startsWith('/') ? endpointOrUrl : `/${endpointOrUrl}`;
  }
  try {
    const target = new URL(endpointOrUrl);
    const apiBasePath = new URL(
      API_CONFIG.baseUrl,
      typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost',
    ).pathname.replace(/\/$/, '');
    if (apiBasePath && target.pathname.startsWith(apiBasePath)) {
      return `${target.pathname.slice(apiBasePath.length) || '/'}${target.search}`;
    }
    return `${target.pathname}${target.search}`;
  } catch {
    return endpointOrUrl;
  }
}

function resolveRequestUrl(endpointOrUrl: string): {
  url: string;
  relativeEndpoint: string;
  isTrustedOrigin: boolean;
} {
  if (/^https?:\/\//i.test(endpointOrUrl)) {
    return {
      url: endpointOrUrl,
      relativeEndpoint: toApiRelativePath(endpointOrUrl),
      isTrustedOrigin: isTrustedApiUrl(endpointOrUrl),
    };
  }
  const normalizedPath = endpointOrUrl.startsWith('/') ? endpointOrUrl : `/${endpointOrUrl}`;
  return {
    url: `${API_CONFIG.baseUrl}${normalizedPath}`,
    relativeEndpoint: normalizedPath,
    isTrustedOrigin: true,
  };
}

function isWorkspaceScopedEndpoint(endpoint: string): boolean {
  const normalized = toApiRelativePath(endpoint);
  const path = normalized.split('?')[0];
  return (
    path.startsWith('/workspaces/') ||
    path.startsWith('/projects') ||
    path.startsWith('/folders') ||
    path.startsWith('/teams') ||
    path.startsWith('/departments') ||
    path.startsWith('/tasks') ||
    path.startsWith('/task-lists') ||
    path.startsWith('/task-templates') ||
    path.startsWith('/task-drafts') ||
    path.startsWith('/task-table-preferences') ||
    path.startsWith('/me/tasks') ||
    path.startsWith('/employees') ||
    path.startsWith('/attendance') ||
    path.startsWith('/reports') ||
    path.startsWith('/analytics') ||
    path.startsWith('/workload') ||
    path.startsWith('/ideas') ||
    path.startsWith('/checklists') ||
    path.startsWith('/checklist-items') ||
    path.startsWith('/dependencies') ||
    path.startsWith('/relationships') ||
    path.startsWith('/time-entries') ||
    path.startsWith('/comments') ||
    path.startsWith('/attachments') ||
    path.startsWith('/custom-fields') ||
    path.startsWith('/labels') ||
    path.startsWith('/views') ||
    path.startsWith('/approvals') ||
    path.startsWith('/automations') ||
    path.startsWith('/clients') ||
    path.startsWith('/invitations') ||
    path.startsWith('/notifications') ||
    path.startsWith('/activity') ||
    path.startsWith('/templates') ||
    path.startsWith('/task-settings') ||
    path.startsWith('/dashboards') ||
    path.startsWith('/hr') ||
    path.startsWith('/leave') ||
    path.startsWith('/search') ||
    path.startsWith('/my-tasks') ||
    path.startsWith('/today') ||
    path.startsWith('/upcoming') ||
    path.startsWith('/inbox') ||
    path.startsWith('/calendar')
  );
}

/**
 * The access token lives in memory only. The long-lived refresh token is an HttpOnly cookie the page
 * can never read, so a reload restores the session by asking the server for a new access token.
 */
let accessTokenExpiresAt = 0;

export function setAccessToken(token: string | null, expiresInSeconds = 900) {
  accessToken = token;
  accessTokenExpiresAt = token ? Date.now() + expiresInSeconds * 1000 : 0;
  if (typeof window !== 'undefined') {
    // Remove tokens written by earlier versions of the app
    try {
      localStorage.removeItem('access_token');
    } catch { }
  }
}

export function getAccessToken(): string | null {
  return accessToken;
}

let refreshInFlight: Promise<boolean> | null = null;

/** Exchanges the refresh cookie for a new access token. Serialized across tabs and callers. */
export function refreshAccessToken(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  refreshInFlight =
    refreshInFlight ||
    (async () => {
      const run = async (): Promise<boolean> => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10_000);
        try {
          const res = await fetch(`${API_CONFIG.baseUrl}/auth/refresh`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
            signal: controller.signal,
          });
          if (!res.ok) {
            if (res.status === 401 || res.status === 403) setAccessToken(null);
            return false;
          }
          const body = await res.json();
          const tokens = body?.data?.tokens;
          if (!tokens?.accessToken) return false;
          setAccessToken(tokens.accessToken, tokens.expiresInSeconds);
          return true;
        } catch {
          return false;
        } finally {
          clearTimeout(timeoutId);
        }
      };
      const locks = (navigator as Navigator & { locks?: LockManager }).locks;
      return locks ? locks.request('atmp-auth-refresh', run) : run();
    })().finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

async function ensureFreshToken(): Promise<string | null> {
  if (accessToken && accessTokenExpiresAt - Date.now() < 30_000) await refreshAccessToken();
  return accessToken;
}

type ReauthHandler = (options: unknown) => Promise<boolean>;
let reauthHandler: ReauthHandler | null = null;

/** Registers the dialog that confirms identity when the server asks for step-up verification. */
export function setReauthHandler(handler: ReauthHandler | null) {
  reauthHandler = handler;
}

/** Sign-in endpoints report their own 401s; they must never trigger a refresh-and-retry. */
function isSignInEndpoint(endpoint: string): boolean {
  return /^\/?(account-activation\/|auth\/(send-otp|email-otp|verify-otp|resend-otp|login|mfa|register|password|refresh|providers|challenges|google\/(start|exchange)))/.test(
    endpoint,
  );
}

export interface ApiFetchOptions extends RequestInit {
  /** Longer limit for slow work such as AI generation or large exports. */
  timeoutMs?: number;
  /** 'auth' (default) attaches Bearer + credentials for trusted origin; 'public' omits auth/cookies/refresh. */
  authMode?: 'auth' | 'public';
  /** Max transient 502/503/504/network retries on safe/idempotent methods. Defaults to 1 for GET/HEAD/OPTIONS or Idempotency-Key. */
  maxRetries?: number;
  /** Disable request timeout (e.g. long streaming responses). */
  noTimeout?: boolean;
  /** Throw standardized ApiError when !response.ok (default true). */
  throwOnHttpError?: boolean;
}

function isRetryableTransientStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function canRetrySafely(method: string, headers: Headers, body: RequestInit['body']): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (headers.has('Idempotency-Key')) {
    const isStreamBody = typeof ReadableStream !== 'undefined' && body instanceof ReadableStream;
    return !isStreamBody;
  }
  return false;
}

async function parseApiErrorResponse(
  response: Response,
  authExpired: boolean,
): Promise<{ problem: ProblemDetails; nestedErr: any }> {
  let data: any = null;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json') || ct.includes('application/problem+json')) {
    data = await response.json().catch(() => null);
  } else {
    const preview = await response.text().catch(() => '');
    if (preview.trim().startsWith('{')) {
      try {
        data = JSON.parse(preview);
      } catch {
        // ignore unparseable non-JSON
      }
    }
  }
  const nestedErr = data?.error && typeof data.error === 'object' ? data.error : null;
  const errCode =
    data?.code ||
    nestedErr?.code ||
    (typeof data?.error === 'string' ? data.error : undefined) ||
    (response.status === 401
      ? authExpired
        ? 'SESSION_EXPIRED'
        : 'UNAUTHORIZED'
      : response.status === 403
        ? 'FORBIDDEN'
        : undefined);
  const rawDetails: unknown[] = Array.isArray(nestedErr?.details)
    ? nestedErr.details
    : Array.isArray(data?.details)
      ? data.details
      : [];
  const formattedDetails = rawDetails
    .map((item: any) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object' && typeof item.message === 'string') {
        return item.field && !item.message.startsWith(item.field)
          ? `${item.field}: ${item.message}`
          : item.message;
      }
      return '';
    })
    .filter(Boolean);
  const statusFallback =
    response.status === 401
      ? 'Your session has expired. Please sign in again.'
      : response.status === 403
        ? 'You do not have permission to perform this action.'
        : response.statusText || 'Request failed';
  const baseDetail = data?.detail || nestedErr?.message || data?.message;
  const resolvedDetail =
    formattedDetails.length > 0 &&
    (errCode === 'VALIDATION_FAILED' || baseDetail === 'Request payload validation failed.' || !baseDetail)
      ? formattedDetails.slice(0, 4).join(' · ')
      : baseDetail || statusFallback;
  const problem: ProblemDetails = {
    status: response.status,
    title: nestedErr?.message || data?.title || data?.message || response.statusText || statusFallback,
    detail: resolvedDetail,
    code: errCode,
    errors: data?.errors || nestedErr || data,
  };
  return { problem, nestedErr };
}

export async function apiFetch(
  endpointOrUrl: string,
  options: ApiFetchOptions = {},
  attempt: { refreshed?: boolean; reauthenticated?: boolean; retryCount?: number } = {},
): Promise<Response> {
  const {
    timeoutMs,
    authMode = 'auth',
    maxRetries,
    noTimeout = false,
    throwOnHttpError = true,
    ...fetchInit
  } = options;
  const { url, relativeEndpoint, isTrustedOrigin } = resolveRequestUrl(endpointOrUrl);
  const signIn = isSignInEndpoint(relativeEndpoint);
  const useAuth = authMode === 'auth' && isTrustedOrigin;
  const token = useAuth && !signIn ? await ensureFreshToken() : null;

  const headers = new Headers(fetchInit.headers);
  const isFormData = typeof FormData !== 'undefined' && fetchInit.body instanceof FormData;
  if (!isFormData && useAuth && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!isTrustedOrigin) {
    // Strip Authorization headers if an untrusted/cross-origin URL (e.g. presigned R2) is passed.
    headers.delete('Authorization');
  } else if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  const isScoped = isTrustedOrigin && isWorkspaceScopedEndpoint(relativeEndpoint);
  const method = (fetchInit.method || 'GET').toUpperCase();
  // Only reads go stale. Cancelling a write reports a failure for a change that was saved.
  const trackAbort = isScoped && method === 'GET' && !fetchInit.signal;
  const requestEpoch = currentClientWorkspaceEpoch;
  if (trackAbort) {
    workspaceAbortControllers.add(controller);
  }
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (fetchInit.signal) {
    if (fetchInit.signal.aborted) controller.abort();
    else fetchInit.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const effectiveTimeout = timeoutMs ?? API_CONFIG.timeoutMs;
  const timeoutId =
    !noTimeout && effectiveTimeout > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, effectiveTimeout)
      : undefined;

  const retryBudget = maxRetries ?? (canRetrySafely(method, headers, fetchInit.body) ? 1 : 0);
  const retryCount = attempt.retryCount ?? 0;

  try {
    const response = await fetch(url, {
      ...fetchInit,
      method,
      headers,
      credentials:
        !isTrustedOrigin || authMode === 'public'
          ? 'omit'
          : (fetchInit.credentials ?? 'include'),
      signal: controller.signal,
    });

    if (timeoutId !== undefined) clearTimeout(timeoutId);
    fetchInit.signal?.removeEventListener('abort', onExternalAbort);
    if (trackAbort) workspaceAbortControllers.delete(controller);

    if (isScoped && method === 'GET' && requestEpoch !== currentClientWorkspaceEpoch) {
      throw new ApiError({
        status: 0,
        title: 'Request Cancelled',
        code: 'REQUEST_ABORTED',
        detail: 'Workspace switched before request completed.',
      });
    }

    if (!response.ok && throwOnHttpError) {
      if (
        response.status === 401 &&
        useAuth &&
        !signIn &&
        !attempt.refreshed &&
        typeof window !== 'undefined'
      ) {
        if (await refreshAccessToken()) {
          return apiFetch(endpointOrUrl, options, { ...attempt, refreshed: true });
        }
        if (!getAccessToken()) {
          window.dispatchEvent(new CustomEvent('atmp:session-expired'));
        }
      }

      if (
        isRetryableTransientStatus(response.status) &&
        retryCount < retryBudget &&
        canRetrySafely(method, headers, fetchInit.body) &&
        !fetchInit.signal?.aborted
      ) {
        await new Promise((r) => setTimeout(r, 150 * (retryCount + 1)));
        return apiFetch(endpointOrUrl, options, { ...attempt, retryCount: retryCount + 1 });
      }

      const authExpired = response.status === 401 && Boolean(attempt.refreshed || !getAccessToken());
      const { problem, nestedErr } = await parseApiErrorResponse(response, authExpired);

      if (problem.code === 'REAUTH_REQUIRED' && reauthHandler && !attempt.reauthenticated) {
        if (await reauthHandler(nestedErr?.reauthOptions)) {
          return apiFetch(endpointOrUrl, options, { ...attempt, reauthenticated: true });
        }
      }
      if (problem.code === 'WORKSPACE_SIGN_IN_POLICY' && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('atmp:workspace-policy', {
            detail: { workspaceId: nestedErr?.workspaceId, requirements: nestedErr?.requirements || [] },
          }),
        );
      }
      if (problem.code === 'PHONE_VERIFICATION_REQUIRED' && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('atmp:phone-verification-required'));
      }
      throw new ApiError(problem);
    }

    return response;
  } catch (err: any) {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    fetchInit.signal?.removeEventListener('abort', onExternalAbort);
    if (trackAbort) workspaceAbortControllers.delete(controller);
    if (err instanceof ApiError) throw err;
    if (err?.name === 'AbortError') {
      if (!timedOut && (fetchInit.signal?.aborted || (isScoped && requestEpoch !== currentClientWorkspaceEpoch))) {
        throw new ApiError({
          status: 0,
          title: 'Request Cancelled',
          code: 'REQUEST_ABORTED',
          detail: 'Superseded by a newer request.',
        });
      }
      throw new ApiError({
        status: 408,
        title: 'Request Timeout',
        code: 'REQUEST_TIMEOUT',
        detail: 'The request took too long to complete. Please try again.',
      });
    }
    if (
      retryCount < retryBudget &&
      canRetrySafely(method, headers, fetchInit.body) &&
      !fetchInit.signal?.aborted
    ) {
      await new Promise((r) => setTimeout(r, 150 * (retryCount + 1)));
      return apiFetch(endpointOrUrl, options, { ...attempt, retryCount: retryCount + 1 });
    }
    throw new ApiError({
      status: 0,
      title: 'Network Error',
      code: 'NETWORK_ERROR',
      detail: err?.message || 'Unable to connect to the server.',
    });
  }
}

export async function apiClient<T>(
  endpoint: string,
  options: ApiFetchOptions = {},
  attempt: { refreshed?: boolean; reauthenticated?: boolean } = {},
): Promise<T> {
  const response = await apiFetch(endpoint, options, attempt);
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await response.json().catch(() => null) : null;
  return (data?.data !== undefined ? data.data : data) as T;
}

export function isRequestAborted(err: unknown): boolean {
  return (
    (err as any)?.code === 'REQUEST_ABORTED' ||
    (err as any)?.name === 'AbortError'
  );
}

apiClient.get = async function <T>(endpoint: string, options: RequestInit = {}): Promise<{ data: T }> {
  const data = await apiClient<T>(endpoint, { ...options, method: 'GET' });
  return { data };
};

apiClient.post = async function <T>(
  endpoint: string,
  body?: any,
  options: RequestInit = {},
): Promise<{ data: T }> {
  const data = await apiClient<T>(endpoint, {
    ...options,
    method: 'POST',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { data };
};

apiClient.patch = async function <T>(
  endpoint: string,
  body?: any,
  options: RequestInit = {},
): Promise<{ data: T }> {
  const data = await apiClient<T>(endpoint, {
    ...options,
    method: 'PATCH',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { data };
};

apiClient.put = async function <T>(
  endpoint: string,
  body?: any,
  options: RequestInit = {},
): Promise<{ data: T }> {
  const data = await apiClient<T>(endpoint, {
    ...options,
    method: 'PUT',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { data };
};

apiClient.delete = async function <T = void>(
  endpoint: string,
  options: RequestInit = {},
): Promise<{ data: T }> {
  const data = await apiClient<T>(endpoint, { ...options, method: 'DELETE' });
  return { data };
};

export async function apiUploadWithProgress<T>(
  endpoint: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
  attempt: { refreshed?: boolean } = {},
): Promise<T> {
  const { url, isTrustedOrigin } = resolveRequestUrl(endpoint);
  const token = isTrustedOrigin ? await ensureFreshToken() : null;

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.withCredentials = isTrustedOrigin;
    if (isTrustedOrigin && token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.timeout = 120_000;

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      let parsed: any = null;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        parsed = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve((parsed?.data !== undefined ? parsed.data : parsed) as T);
      } else if (
        xhr.status === 401 &&
        isTrustedOrigin &&
        !attempt.refreshed &&
        typeof window !== 'undefined'
      ) {
        refreshAccessToken()
          .then((ok) => {
            if (ok) {
              apiUploadWithProgress<T>(endpoint, formData, onProgress, { refreshed: true })
                .then(resolve)
                .catch(reject);
              return;
            }
            if (!getAccessToken()) {
              window.dispatchEvent(new CustomEvent('atmp:session-expired'));
            }
            reject(
              new ApiError({
                status: 401,
                title: 'Session Expired',
                code: 'SESSION_EXPIRED',
                detail:
                  parsed?.detail ||
                  parsed?.message ||
                  'Your session has expired. Please sign in again.',
                errors: parsed?.errors || parsed,
              }),
            );
          })
          .catch(reject);
      } else {
        const nestedErr = parsed?.error && typeof parsed.error === 'object' ? parsed.error : null;
        reject(
          new ApiError({
            status: xhr.status,
            title: nestedErr?.message || parsed?.message || xhr.statusText || 'Upload failed',
            detail:
              parsed?.detail ||
              nestedErr?.message ||
              parsed?.message ||
              (xhr.status === 403
                ? 'You do not have permission to upload files here.'
                : 'Unable to upload attachment.'),
            code:
              parsed?.code ||
              nestedErr?.code ||
              (typeof parsed?.error === 'string' ? parsed.error : undefined) ||
              (xhr.status === 403 ? 'FORBIDDEN' : 'UPLOAD_FAILED'),
            errors: parsed?.errors || nestedErr || parsed,
          }),
        );
      }
    };

    xhr.onerror = () =>
      reject(
        new ApiError({
          status: 0,
          title: 'Network Error',
          code: 'NETWORK_ERROR',
          detail: 'File upload failed due to a network error.',
        }),
      );
    xhr.ontimeout = () =>
      reject(
        new ApiError({
          status: 408,
          title: 'Upload Timeout',
          code: 'UPLOAD_TIMEOUT',
          detail: 'File upload timed out.',
        }),
      );

    xhr.send(formData);
  });
}

export function parseContentDispositionFilename(header: string | null): string | undefined {
  if (!header) return undefined;
  let candidate: string | undefined;
  const starMatch = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (starMatch?.[1]) {
    try {
      candidate = decodeURIComponent(starMatch[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      // fall through
    }
  }
  if (!candidate) {
    const plainMatch = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(header);
    const raw = plainMatch?.[1] || plainMatch?.[2];
    candidate = raw ? raw.trim().replace(/^["']|["']$/g, '') : undefined;
  }
  if (!candidate) return undefined;
  const base = candidate.split(/[/\\]/).pop() || '';
  const sanitized = base
    .replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return sanitized || undefined;
}

export function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export async function apiDownloadBlob(
  endpointOrUrl: string,
  options: { signal?: AbortSignal; timeoutMs?: number; expectedTypes?: ReadonlyArray<string> } = {},
  attempt: { refreshed?: boolean } = {},
): Promise<{ blob: Blob; contentType: string; filename?: string }> {
  const res = await apiFetch(
    endpointOrUrl,
    {
      method: 'GET',
      signal: options.signal,
      timeoutMs: options.timeoutMs,
    },
    attempt,
  );

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const blob = await res.blob();
  const effectiveType = contentType || (blob.type || '').toLowerCase() || 'application/octet-stream';

  if (
    effectiveType.includes('text/html') ||
    effectiveType.includes('application/json') ||
    effectiveType.includes('application/problem+json')
  ) {
    let jsonErr: any = null;
    if (effectiveType.includes('json')) {
      const raw = await blob.text().catch(() => '');
      try {
        jsonErr = JSON.parse(raw);
      } catch {
        // ignore
      }
    }
    throw new ApiError({
      status: 502,
      title: 'Invalid File Response',
      code: jsonErr?.code || jsonErr?.error?.code || 'INVALID_BINARY_RESPONSE',
      detail:
        jsonErr?.detail ||
        jsonErr?.message ||
        jsonErr?.error?.message ||
        'Server returned an error page instead of the requested export file.',
    });
  }

  // Sniff leading bytes when server omits/generalizes MIME type to block sneaky HTML/JSON error docs
  if (!effectiveType.includes('spreadsheetml') && !effectiveType.includes('zip')) {
    const head = (await blob.slice(0, 256).text().catch(() => '')).trimStart().toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
      throw new ApiError({
        status: 502,
        title: 'Invalid File Response',
        code: 'INVALID_BINARY_RESPONSE',
        detail: 'Server returned an HTML error page instead of a file.',
      });
    }
    if (head.startsWith('{') && (head.includes('"error"') || head.includes('"statuscode"') || head.includes('"code"'))) {
      let parsed: any = null;
      try {
        parsed = JSON.parse(await blob.text());
      } catch {
        // ignore
      }
      throw new ApiError({
        status: 502,
        title: 'Invalid File Response',
        code: parsed?.code || parsed?.error?.code || 'INVALID_BINARY_RESPONSE',
        detail:
          parsed?.detail ||
          parsed?.message ||
          parsed?.error?.message ||
          'Server returned JSON instead of a file.',
      });
    }
  }

  if (options.expectedTypes?.length) {
    const matches = options.expectedTypes.some((t) => effectiveType.includes(t.toLowerCase()));
    if (!matches) {
      throw new ApiError({
        status: 502,
        title: 'Unexpected Content Type',
        code: 'INVALID_BINARY_RESPONSE',
        detail: `Unexpected file content type (${effectiveType}).`,
      });
    }
  }

  return {
    blob,
    contentType: res.headers.get('content-type') || blob.type || 'application/octet-stream',
    filename: parseContentDispositionFilename(res.headers.get('content-disposition')),
  };
}

