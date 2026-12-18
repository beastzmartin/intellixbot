/**
 * Plain-language messages for AI Engine problem codes (backend ai-errors.ts). The server's own detail is
 * kept when it is more specific; `retryable` only marks failures where trying again later can help, so
 * the app never loops on chargeable requests.
 */

import type {ProblemDetails} from '../../../api/problem-details';

export type AiErrorKind = 'limit' | 'balance' | 'unavailable' | 'provider' | 'input' | 'denied' | 'cancelled' | 'other';

export interface AiErrorView {
  readonly kind: AiErrorKind;
  readonly message: string;
  readonly retryable: boolean;
}

const BY_CODE: Record<string, {kind: AiErrorKind; message: string; retryable: boolean}> = {
  AI_QUOTA_EXCEEDED: {kind: 'limit', message: 'This workspace has reached its AI limit for now.', retryable: false},
  AI_DAILY_LIMIT_REACHED: {kind: 'limit', message: 'The daily AI limit is reached. It resets tomorrow.', retryable: false},
  AI_RATE_LIMITED: {kind: 'limit', message: 'Too many AI requests in a short time. Wait a moment and try again.', retryable: true},
  AI_AGENT_LIMIT: {kind: 'limit', message: 'The question needed more lookups than allowed. Ask something narrower.', retryable: false},
  AI_BUDGET_EXCEEDED: {kind: 'balance', message: 'The workspace AI budget for this month is used up.', retryable: false},
  AI_CREDITS_EXHAUSTED: {kind: 'balance', message: 'AI credits are used up. A workspace admin can add credits in Billing.', retryable: false},
  AI_DISABLED: {kind: 'unavailable', message: 'AI is switched off for this workspace.', retryable: false},
  AI_NOT_CONFIGURED: {kind: 'unavailable', message: 'AI is not set up for this workspace yet.', retryable: false},
  AI_NOT_IN_PLAN: {kind: 'unavailable', message: 'This AI feature is not included in the workspace plan.', retryable: false},
  AI_CAPABILITY_UNSUPPORTED: {kind: 'unavailable', message: 'This AI feature is not switched on for the workspace.', retryable: false},
  AI_CLOUD_AUDIO_DISABLED: {kind: 'unavailable', message: 'Voice transcription is switched off for this workspace.', retryable: false},
  AI_MODEL_UNAVAILABLE: {kind: 'provider', message: 'The AI model is unavailable right now.', retryable: true},
  AI_PROVIDER_UNAVAILABLE: {kind: 'provider', message: 'The AI service is unavailable right now. Try again shortly.', retryable: true},
  AI_PROVIDER_RATE_LIMITED: {kind: 'provider', message: 'The AI service is busy. Try again shortly.', retryable: true},
  AI_PROVIDER_CREDITS: {kind: 'provider', message: 'The AI service cannot take requests at the moment.', retryable: false},
  AI_PROVIDER_REJECTED: {kind: 'provider', message: 'The AI service refused this request.', retryable: false},
  AI_TIMEOUT: {kind: 'provider', message: 'The AI took too long to answer. Try again.', retryable: true},
  AI_NETWORK: {kind: 'provider', message: 'Could not reach the AI service. Try again.', retryable: true},
  AI_INVALID_OUTPUT: {kind: 'provider', message: 'The AI gave an answer that could not be used. Try again.', retryable: true},
  AI_INPUT_TOO_LARGE: {kind: 'input', message: 'That is too long for AI. Shorten it and try again.', retryable: false},
  AI_INVALID_INPUT: {kind: 'input', message: 'AI could not use that input.', retryable: false},
  AI_UNSUPPORTED_AUDIO: {kind: 'input', message: 'That audio format is not supported.', retryable: false},
  AI_UNSUPPORTED_LANGUAGE: {kind: 'input', message: 'That language is not supported for this action.', retryable: false},
  AI_FORBIDDEN: {kind: 'denied', message: 'Your role does not include this AI action.', retryable: false},
  AI_CANCELLED: {kind: 'cancelled', message: 'Stopped.', retryable: true},
};

export function aiErrorView(problem: Pick<ProblemDetails, 'code' | 'detail' | 'status'> | null | undefined): AiErrorView {
  const code = problem?.code ?? '';
  const known = BY_CODE[code];
  const detail = problem?.detail?.trim();
  if (known != null) {
    // The server's detail names the actual limit or reason; prefer it for limits and availability.
    const useDetail = detail != null && detail !== '' && (known.kind === 'limit' || known.kind === 'unavailable' || known.kind === 'input');
    return {kind: known.kind, message: useDetail ? detail : known.message, retryable: known.retryable};
  }
  if (problem?.status === 403) {
    return {kind: 'denied', message: detail ?? 'You do not have access to this AI action.', retryable: false};
  }
  if (problem?.status === 0 || problem?.status == null) {
    return {kind: 'provider', message: detail ?? 'You seem to be offline. Your question is kept; send it again when online.', retryable: true};
  }
  return {kind: 'other', message: detail ?? 'The AI request failed.', retryable: (problem?.status ?? 500) >= 500};
}
