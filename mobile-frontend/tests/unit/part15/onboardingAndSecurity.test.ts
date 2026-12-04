/**
 * Repo unit 15 — onboarding wizard transitions, TOTP confirmation, one-time
 * recovery code display, and the screen-privacy disclosure.
 */

import {groupSecret, initialMfa, isTotpCode, mfaReducer, type MfaFlow} from '../../../src/features/account/mfaFlow';
import {WizardStateSchema, type WizardState} from '../../../src/features/onboarding/schemas';
import {draftFor, onboardingError, validateStep, wizardView} from '../../../src/features/onboarding/wizard';
import {describeCoverage} from '../../../src/infrastructure/security/screenPrivacy';

const base: WizardState = {
  required: true,
  status: 'IN_PROGRESS',
  track: 'OWNER',
  steps: ['WELCOME', 'WORKSPACE', 'BUSINESS', 'TEAM', 'FIRST_ACTION', 'SUCCESS'],
  currentStep: 'WELCOME',
  completedSteps: [],
  skippedSteps: [],
  draft: {},
  profile: {displayName: 'Asha', timezone: 'UTC', termsAccepted: true},
  workspace: null,
  invitations: [],
  permissions: {invite: true, createDepartment: true, createTask: true, createProject: true, createWorkspace: true, updateWorkspace: false},
};

describe('onboarding wizard', () => {
  it('parses the live server shapes (in progress and finished)', () => {
    expect(WizardStateSchema.safeParse(base).success).toBe(true);
    expect(WizardStateSchema.safeParse({required: false, status: 'COMPLETED', redirectTo: '/dashboard', track: 'OWNER', workspaceId: 'w', firstAction: {type: 'TASK', id: 't', title: 'x'}}).success).toBe(true);
    expect(WizardStateSchema.safeParse({required: false, status: 'NOT_APPLICABLE', redirectTo: '/client-portal'}).success).toBe(true);
  });

  it('shows exactly the step the server names, with its position', () => {
    const v = wizardView({...base, currentStep: 'BUSINESS', completedSteps: ['WELCOME', 'WORKSPACE']});
    expect(v).toMatchObject({kind: 'step', step: 'BUSINESS', position: 3, total: 5, canSkip: true, previous: 'WORKSPACE'});
  });

  it('welcome cannot be skipped; profile only when a name exists', () => {
    expect(wizardView(base)).toMatchObject({step: 'WELCOME', canSkip: false, previous: null});
    const member: WizardState = {...base, track: 'MEMBER', steps: ['WELCOME', 'PROFILE', 'SUCCESS'], currentStep: 'PROFILE'};
    expect(wizardView(member)).toMatchObject({canSkip: true});
    expect(wizardView({...member, profile: {displayName: ''}})).toMatchObject({canSkip: false});
  });

  it('is done when the server says onboarding is no longer required (after restart too)', () => {
    expect(wizardView({...base, required: false, status: 'COMPLETED'})).toEqual({kind: 'done'});
    expect(wizardView({required: false, status: 'NOT_APPLICABLE'})).toEqual({kind: 'done'});
  });

  it('offers first-action types the server permits and joining when invited', () => {
    expect(wizardView({...base, currentStep: 'FIRST_ACTION', permissions: {...(base.permissions as NonNullable<WizardState['permissions']>), createProject: false}})).toMatchObject({firstActionTypes: ['TASK']});
    expect(wizardView({...base, currentStep: 'WORKSPACE', invitations: [{id: 'i', workspace: {id: 'w', name: 'Ops'}}]})).toMatchObject({canJoin: true});
  });

  it('restores saved drafts as strings only', () => {
    expect(draftFor({...base, draft: {WORKSPACE: {name: 'Draft', size: 4}}}, 'WORKSPACE')).toEqual({name: 'Draft'});
    expect(draftFor(base, 'BUSINESS')).toEqual({});
  });

  it('refuses inputs the server would reject and explains server codes', () => {
    expect(validateStep('WORKSPACE', {name: 'x'})).toMatch(/Name your workspace/);
    expect(validateStep('WORKSPACE', {name: 'Ops'})).toBeNull();
    expect(validateStep('TEAM', {})).toBeNull();
    expect(onboardingError('ONBOARDING_STEP_REQUIRED', undefined)).toMatch(/can’t be skipped/);
    expect(onboardingError('ONBOARDING_BUSY', undefined)).toMatch(/still being saved/);
  });
});

describe('TOTP flow', () => {
  const run = (events: Parameters<typeof mfaReducer>[1][], start: MfaFlow = initialMfa(false)): MfaFlow => events.reduce(mfaReducer, start);

  it('setup → confirm → recovery codes shown once → on', () => {
    const scan = run([{type: 'began', secret: 'JBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/x'}]);
    expect(scan.kind).toBe('scan');
    const codes = mfaReducer(scan, {type: 'confirmed', recoveryCodes: ['a1', 'b2']});
    expect(codes).toEqual({kind: 'codes', codes: ['a1', 'b2'], afterwards: 'on'});
    const on = mfaReducer(codes, {type: 'acknowledged'});
    expect(on).toEqual({kind: 'on'});
    // Codes cannot be shown again without regenerating.
    expect(mfaReducer(on, {type: 'acknowledged'})).toEqual({kind: 'on'});
    expect(JSON.stringify(on)).not.toContain('a1');
  });

  it('confirmation is ignored unless a setup is in progress', () => {
    expect(mfaReducer({kind: 'off'}, {type: 'confirmed', recoveryCodes: ['x']})).toEqual({kind: 'off'});
  });

  it('leaving forgets the secret and the codes', () => {
    const scan = run([{type: 'began', secret: 'SECRETSECRET', otpauthUrl: 'otpauth://totp/x'}]);
    const left = mfaReducer(scan, {type: 'leave', serverEnabled: false});
    expect(left).toEqual({kind: 'off'});
    expect(JSON.stringify(left)).not.toContain('SECRET');
    const codes = mfaReducer({kind: 'on'}, {type: 'regenerated', recoveryCodes: ['c3']});
    expect(mfaReducer(codes, {type: 'leave', serverEnabled: true})).toEqual({kind: 'on'});
  });

  it('disable only from on', () => {
    expect(mfaReducer({kind: 'on'}, {type: 'disabled'})).toEqual({kind: 'off'});
    expect(mfaReducer({kind: 'off'}, {type: 'disabled'})).toEqual({kind: 'off'});
  });

  it('formats the key and checks codes', () => {
    expect(groupSecret('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
    expect(isTotpCode('123 456')).toBe(true);
    expect(isTotpCode('12345')).toBe(false);
  });
});

describe('screen privacy disclosure', () => {
  it('discloses missing capture blocking per platform and stays silent when blocked', () => {
    expect(describeCoverage('android', false)).toMatch(/not blocked.*recent-apps/s);
    expect(describeCoverage('ios', false)).toMatch(/not blocked.*app switcher/s);
    expect(describeCoverage('ios', true)).toBeNull();
  });
});
