/**
 * Authenticated request wrapper.
 *
 * Wraps rawRequest to inject the in-memory access token and delegate
 * 401 handling to the RefreshCoordinator.  This is the entry point that
 * all protected callers should use — they never call rawRequest directly.
 *
 * Rules enforced here:
 *  - Public and sign-in paths bypass token injection and 401 retry.
 *  - Refresh requests bypass the interceptor to avoid infinite loops.
 *  - A 401 on a protected path triggers exactly one refresh via the coordinator.
 *  - If a write request gets a 401, it is replayed only when it carries an
 *    Idempotency-Key (documented replay semantics).  Unsafe writes without a
 *    key are NOT replayed; the caller receives the 401 to decide.
 *  - Gate dispatchers (403 PHONE_VERIFICATION_REQUIRED, 403 REAUTH_REQUIRED)
 *    are detected here and forwarded to the SessionManager event bus.
 */

import {rawRequest, PUBLIC_PATHS, SAFE_RETRY_METHODS, type ApiResult, type RequestOptions} from '../client';
import {
  isPhoneVerificationRequired,
  isStepUpRequired,
  type ProblemDetails,
} from '../problem-details';

export type GateType = 'PHONE_VERIFICATION_REQUIRED' | 'REAUTH_REQUIRED';

export interface GateEvent {
  gate: GateType;
  problem: ProblemDetails;
}

export type GateListener = (event: GateEvent) => void;

let _getAccessToken: (() => string | null) | null = null;
let _onAccessExpired: ((signal: AbortSignal) => Promise<string | null>) | null = null;
let _onGate: GateListener | null = null;

export function configureAuthInterceptor(config: {
  getAccessToken: () => string | null;
  onAccessExpired: (signal: AbortSignal) => Promise<string | null>;
  onGate: GateListener;
}): void {
  _getAccessToken = config.getAccessToken;
  _onAccessExpired = config.onAccessExpired;
  _onGate = config.onGate;
}

function isPublicPath(path: string): boolean {
  for (const pub of PUBLIC_PATHS) {
    if (path === pub || path.startsWith(pub + '/')) {return true;}
  }
  return false;
}

function canSafelyReplay(method: string, options: RequestOptions): boolean {
  if (SAFE_RETRY_METHODS.has(method)) {return true;}
  return options.idempotencyKey != null;
}

export async function authenticatedRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  if (_getAccessToken == null || _onAccessExpired == null) {
    throw new Error('[ATMP] Auth interceptor not configured. Call configureAuthInterceptor first.');
  }

  const method = options.method ?? 'GET';

  if (isPublicPath(path)) {
    return rawRequest<T>(path, options);
  }

  const accessToken = _getAccessToken();
  const result = await rawRequest<T>(path, options, accessToken ?? undefined);

  if (result.ok) {
    return result;
  }

  if (result.status === 401 && !result.isCancelled) {
    if (!canSafelyReplay(method, options)) {
      return result;
    }

    const signal = options.signal ?? (new AbortController()).signal;
    const newToken = await _onAccessExpired(signal);

    if (newToken == null) {
      return result;
    }

    return rawRequest<T>(path, options, newToken);
  }

  if (!result.ok && !result.isNetworkError) {
    if (isPhoneVerificationRequired(result.problem) && _onGate != null) {
      _onGate({gate: 'PHONE_VERIFICATION_REQUIRED', problem: result.problem});
    } else if (isStepUpRequired(result.problem) && _onGate != null) {
      _onGate({gate: 'REAUTH_REQUIRED', problem: result.problem});
    }
  }

  return result;
}
