import {parseAuthOutcome} from '../../src/features/auth/outcome';

describe('parseAuthOutcome (backend login.service / google-oauth.service shapes)', () => {
  it('maps LoginSuccess with a refresh token', () => {
    expect(
      parseAuthOutcome({
        mfaRequired: false,
        user: {id: 'u1', phoneNumber: '+91980', email: null, displayName: 'Sam'},
        session: {id: 's1'},
        tokens: {accessToken: 'a', refreshToken: 'r', expiresInSeconds: 900},
      }),
    ).toEqual({outcome: 'SESSION', accessToken: 'a', refreshToken: 'r', expiresIn: 900, sessionId: 's1', userId: 'u1', phone: '+91980'});
  });

  it('refuses a session without a refresh token (web clientPlatform)', () => {
    expect(
      parseAuthOutcome({user: {id: 'u1'}, session: {id: 's1'}, tokens: {accessToken: 'a', expiresInSeconds: 900}}),
    ).toEqual({outcome: 'SESSION_WITHOUT_REFRESH'});
  });

  it('maps MFA, phone gate, link and registration variants', () => {
    expect(parseAuthOutcome({mfaRequired: true, mfaToken: 't', mfaMethods: ['TOTP', 'RECOVERY_CODE'], expiresIn: 600})).toEqual({
      outcome: 'MFA_REQUIRED',
      mfaToken: 't',
      factors: ['totp', 'recovery_code'],
    });
    expect(
      parseAuthOutcome({mfaRequired: false, phoneVerificationRequired: true, phoneVerificationToken: 'p', hasPhoneOnFile: true, expiresIn: 1800}),
    ).toMatchObject({outcome: 'PHONE_VERIFY_GATE', phoneVerificationToken: 'p', hasPhoneOnFile: true});
    expect(
      parseAuthOutcome({kind: 'LINK_REQUIRED', linkToken: 'l', maskedEmail: 'a***@b.c', availableMethods: ['PASSWORD'], hasMfa: false, displayName: null}),
    ).toMatchObject({outcome: 'OAUTH_LINK_CHALLENGE', requiredProof: 'password', otpChannel: null});
    expect(parseAuthOutcome({registrationRequired: true, registrationToken: 'x'})).toMatchObject({outcome: 'REGISTRATION_REQUIRED'});
    expect(parseAuthOutcome({kind: 'REGISTER', result: {}})).toMatchObject({outcome: 'REGISTRATION_REQUIRED'});
  });

  it('returns null for anything else', () => {
    expect(parseAuthOutcome({hello: 'world'})).toBeNull();
  });
});
