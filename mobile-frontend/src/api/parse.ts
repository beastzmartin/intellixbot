/**
 * Response validation helper.
 *
 * Wraps a transport result and runs the runtime schema. A body that does not
 * match is surfaced as a failed request (status preserved, code
 * UNEXPECTED_RESPONSE) instead of leaking a mistyped object into the app.
 */

import type {ZodType, ZodTypeDef} from 'zod';

import type {ApiError, ApiResult} from './client';

export function unexpectedResponse(status: number): ApiError {
  return {
    ok: false,
    status,
    problem: {
      type: 'about:blank',
      title: 'Unexpected response',
      status,
      code: 'UNEXPECTED_RESPONSE',
      detail: 'The server sent a response this version of the app does not understand.',
    },
    isNetworkError: false,
    isCancelled: false,
  };
}

export function parseResult<T>(
  result: ApiResult<unknown>,
  schema: ZodType<T, ZodTypeDef, unknown>,
): ApiResult<T> {
  if (!result.ok) {
    return result;
  }
  const parsed = schema.safeParse(result.data);
  if (!parsed.success) {
    return unexpectedResponse(result.status);
  }
  return {ok: true, status: result.status, data: parsed.data};
}

export function mapResult<T>(
  result: ApiResult<unknown>,
  map: (data: unknown) => T | null,
): ApiResult<T> {
  if (!result.ok) {
    return result;
  }
  const mapped = map(result.data);
  return mapped == null ? unexpectedResponse(result.status) : {ok: true, status: result.status, data: mapped};
}
