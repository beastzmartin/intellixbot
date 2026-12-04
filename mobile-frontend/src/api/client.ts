/**
 * Core HTTP transport for ATMP Mobile.
 *
 * Thin wrapper around the native fetch API that:
 *  - Enforces a single /api/v1 prefix
 *  - Attaches the in-memory access token for authenticated calls
 *  - Parses application/problem+json errors into ProblemDetails
 *  - Handles request cancellation via AbortController
 *  - Implements safe retry on network failures (not on 4xx/5xx)
 *  - Excludes public, sign-in and refresh paths from automatic refresh injection
 *
 * The 401 auto-refresh loop lives in RefreshCoordinator, not here.
 * This client emits raw responses; the SessionManager's interceptor wraps it.
 */

import {getApiBase, API_PREFIX, PRE_SESSION_PATHS} from '../config/api';

import {getInstallId} from './installId';
import {extractProblemDetails, type ProblemDetails} from './problem-details';

export const SAFE_RETRY_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
export const PUBLIC_PATHS: ReadonlySet<string> = PRE_SESSION_PATHS;

/**
 * Paths are relative to getApiBase(). A path that repeats the prefix would
 * produce `/api/v1/api/v1/...`; refuse it loudly instead of sending it.
 */
export function assertRelativeApiPath(path: string): void {
  if (!path.startsWith('/') || path.startsWith(`${API_PREFIX}/`) || path === API_PREFIX) {
    throw new Error(`[ATMP] API path must be relative to ${API_PREFIX}: "${path}"`);
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const NETWORK_RETRY_MAX = 2;
const NETWORK_RETRY_DELAY_MS = 500;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  method?: HttpMethod | undefined;
  body?: unknown;
  signal?: AbortSignal | undefined;
  headers?: Record<string, string> | undefined;
  timeout?: number | undefined;
  idempotencyKey?: string | undefined;
}

export interface ApiResponse<T> {
  ok: true;
  status: number;
  data: T;
}

export interface ApiError {
  ok: false;
  status: number;
  problem: ProblemDetails;
  isNetworkError: boolean;
  isCancelled: boolean;
}

export type ApiResult<T> = ApiResponse<T> | ApiError;

/**
 * The backend wraps every successful body as `{success: true, data, meta}`
 * (common/interceptors/transform-response.interceptor.ts). Callers and runtime
 * schemas work on `data`. A body without that exact envelope is returned as is.
 * Part 4 correction (KNOWN_ISSUES MOB4-001): Parts 1–3 parsed the envelope itself.
 */
export function unwrapSuccessEnvelope(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return body;
  }
  const b = body as Record<string, unknown>;
  if (b.success === true && 'data' in b && typeof b.meta === 'object' && b.meta !== null) {
    return b.data;
  }
  return body;
}

function networkError(message: string): ApiError {
  return {
    ok: false,
    status: 0,
    problem: {type: 'about:blank', title: 'Network Error', status: 0, detail: message},
    isNetworkError: true,
    isCancelled: false,
  };
}

function cancelledError(): ApiError {
  return {
    ok: false,
    status: 0,
    problem: {type: 'about:blank', title: 'Cancelled', status: 0},
    isNetworkError: false,
    isCancelled: true,
  };
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function attemptRequest(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Response> {
  return fetch(url, {...init, signal});
}

export async function rawRequest<T>(
  path: string,
  options: RequestOptions = {},
  accessToken?: string,
): Promise<ApiResult<T>> {
  const {
    method = 'GET',
    body,
    signal: externalSignal,
    headers: extraHeaders = {},
    timeout = DEFAULT_TIMEOUT_MS,
    idempotencyKey,
  } = options;

  assertRelativeApiPath(path);
  const url = `${getApiBase()}${path}`;

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : {'Content-Type': 'application/json'}),
    Accept: 'application/json',
    ...extraHeaders,
  };

  if (accessToken != null) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  if (idempotencyKey != null) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  // Sign-ins are writes; the marker keeps them from looking like a new device each time.
  if (!SAFE_RETRY_METHODS.has(method)) {
    headers['X-Device-Id'] = await getInstallId();
  }

  const init: RequestInit = {
    method,
    // Bearer-only client. The server also sets auth cookies on native sign-ins,
    // and a cookie-bearing write without Authorization or an allowed Origin is
    // refused (403 CSRF_ORIGIN_REJECTED). Never send or store cookies.
    credentials: 'omit',
    headers,
    body: body != null ? (isFormData ? (body as RequestInit['body']) : JSON.stringify(body)) : undefined,
  };

  // The timeout applies even when the caller supplies its own cancellation signal.
  const outerController = new AbortController();
  const timeoutId = setTimeout(() => outerController.abort(), timeout);
  if (externalSignal != null) {
    if (externalSignal.aborted) {
      outerController.abort();
    } else {
      externalSignal.addEventListener('abort', () => outerController.abort(), {once: true});
    }
  }

  const signalToUse = outerController.signal;

  let lastError: ApiError | null = null;
  const maxAttempts = SAFE_RETRY_METHODS.has(method) ? NETWORK_RETRY_MAX + 1 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signalToUse.aborted) {
      clearTimeout(timeoutId);
      return cancelledError();
    }

    if (attempt > 0) {
      await wait(NETWORK_RETRY_DELAY_MS * attempt);
    }

    try {
      const response = await attemptRequest(url, init, signalToUse);

      clearTimeout(timeoutId);

      if (response.ok) {
        const contentType = response.headers.get('content-type') ?? '';
        if (
          response.status === 204 ||
          contentType === '' ||
          response.headers.get('content-length') === '0'
        ) {
          return {ok: true, status: response.status, data: {} as T};
        }

        let data: unknown;
        try {
          data = await response.json();
        } catch {
          return networkError('Response body could not be parsed as JSON.');
        }

        return {ok: true, status: response.status, data: unwrapSuccessEnvelope(data) as T};
      }

      const problem = await extractProblemDetails(response);
      return {ok: false, status: response.status, problem, isNetworkError: false, isCancelled: false};
    } catch (err: unknown) {
      if (signalToUse.aborted) {
        clearTimeout(timeoutId);
        return cancelledError();
      }

      const message = err instanceof Error ? err.message : 'Unexpected network failure.';
      lastError = networkError(message);
    }
  }

  clearTimeout(timeoutId);
  return lastError ?? networkError('Request failed after retries.');
}
