import {
  parseProblemDetails,
  isRefreshTokenFamilyExpired,
  isPhoneVerificationRequired,
  isStepUpRequired,
  isOrdinaryForbidden,
  type ProblemDetails,
} from '../../src/api/problem-details';

describe('parseProblemDetails', () => {
  it('parses a well-formed RFC 7807 body', () => {
    const body = {
      type: 'https://errors.atmp.app/validation-error',
      title: 'Validation Error',
      status: 422,
      detail: 'Phone number is invalid.',
      code: 'VALIDATION_ERROR',
      requestId: 'req_abc123',
      fieldIssues: [{field: 'phone', code: 'INVALID_FORMAT', message: 'Must be E.164'}],
    };
    const result = parseProblemDetails(body, 422);
    expect(result.type).toBe('https://errors.atmp.app/validation-error');
    expect(result.code).toBe('VALIDATION_ERROR');
    expect(result.requestId).toBe('req_abc123');
    expect(result.fieldIssues).toHaveLength(1);
    expect(result.fieldIssues?.[0]?.field).toBe('phone');
  });

  it('returns about:blank for null body', () => {
    const result = parseProblemDetails(null, 500);
    expect(result.type).toBe('about:blank');
    expect(result.status).toBe(500);
  });

  it('returns about:blank for a non-JSON error string', () => {
    const result = parseProblemDetails('Internal Server Error', 500);
    expect(result.type).toBe('about:blank');
  });

  it('ignores fieldIssues entries with missing required fields', () => {
    const body = {
      type: 'about:blank',
      title: 'Error',
      status: 400,
      fieldIssues: [{field: 'email'}, {field: 'phone', code: 'REQUIRED', message: 'x'}],
    };
    const result = parseProblemDetails(body, 400);
    expect(result.fieldIssues).toHaveLength(1);
    expect(result.fieldIssues?.[0]?.code).toBe('REQUIRED');
  });

  it('uses the HTTP status when body status is missing', () => {
    const result = parseProblemDetails({type: 'about:blank', title: 'Error'}, 403);
    expect(result.status).toBe(403);
  });
});

describe('gate detection helpers', () => {
  const make401 = (code: string): ProblemDetails => ({
    type: 'about:blank',
    title: 'Unauthorized',
    status: 401,
    code,
  });

  const make403 = (code: string): ProblemDetails => ({
    type: 'about:blank',
    title: 'Forbidden',
    status: 403,
    code,
  });

  it('detects REFRESH_TOKEN_EXPIRED as family-expired', () => {
    expect(isRefreshTokenFamilyExpired(make401('REFRESH_TOKEN_EXPIRED'))).toBe(true);
  });

  it('detects REFRESH_TOKEN_REUSE_DETECTED as family-expired', () => {
    expect(isRefreshTokenFamilyExpired(make401('REFRESH_TOKEN_REUSE_DETECTED'))).toBe(true);
  });

  it('does not flag a generic 401 as family-expired', () => {
    expect(isRefreshTokenFamilyExpired(make401('UNAUTHORIZED'))).toBe(false);
  });

  it('detects PHONE_VERIFICATION_REQUIRED gate', () => {
    expect(isPhoneVerificationRequired(make403('PHONE_VERIFICATION_REQUIRED'))).toBe(true);
  });

  it('detects REAUTH_REQUIRED gate', () => {
    expect(isStepUpRequired(make403('REAUTH_REQUIRED'))).toBe(true);
  });

  it('classifies a plain 403 as ordinary forbidden', () => {
    const plain403: ProblemDetails = {type: 'about:blank', title: 'Forbidden', status: 403, code: 'FORBIDDEN'};
    expect(isOrdinaryForbidden(plain403)).toBe(true);
    expect(isPhoneVerificationRequired(plain403)).toBe(false);
    expect(isStepUpRequired(plain403)).toBe(false);
  });
});
