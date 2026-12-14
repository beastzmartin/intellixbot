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

function isWorkspaceScopedEndpoint(endpoint: string): boolean {
  const path = endpoint.split('?')[0];
  return (
    path.startsWith('/workspaces/') ||
    path.startsWith('/projects') ||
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
        try {
          const res = await fetch(`${API_CONFIG.baseUrl}/auth/refresh`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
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
  return /^\/?(account-activation\/|auth\/(send-otp|email-otp|verify-otp|resend-otp|login|mfa|register|password|refresh|providers|challenges|google\/start))/.test(
    endpoint,
  );
}

export async function apiClient<T>(
  endpoint: string,
  options: RequestInit & { /** Longer limit for slow work such as AI generation. */ timeoutMs?: number } = {},
  attempt: { refreshed?: boolean; reauthenticated?: boolean } = {},
): Promise<T> {
  const signIn = isSignInEndpoint(endpoint);
  const url = `${API_CONFIG.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const token = signIn ? null : await ensureFreshToken();

  const headers = new Headers(options.headers);
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  const isScoped = isWorkspaceScopedEndpoint(endpoint);
  const method = (options.method || 'GET').toUpperCase();
  // Only reads go stale. Cancelling a write reports a failure for a change that was saved
  const trackAbort = isScoped && method === 'GET' && !options.signal;
  const requestEpoch = currentClientWorkspaceEpoch;
  if (trackAbort) {
    workspaceAbortControllers.add(controller);
  }
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? API_CONFIG.timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      headers,
      credentials: 'include',
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', onExternalAbort);
    if (trackAbort) workspaceAbortControllers.delete(controller);

    if (isScoped && method === 'GET' && requestEpoch !== currentClientWorkspaceEpoch) {
      throw new DOMException('Stale workspace response discarded', 'AbortError');
    }

    const isJson = response.headers.get('content-type')?.includes('application/json');
    const data = isJson ? await response.json() : null;

    if (!response.ok) {
      if (response.status === 401 && !signIn && !attempt.refreshed && typeof window !== 'undefined') {
        if (await refreshAccessToken()) {
          return apiClient<T>(endpoint, options, { ...attempt, refreshed: true });
        }
        if (!getAccessToken()) window.dispatchEvent(new CustomEvent('atmp:session-expired'));
      }
      const nestedErr = data?.error && typeof data.error === 'object' ? data.error : null;
      const errCode =
        data?.code ||
        nestedErr?.code ||
        (typeof data?.error === 'string' ? data.error : undefined);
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
      const baseDetail = data?.detail || nestedErr?.message || data?.message;
      const resolvedDetail =
        formattedDetails.length > 0 &&
        (errCode === 'VALIDATION_FAILED' || baseDetail === 'Request payload validation failed.' || !baseDetail)
          ? formattedDetails.slice(0, 4).join(' · ')
          : baseDetail;
      const problem: ProblemDetails = {
        status: response.status,
        title: nestedErr?.message || data?.message || response.statusText,
        detail: resolvedDetail,
        code: errCode,
        errors: data?.errors || nestedErr || data,
      };
      if (problem.code === 'REAUTH_REQUIRED' && reauthHandler && !attempt.reauthenticated) {
        if (await reauthHandler(nestedErr?.reauthOptions)) {
          return apiClient<T>(endpoint, options, { ...attempt, reauthenticated: true });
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

    return (data?.data !== undefined ? data.data : data) as T;
  } catch (err: any) {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener('abort', onExternalAbort);
    if (err instanceof ApiError) throw err;
    if (err.name === 'AbortError') {
      if (!timedOut && options.signal?.aborted) {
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
    throw new ApiError({
      status: 0,
      title: 'Network Error',
      code: 'NETWORK_ERROR',
      detail: err.message || 'Unable to connect to the server.',
    });
  }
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
): Promise<T> {
  const url = `${API_CONFIG.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const token = await ensureFreshToken();

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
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
      } else {
        reject(
          new ApiError({
            status: xhr.status,
            title: parsed?.message || xhr.statusText || 'Upload failed',
            detail: parsed?.detail || parsed?.message || 'Unable to upload attachment.',
            code: parsed?.code || parsed?.error || 'UPLOAD_FAILED',
            errors: parsed?.errors || parsed,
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

function parseContentDispositionFilename(header: string | null): string | undefined {
  if (!header) return undefined;
  const starMatch = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      // fall through
    }
  }
  const plainMatch = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(header);
  const raw = plainMatch?.[1] || plainMatch?.[2];
  return raw ? raw.trim().replace(/^["']|["']$/g, '') : undefined;
}

export function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function apiDownloadBlob(
  endpoint: string,
  attempt: { refreshed?: boolean } = {},
): Promise<{ blob: Blob; contentType: string; filename?: string }> {
  const url = `${API_CONFIG.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const token = await ensureFreshToken();
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    if (res.status === 401 && !attempt.refreshed && typeof window !== 'undefined') {
      if (await refreshAccessToken()) {
        return apiDownloadBlob(endpoint, { refreshed: true });
      }
      if (!getAccessToken()) {
        window.dispatchEvent(new CustomEvent('atmp:session-expired'));
      }
    }
    let errData: any = null;
    if (res.headers.get('content-type')?.includes('application/json')) {
      errData = await res.json().catch(() => null);
    }
    throw new ApiError({
      status: res.status,
      title: errData?.title || res.statusText || 'Download failed',
      code: errData?.code || errData?.error?.code || 'DOWNLOAD_FAILED',
      detail: errData?.detail || errData?.message || 'Unable to fetch binary attachment.',
    });
  }
  const blob = await res.blob();
  return {
    blob,
    contentType: res.headers.get('content-type') || blob.type || 'application/octet-stream',
    filename: parseContentDispositionFilename(res.headers.get('content-disposition')),
  };
}

