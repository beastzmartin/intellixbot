/**
 * Structured native capability failure classification for iOS & Android modules.
 *
 * Maps OS/native error codes deterministically so UI layers surface actionable
 * permission-denied, disabled-service, unsupported-device, consent-required,
 * or retry states without ever silently succeeding or bypassing server policy.
 */

export type NativeFailureKind =
  | 'permission-denied'
  | 'permission-denied-permanent'
  | 'disabled-service'
  | 'unsupported-device'
  | 'missing-proposed-sdk'
  | 'consent-required'
  | 'cancelled'
  | 'retry';

export interface ClassifiedNativeFailure {
  readonly kind: NativeFailureKind;
  readonly code: string;
  readonly message: string;
  readonly canOpenSettings: boolean;
  readonly canRetry: boolean;
}

export function extractNativeErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as {code?: unknown}).code;
    if (typeof code === 'string' && code.trim() !== '') {
      return code.trim().toUpperCase();
    }
  }
  return '';
}

export function classifyNativeError(
  error: unknown,
  fallbackMessage = 'Hardware capability could not complete. Try again.',
): ClassifiedNativeFailure {
  const code = extractNativeErrorCode(error);
  const rawMessage = error instanceof Error && error.message.trim() !== '' ? error.message.trim() : fallbackMessage;
  const lower = `${code} ${rawMessage}`.toLowerCase();

  if (code === 'OPERATION_CANCELED' || code === 'E_PICKER_CANCELLED' || /cancel/.test(lower)) {
    return {
      kind: 'cancelled',
      code: code || 'OPERATION_CANCELED',
      message: rawMessage,
      canOpenSettings: false,
      canRetry: true,
    };
  }

  if (code === 'PERMISSION_DENIED_PERMANENT' || /settings|never_ask_again|permanently/.test(lower)) {
    return {
      kind: 'permission-denied-permanent',
      code: code || 'PERMISSION_DENIED_PERMANENT',
      message: rawMessage,
      canOpenSettings: true,
      canRetry: false,
    };
  }

  if (code === 'PERMISSION_DENIED' || /permission|denied|not authorized|unauthorized/.test(lower)) {
    return {
      kind: 'permission-denied',
      code: code || 'PERMISSION_DENIED',
      message: rawMessage,
      canOpenSettings: true,
      canRetry: true,
    };
  }

  if (code === 'SERVICE_DISABLED' || /services_off|disabled|turned off|provider disabled/.test(lower)) {
    return {
      kind: 'disabled-service',
      code: code || 'SERVICE_DISABLED',
      message: rawMessage,
      canOpenSettings: true,
      canRetry: true,
    };
  }

  if (code === 'CONSENT_REQUIRED' || /disclosure|consent/.test(lower)) {
    return {
      kind: 'consent-required',
      code: code || 'CONSENT_REQUIRED',
      message: rawMessage,
      canOpenSettings: false,
      canRetry: false,
    };
  }

  if (code === 'MISSING_PROPOSED_SDK') {
    return {
      kind: 'missing-proposed-sdk',
      code,
      message: rawMessage,
      canOpenSettings: false,
      canRetry: false,
    };
  }

  if (
    code === 'UNSUPPORTED_DEVICE' ||
    /not linked|not installed|no .* hardware|unavailable on this device|unsupported/.test(lower)
  ) {
    return {
      kind: 'unsupported-device',
      code: code || 'UNSUPPORTED_DEVICE',
      message: rawMessage,
      canOpenSettings: false,
      canRetry: false,
    };
  }

  return {
    kind: 'retry',
    code: code || 'RETRYABLE_ERROR',
    message: rawMessage,
    canOpenSettings: false,
    canRetry: true,
  };
}
