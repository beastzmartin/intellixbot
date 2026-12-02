import {
  ALL_ABILITIES,
  extractInvitationToken,
  nextStep,
  resolveCurrent,
  stepsFor,
} from '../../src/modules/onboarding/onboarding.rules';

const none = { invite: false, createDepartment: false, createTask: false, createProject: false };

describe('onboarding rules', () => {
  it('gives each track its own path', () => {
    expect(stepsFor('OWNER', ALL_ABILITIES)).toEqual([
      'WELCOME',
      'WORKSPACE',
      'BUSINESS',
      'TEAM',
      'FIRST_ACTION',
      'SUCCESS',
    ]);
    expect(stepsFor('PERSONAL', ALL_ABILITIES)).toEqual([
      'WELCOME',
      'WORKSPACE',
      'FIRST_ACTION',
      'SUCCESS',
    ]);
    expect(stepsFor('MEMBER', none)).toEqual(['WELCOME', 'PROFILE', 'SUCCESS']);
    expect(stepsFor('MEMBER', { ...none, invite: true, createTask: true })).toEqual([
      'WELCOME',
      'PROFILE',
      'TEAM',
      'FIRST_ACTION',
      'SUCCESS',
    ]);
  });

  it('never stands beyond an open step, and survives steps that disappear', () => {
    const steps = stepsFor('OWNER', ALL_ABILITIES);
    expect(nextStep(steps, 'FIRST_ACTION')).toBe('SUCCESS');
    expect(resolveCurrent(steps, 'TEAM', ['WELCOME'], [])).toBe('WORKSPACE');
    expect(resolveCurrent(steps, 'WORKSPACE', ['WELCOME', 'WORKSPACE'], ['BUSINESS'])).toBe(
      'WORKSPACE',
    );
    expect(resolveCurrent(steps, 'PROFILE', ['WELCOME'], [])).toBe('WORKSPACE');
    expect(resolveCurrent(steps, 'SUCCESS', ['WELCOME', 'WORKSPACE', 'BUSINESS', 'TEAM'], [])).toBe(
      'FIRST_ACTION',
    );
  });

  it('reads a token from a link or on its own and nothing else', () => {
    const t = 'a'.repeat(64);
    expect(extractInvitationToken(`https://x.co/invitations/accept?token=${t}&utm=1`)).toBe(t);
    expect(extractInvitationToken(` ${t} `)).toBe(t);
    for (const bad of ['', 'hello', 'https://x.co/', '?token=%E0%A4%A', "?token=' OR 1=1--"]) {
      expect(extractInvitationToken(bad)).toBeNull();
    }
  });
});
