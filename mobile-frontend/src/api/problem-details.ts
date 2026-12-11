/**
 * RFC 7807 Problem Details parser and typed discriminated union.
 *
 * The backend returns application/problem+json for all error responses.
 * This module validates incoming error bodies and extracts the structured
 * machine-readable fields that session management and gate dispatch need.
 *
 * Two wire forms are accepted (Part 4 correction, KNOWN_ISSUES MOB4-001):
 *  - RFC 7807 fields at the top level (`type`, `title`, `code`, `detail`, `fieldIssues`).
 *  - The envelope the backend actually sends (common/filters/http-exception.filter.ts):
 *    `{success:false, error:{code, message, details?, fieldIssues?, ...}, meta:{requestId}}`.
 *    Before this correction the envelope was not read, so no error code reached the app.
 *
 * fieldIssues entries name either a DTO property (`field`) or a custom field
 * (`customFieldId` + `name`, custom-fields.service.ts throwIssues()).
 */

export interface FieldIssue {
  /** DTO property name, when the issue is about a request property. */
  field?: string | undefined;
  /** Custom field definition id, when the issue is about a custom field answer. */
  customFieldId?: string | undefined;
  /** Display name the server gave the custom field. */
  name?: string | undefined;
  code: string;
  message: string;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string | undefined;
  instance?: string | undefined;
  code?: string | undefined;
  requestId?: string | undefined;
  fieldIssues?: FieldIssue[] | undefined;
  /** Safe structured metadata the backend filter forwards (its allow-list, e.g. `retryAfterSeconds`). `currentVersion` and `activeTimerId` are NOT forwarded. */
  extensions?: Readonly<Record<string, string | number | boolean>> | undefined;
}

/** Only scalar extension values are kept; nested objects (blockers etc.) are not needed on mobile yet. */
function pickExtensions(e: Record<string, unknown>): Record<string, string | number | boolean> | undefined {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(e)) {
    if (k === 'code' || k === 'message' || k === 'fieldIssues' || k === 'details') {continue;}
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {out[k] = v;}
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export type KnownErrorCode =
  | 'PHONE_VERIFICATION_REQUIRED'
  | 'REAUTH_REQUIRED'
  | 'REFRESH_TOKEN_EXPIRED'
  | 'REFRESH_TOKEN_INVALID'
  | 'REFRESH_TOKEN_REUSE_DETECTED'
  | 'SESSION_NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR';

function toFieldIssue(value: unknown): FieldIssue | null {
  if (typeof value !== 'object' || value === null) {return null;}
  const v = value as Record<string, unknown>;
  const field = typeof v.field === 'string' ? v.field : undefined;
  const customFieldId = typeof v.customFieldId === 'string' ? v.customFieldId : undefined;
  if ((field == null && customFieldId == null) || typeof v.code !== 'string') {return null;}
  return {
    field,
    customFieldId,
    name: typeof v.name === 'string' ? v.name : undefined,
    code: v.code,
    message: typeof v.message === 'string' ? v.message : '',
  };
}

function parseFieldIssues(raw: unknown): FieldIssue[] | undefined {
  if (!Array.isArray(raw)) {return undefined;}
  const valid = raw.map(toFieldIssue).filter((i): i is FieldIssue => i != null);
  return valid.length > 0 ? valid : undefined;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function parseValidationDetails(raw: unknown): {
  summary?: string | undefined;
  fieldIssues?: FieldIssue[] | undefined;
} {
  if (!Array.isArray(raw)) {return {};}
  const messages: string[] = [];
  const fieldIssues: FieldIssue[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      messages.push(item.trim());
      continue;
    }
    if (typeof item === 'object' && item !== null) {
      const rec = item as Record<string, unknown>;
      const msg = typeof rec.message === 'string' ? rec.message.trim() : '';
      const field = typeof rec.field === 'string' ? rec.field.trim() : undefined;
      if (msg) {
        messages.push(field && !msg.startsWith(field) ? `${field}: ${msg}` : msg);
      }
      if (field && msg) {
        fieldIssues.push({field, code: typeof rec.code === 'string' ? rec.code : 'VALIDATION_FAILED', message: msg});
      }
    }
  }
  return {
    summary: messages.length > 0 ? messages.slice(0, 3).join(' · ') : undefined,
    fieldIssues: fieldIssues.length > 0 ? fieldIssues : undefined,
  };
}

export function parseProblemDetails(body: unknown, httpStatus: number): ProblemDetails {
  if (typeof body !== 'object' || body === null) {
    return {
      type: 'about:blank',
      title: 'Unknown Error',
      status: httpStatus,
      detail: 'The server returned an unrecognised error body.',
    };
  }

  const b = body as Record<string, unknown>;
  // Backend envelope: {success:false, error:{...}, meta:{requestId}}
  const e = typeof b.error === 'object' && b.error !== null ? (b.error as Record<string, unknown>) : null;
  const meta = typeof b.meta === 'object' && b.meta !== null ? (b.meta as Record<string, unknown>) : null;
  const code = str(b.code) ?? str(e?.code);
  const rawDetail = str(b.detail) ?? str(e?.message) ?? str(e?.detail);
  const validation = parseValidationDetails(b.details ?? e?.details);
  const explicitFieldIssues = parseFieldIssues(b.fieldIssues) ?? parseFieldIssues(e?.fieldIssues);
  const detail =
    validation.summary != null && (code === 'VALIDATION_FAILED' || rawDetail === 'Request payload validation failed.' || rawDetail == null)
      ? validation.summary
      : rawDetail;

  return {
    type: str(b.type) ?? 'about:blank',
    title: str(b.title) ?? str(e?.code) ?? 'Unknown Error',
    status: typeof b.status === 'number' ? b.status : httpStatus,
    detail,
    instance: str(b.instance),
    code,
    requestId: str(b.requestId) ?? str(meta?.requestId),
    fieldIssues: explicitFieldIssues ?? validation.fieldIssues,
    extensions: e != null ? pickExtensions(e) : undefined,
  };
}

async function tryParseJsonBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json') && !contentType.includes('problem+json')) {
    return null;
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function extractProblemDetails(response: Response): Promise<ProblemDetails> {
  const body = await tryParseJsonBody(response);
  return parseProblemDetails(body, response.status);
}

export function isRefreshTokenFamilyExpired(problem: ProblemDetails): boolean {
  if (problem.status !== 401) {return false;}
  const code = problem.code as KnownErrorCode | undefined;
  return (
    code === 'REFRESH_TOKEN_EXPIRED' ||
    code === 'REFRESH_TOKEN_INVALID' ||
    code === 'REFRESH_TOKEN_REUSE_DETECTED' ||
    code === 'SESSION_NOT_FOUND'
  );
}

export function isPhoneVerificationRequired(problem: ProblemDetails): boolean {
  return problem.status === 403 && problem.code === 'PHONE_VERIFICATION_REQUIRED';
}

export function isStepUpRequired(problem: ProblemDetails): boolean {
  return problem.status === 403 && problem.code === 'REAUTH_REQUIRED';
}

export function isOrdinaryForbidden(problem: ProblemDetails): boolean {
  return (
    problem.status === 403 &&
    problem.code !== 'PHONE_VERIFICATION_REQUIRED' &&
    problem.code !== 'REAUTH_REQUIRED'
  );
}
