import { HttpException, HttpStatus } from '@nestjs/common';

/** Stable error codes returned to clients (RFC 7807 `code`). Provider bodies and keys are never included. */
export type AiErrorCode =
  | 'AI_DISABLED'
  | 'AI_FORBIDDEN'
  | 'AI_NOT_CONFIGURED'
  | 'AI_NOT_IN_PLAN'
  | 'AI_KEY_INVALID'
  | 'AI_PROVIDER_CREDITS'
  | 'AI_PROVIDER_REJECTED'
  | 'AI_PROVIDER_RATE_LIMITED'
  | 'AI_PROVIDER_UNAVAILABLE'
  | 'AI_MODEL_UNAVAILABLE'
  | 'AI_TIMEOUT'
  | 'AI_NETWORK'
  | 'AI_INPUT_TOO_LARGE'
  | 'AI_INVALID_INPUT'
  | 'AI_INVALID_OUTPUT'
  | 'AI_RATE_LIMITED'
  | 'AI_BUDGET_EXCEEDED'
  | 'AI_DAILY_LIMIT_REACHED'
  | 'AI_CATALOG_UNAVAILABLE'
  | 'AI_UNSUPPORTED_AUDIO'
  | 'AI_QUOTA_EXCEEDED'
  | 'AI_CREDITS_EXHAUSTED'
  | 'AI_CLOUD_AUDIO_DISABLED'
  | 'AI_CANCELLED'
  | 'AI_UNSUPPORTED_LANGUAGE'
  /** No allowed model is verified for what the request needs (images, tools, a schema without text fallback). */
  | 'AI_CAPABILITY_UNSUPPORTED'
  /** A tool-using request hit its hop, time or cost limit before it finished. */
  | 'AI_AGENT_LIMIT';

const STATUS: Record<AiErrorCode, number> = {
  AI_DISABLED: HttpStatus.FORBIDDEN,
  AI_FORBIDDEN: HttpStatus.FORBIDDEN,
  AI_NOT_CONFIGURED: HttpStatus.SERVICE_UNAVAILABLE,
  AI_NOT_IN_PLAN: HttpStatus.FORBIDDEN,
  AI_KEY_INVALID: HttpStatus.BAD_GATEWAY,
  AI_PROVIDER_CREDITS: HttpStatus.PAYMENT_REQUIRED,
  AI_PROVIDER_REJECTED: HttpStatus.BAD_GATEWAY,
  AI_PROVIDER_RATE_LIMITED: HttpStatus.SERVICE_UNAVAILABLE,
  AI_PROVIDER_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  AI_MODEL_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  AI_TIMEOUT: HttpStatus.GATEWAY_TIMEOUT,
  AI_NETWORK: HttpStatus.BAD_GATEWAY,
  AI_INPUT_TOO_LARGE: HttpStatus.PAYLOAD_TOO_LARGE,
  AI_INVALID_INPUT: HttpStatus.BAD_REQUEST,
  AI_INVALID_OUTPUT: HttpStatus.BAD_GATEWAY,
  AI_RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  AI_BUDGET_EXCEEDED: HttpStatus.PAYMENT_REQUIRED,
  AI_DAILY_LIMIT_REACHED: HttpStatus.TOO_MANY_REQUESTS,
  AI_CATALOG_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  AI_UNSUPPORTED_AUDIO: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
  AI_QUOTA_EXCEEDED: HttpStatus.TOO_MANY_REQUESTS,
  AI_CREDITS_EXHAUSTED: HttpStatus.PAYMENT_REQUIRED,
  AI_CLOUD_AUDIO_DISABLED: HttpStatus.FORBIDDEN,
  // 499 Client Closed Request: the caller cancelled
  AI_CANCELLED: 499,
  AI_UNSUPPORTED_LANGUAGE: HttpStatus.UNPROCESSABLE_ENTITY,
  AI_CAPABILITY_UNSUPPORTED: HttpStatus.UNPROCESSABLE_ENTITY,
  AI_AGENT_LIMIT: HttpStatus.UNPROCESSABLE_ENTITY,
};

export class AiException extends HttpException {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    extra: Record<string, unknown> = {},
  ) {
    super({ code, message, ...extra }, STATUS[code]);
  }
}

/** A failed provider call (OpenRouter or Groq), classified for retry and fallback decisions. */
export class ProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly opts: {
      status?: number;
      /** Worth trying the same model again after a pause. */
      retryable: boolean;
      /** Worth trying the next model in the chain. */
      fallbackable: boolean;
      retryAfterMs?: number | null;
      /**
       * The request may have reached the provider and been processed (timeout, cut-off answer, cancellation):
       * it is potentially billable, so its cost is treated as uncertain rather than zero.
       */
      ambiguous?: boolean;
    },
  ) {
    super(message);
  }
}

/** Maps an HTTP status from a provider to how the engine should react. */
export function classifyStatus(
  status: number,
  providerMessage: string,
  retryAfterMs: number | null,
  providerLabel = 'OpenRouter',
): ProviderError {
  const msg = sanitizeProviderMessage(providerMessage);
  switch (status) {
    case 401:
      return new ProviderError('AI_KEY_INVALID', `The ${providerLabel} key was rejected.`, {
        status,
        retryable: false,
        fallbackable: false,
      });
    case 402:
      return new ProviderError(
        'AI_PROVIDER_CREDITS',
        `The ${providerLabel} account has run out of credits.`,
        { status, retryable: false, fallbackable: false },
      );
    case 403:
      return new ProviderError(
        'AI_PROVIDER_REJECTED',
        `The model refused this input${msg ? `: ${msg}` : '.'}`,
        { status, retryable: false, fallbackable: true },
      );
    case 404:
      return new ProviderError(
        'AI_MODEL_UNAVAILABLE',
        `The model is not available${msg ? `: ${msg}` : '.'}`,
        { status, retryable: false, fallbackable: true },
      );
    case 408:
    case 524:
      return new ProviderError('AI_TIMEOUT', 'The model took too long to answer.', {
        status,
        retryable: true,
        fallbackable: true,
      });
    case 413:
      return new ProviderError('AI_INPUT_TOO_LARGE', 'The input is too large for the model.', {
        status,
        retryable: false,
        fallbackable: true,
      });
    case 429:
      return new ProviderError(
        'AI_PROVIDER_RATE_LIMITED',
        'The model provider is rate limiting requests.',
        {
          status,
          retryable: true,
          fallbackable: true,
          retryAfterMs,
        },
      );
    case 400:
    case 422:
      return new ProviderError(
        'AI_PROVIDER_REJECTED',
        `The model rejected the request${msg ? `: ${msg}` : '.'}`,
        { status, retryable: false, fallbackable: true },
      );
    default:
      if (status >= 500) {
        return new ProviderError(
          'AI_PROVIDER_UNAVAILABLE',
          'The model provider is temporarily unavailable.',
          {
            status,
            retryable: true,
            fallbackable: true,
            retryAfterMs,
          },
        );
      }
      return new ProviderError(
        'AI_PROVIDER_REJECTED',
        `Unexpected response from the model provider (${status}).`,
        {
          status,
          retryable: false,
          fallbackable: true,
        },
      );
  }
}

/** Keeps provider messages short and free of anything that looks like a key. */
export function sanitizeProviderMessage(message: string | null | undefined): string {
  if (!message) return '';
  return String(message)
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[key]')
    .replace(/gsk_[A-Za-z0-9_-]{8,}/g, '[key]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [key]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

export function parseRetryAfter(header: string | null | undefined): number | null {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}
