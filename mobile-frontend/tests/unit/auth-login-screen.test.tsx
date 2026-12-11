import * as fs from 'node:fs';
import * as path from 'node:path';

import {cleanup, fireEvent, render, within} from '@testing-library/react-native';
import React from 'react';
import * as RN from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {resetEnvironmentForTesting} from '../../src/config/environment';
import {setThemePreference} from '../../src/design/theme';
import type {AuthFlowActions} from '../../src/features/auth/hooks/useAuthFlow';
import {LoginScreen} from '../../src/features/auth/screens/LoginScreen';
import {MfaScreen} from '../../src/features/auth/screens/MfaScreen';
import type {AuthCoordinatorState} from '../../src/features/auth/types';
import {setHapticsAdapter, type HapticKind} from '../../src/infrastructure/haptics/hapticsAdapter';

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {configure: jest.fn(), signIn: jest.fn(), signOut: jest.fn().mockResolvedValue(undefined)},
}));

const mockUseReducedMotion = jest.fn(() => false);
jest.mock('../../src/design/useReducedMotion', () => ({
  useReducedMotion: () => mockUseReducedMotion(),
}));

const mockUseAuthFlow = jest.fn<{state: AuthCoordinatorState; actions: AuthFlowActions}, []>();
jest.mock('../../src/features/auth/hooks/useAuthFlow', () => ({
  useAuthFlow: () => mockUseAuthFlow(),
}));

const mockBeginRegistration = jest.fn().mockResolvedValue(undefined);
const mockBeginRecovery = jest.fn().mockResolvedValue(undefined);
jest.mock('../../src/features/auth/accountFlows/coordinator', () => ({
  accountFlowCoordinator: {
    beginRegistration: (...args: unknown[]) => mockBeginRegistration(...args),
    beginRecovery: (...args: unknown[]) => mockBeginRecovery(...args),
  },
}));

const SAFE_METRICS = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 44, bottom: 34, left: 0, right: 0},
};

function makeState(over: Partial<AuthCoordinatorState> = {}): AuthCoordinatorState {
  return {
    phase: 'method-picker',
    providers: [
      {id: 'whatsapp_otp', enabled: true},
      {id: 'email_password', enabled: true},
      {id: 'email_otp', enabled: true},
      {id: 'google', enabled: true},
    ],
    registrationEnabled: true,
    maskedDestination: null,
    otpChannel: null,
    otpExpiresAt: null,
    resendAvailableAt: null,
    currentEmail: null,
    emailMethod: null,
    linkChallengeDisplay: null,
    mfaFactors: null,
    error: null,
    submitting: false,
    ...over,
  };
}

function makeActions(over: Partial<AuthFlowActions> = {}): AuthFlowActions {
  return {
    loadProviders: jest.fn().mockResolvedValue(undefined),
    selectWhatsApp: jest.fn(),
    selectEmailPassword: jest.fn(),
    selectEmailOtp: jest.fn(),
    goBack: jest.fn(),
    submitPhone: jest.fn().mockResolvedValue(undefined),
    resendOtp: jest.fn().mockResolvedValue(undefined),
    submitOtp: jest.fn().mockResolvedValue(undefined),
    setEmail: jest.fn(),
    submitEmail: jest.fn().mockResolvedValue(undefined),
    goBackToEmailInput: jest.fn(),
    submitEmailPassword: jest.fn().mockResolvedValue(undefined),
    submitEmailForOtp: jest.fn().mockResolvedValue(undefined),
    submitEmailOtp: jest.fn().mockResolvedValue(undefined),
    signInWithGoogle: jest.fn().mockResolvedValue(undefined),
    confirmLink: jest.fn().mockResolvedValue(undefined),
    cancelLink: jest.fn().mockResolvedValue(undefined),
    submitLinkProof: jest.fn().mockResolvedValue(undefined),
    startPhoneGate: jest.fn().mockResolvedValue(undefined),
    submitPhoneGateOtp: jest.fn().mockResolvedValue(undefined),
    submitMfa: jest.fn().mockResolvedValue(undefined),
    reset: jest.fn(),
    ...over,
  };
}

function renderLogin(width = 390, height = 844, fontScale = 1) {
  jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({width, height, scale: 2, fontScale});
  const metrics = {frame: {x: 0, y: 0, width, height}, insets: {top: 20, bottom: 20, left: 0, right: 0}};
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <LoginScreen />
    </SafeAreaProvider>,
  );
}

describe('Graphite 2.0 Single-Screen LoginScreen & Auth flows', () => {
  let haptics: HapticKind[] = [];

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseReducedMotion.mockReturnValue(false);
    resetEnvironmentForTesting({googleWebClientId: 'google-web-client'});
    setThemePreference('light');
    haptics = [];
    setHapticsAdapter({isAvailable: () => true, trigger: kind => haptics.push(kind)});
    mockUseAuthFlow.mockReturnValue({state: makeState(), actions: makeActions()});
  });

  afterEach(() => {
    cleanup();
    setThemePreference('system');
    setHapticsAdapter(null);
    jest.restoreAllMocks();
  });

  it('switches instantaneously between WhatsApp, Password and Email Code via <Segmented>', () => {
    const actions = makeActions();
    mockUseAuthFlow.mockReturnValue({state: makeState(), actions});
    const ui = renderLogin();

    expect(ui.getByLabelText('Sign-in method')).toBeTruthy();
    expect(ui.getByText('WhatsApp number')).toBeTruthy();
    expect(ui.getByText('Send WhatsApp code')).toBeTruthy();
    expect(ui.getByText('Continue with Google')).toBeTruthy();
    expect(ui.getByText('Create account')).toBeTruthy();

    fireEvent.press(ui.getByRole('tab', {name: 'Password'}));
    expect(haptics).toContain('selection');
    expect(ui.getByLabelText('Email or mobile number')).toBeTruthy();
    expect(ui.getByLabelText('Password')).toBeTruthy();
    expect(ui.getByLabelText('Forgot password?')).toBeTruthy();
    expect(ui.getByRole('button', {name: 'Sign in'})).toBeTruthy();

    fireEvent.press(ui.getByRole('tab', {name: 'Email Code'}));
    expect(ui.getByLabelText('Email address')).toBeTruthy();
    expect(ui.getByRole('button', {name: 'Send email code'})).toBeTruthy();
  });

  it('provides accessible Show/Hide password toggle, clears password on switch & 401 while keeping identifier, and wires Forgot password?', () => {
    let currentState = makeState();
    const actions = makeActions({
      submitEmailPassword: jest.fn().mockResolvedValue(undefined),
    });
    mockUseAuthFlow.mockImplementation(() => ({state: currentState, actions}));
    const ui = renderLogin();

    fireEvent.press(ui.getByRole('tab', {name: 'Password'}));
    const idField = ui.getByTestId('login-password-identifier');
    const pwField = ui.getByTestId('login-password-input');

    fireEvent.changeText(idField, 'sam@example.com');
    fireEvent.changeText(pwField, 'Secret123');
    expect(ui.getByTestId('login-password-input').props.secureTextEntry).toBe(true);

    fireEvent.press(ui.getByRole('button', {name: 'Show password'}));
    expect(ui.getByTestId('login-password-input').props.secureTextEntry).toBe(false);
    expect(ui.getByRole('button', {name: 'Hide password'})).toBeTruthy();

    // Switching tab and returning clears ephemeral password while preserving identifier
    fireEvent.press(ui.getByRole('tab', {name: 'WhatsApp'}));
    fireEvent.press(ui.getByRole('tab', {name: 'Password'}));
    expect(ui.getByTestId('login-password-input').props.value).toBe('');
    expect(ui.getByTestId('login-password-identifier').props.value).toBe('sam@example.com');

    // Submit valid password, simulate 401 failure -> clears password, keeps identifier, shows Notice
    fireEvent.changeText(ui.getByTestId('login-password-input'), 'WrongPass1');
    fireEvent.press(ui.getByRole('button', {name: 'Sign in'}));
    expect(actions.submitEmailPassword).toHaveBeenCalledWith('sam@example.com', 'WrongPass1');

    currentState = makeState({phase: 'password-sending', submitting: true});
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );

    currentState = makeState({
      phase: 'password-input',
      submitting: false,
      error: 'The email, mobile number, or password is incorrect.',
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );

    expect(ui.getByText('The email, mobile number, or password is incorrect.')).toBeTruthy();
    expect(ui.getByTestId('login-password-input').props.value).toBe('');
    expect(ui.getByTestId('login-password-identifier').props.value).toBe('sam@example.com');
    expect(haptics).toContain('warning');

    fireEvent.press(ui.getByRole('button', {name: 'Forgot password?'}));
    expect(mockBeginRecovery).toHaveBeenCalledTimes(1);

    fireEvent.press(ui.getByRole('button', {name: 'Create account'}));
    expect(mockBeginRegistration).toHaveBeenCalledTimes(1);
  });

  it('validates phone & email inline on blur/submit and supports keyboard Return submit', () => {
    const actions = makeActions();
    mockUseAuthFlow.mockReturnValue({state: makeState(), actions});
    const ui = renderLogin();

    // WhatsApp invalid submit
    fireEvent.press(ui.getByRole('button', {name: 'Send WhatsApp code'}));
    expect(ui.getByText('Enter your WhatsApp number.')).toBeTruthy();
    expect(actions.submitPhone).not.toHaveBeenCalled();

    // WhatsApp valid submit with IN (+91) default
    const phoneInput = ui.getByTestId('phone-input');
    expect(ui.getByText('+91')).toBeTruthy();
    fireEvent.changeText(phoneInput, '9876543210');
    fireEvent(phoneInput, 'submitEditing');
    expect(actions.submitPhone).toHaveBeenCalledWith('+919876543210');

    // Password mode accepts mobile number too
    fireEvent.press(ui.getByRole('tab', {name: 'Password'}));
    const idField = ui.getByTestId('login-password-identifier');
    fireEvent.changeText(idField, 'bad@');
    fireEvent(idField, 'blur');
    expect(ui.getByText('Enter a valid email address.')).toBeTruthy();

    fireEvent.changeText(idField, '+919876543210');
    fireEvent.changeText(ui.getByTestId('login-password-input'), 'Pass@123');
    fireEvent(ui.getByTestId('login-password-input'), 'submitEditing');
    expect(actions.submitEmailPassword).toHaveBeenCalledWith('+919876543210', 'Pass@123');

    // Email Code mode validation + submitEditing
    fireEvent.press(ui.getByRole('tab', {name: 'Email Code'}));
    const emailInput = ui.getByTestId('login-email-otp-input');
    fireEvent.changeText(emailInput, 'not-valid');
    fireEvent(emailInput, 'blur');
    expect(ui.getByText('Enter a valid email address.')).toBeTruthy();
    fireEvent.changeText(emailInput, 'user@company.com');
    fireEvent(emailInput, 'submitEditing');
    expect(actions.submitEmailForOtp).toHaveBeenCalledWith('user@company.com');
  });

  it('handles loading skeleton, provider failure retry, single-method, Google-only, and registration disabled states', () => {
    const actions = makeActions();
    mockUseAuthFlow.mockReturnValue({
      state: makeState({phase: 'loading-providers', providers: null, submitting: true}),
      actions,
    });
    const ui = renderLogin();
    expect(ui.getByLabelText('Loading sign-in options')).toBeTruthy();

    // Provider fetch failed -> ScreenState + Retry
    mockUseAuthFlow.mockReturnValue({
      state: makeState({phase: 'method-picker', providers: [], error: 'No connection. Check your network and try again.'}),
      actions,
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );
    expect(ui.getByText('Unable to load sign-in options')).toBeTruthy();
    fireEvent.press(ui.getByRole('button', {name: 'Try again'}));
    expect(actions.loadProviders).toHaveBeenCalled();

    // Single credential method -> hides <Segmented>; registration disabled -> hides Create account
    mockUseAuthFlow.mockReturnValue({
      state: makeState({
        providers: [
          {id: 'whatsapp_otp', enabled: true},
          {id: 'email_password', enabled: false},
          {id: 'email_otp', enabled: false},
          {id: 'google', enabled: false},
        ],
        registrationEnabled: false,
      }),
      actions,
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );
    expect(ui.queryByLabelText('Sign-in method')).toBeNull();
    expect(ui.queryByText('Continue with Google')).toBeNull();
    expect(ui.queryByText('Create account')).toBeNull();
    expect(ui.getByText('Send WhatsApp code')).toBeTruthy();

    // Google-only -> hides credential form & divider, elevates Google button
    mockUseAuthFlow.mockReturnValue({
      state: makeState({
        providers: [
          {id: 'whatsapp_otp', enabled: false},
          {id: 'email_password', enabled: false},
          {id: 'email_otp', enabled: false},
          {id: 'google', enabled: true},
        ],
        registrationEnabled: true,
      }),
      actions,
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );
    expect(ui.queryByLabelText('Sign-in method')).toBeNull();
    expect(ui.queryByText('or')).toBeNull();
    expect(ui.getByRole('button', {name: 'Continue with Google'})).toBeTruthy();
  });

  it('anchors OTP verification inside a <Sheet> with Edit destination preservation, timers, error shake, and auto-submit', () => {
    const now = Date.now();
    const actions = makeActions();
    let currentState = makeState({
      phase: 'otp-verify',
      otpChannel: 'whatsapp',
      maskedDestination: '+91 ••••• ••210',
      otpExpiresAt: now + 295_000,
      resendAvailableAt: now + 45_000,
    });
    mockUseAuthFlow.mockImplementation(() => ({state: currentState, actions}));
    const ui = renderLogin();

    // Type phone first, then open OTP sheet via state update; here verify Edit calls goBack
    expect(ui.getByText('Enter 6-digit code')).toBeTruthy();
    expect(ui.getByText('Sent via WhatsApp to')).toBeTruthy();
    expect(ui.getByText('+91 ••••• ••210')).toBeTruthy();
    expect(ui.getByText(/Code expires in 04:5/)).toBeTruthy();
    expect(ui.getByText(/Resend in 4/)).toBeTruthy();

    // Auto-submits on 6th digit
    fireEvent.changeText(ui.getByTestId('otp-input'), '123456');
    expect(actions.submitOtp).toHaveBeenCalledWith('123456');

    // Error state clears code and shows Notice
    currentState = makeState({
      phase: 'otp-verify',
      otpChannel: 'whatsapp',
      maskedDestination: '+91 ••••• ••210',
      otpExpiresAt: now + 290_000,
      resendAvailableAt: now - 1000,
      error: 'Invalid verification code.',
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );
    expect(ui.getByText('Invalid verification code.')).toBeTruthy();
    expect(ui.getByTestId('otp-input').props.value).toBe('');
    expect(haptics).toContain('warning');

    // Resend available now
    fireEvent.press(ui.getByRole('button', {name: 'Resend code'}));
    expect(actions.resendOtp).toHaveBeenCalledTimes(1);

    // Edit destination button returns to WhatsApp input
    fireEvent.press(ui.getByRole('button', {name: 'Edit WhatsApp number'}));
    expect(actions.goBack).toHaveBeenCalledTimes(1);
  });

  it('fixes MFA recovery_code input to accept alphanumeric + hyphens in both Sheet and MfaScreen', () => {
    const actions = makeActions();
    mockUseAuthFlow.mockReturnValue({
      state: makeState({
        phase: 'mfa-verify',
        mfaFactors: ['totp', 'recovery_code'],
      }),
      actions,
    });
    const ui = renderLogin();

    expect(ui.getByText('Two-factor verification')).toBeTruthy();
    fireEvent.changeText(ui.getByTestId('otp-input'), '654321');
    expect(actions.submitMfa).toHaveBeenCalledWith('totp', '654321');

    fireEvent.press(ui.getByRole('tab', {name: 'Recovery Code'}));
    const recoveryField = ui.getByTestId('mfa-recovery-input');
    fireEvent.changeText(recoveryField, 'ABCD-EFGH');
    fireEvent.press(ui.getByRole('button', {name: 'Verify'}));
    expect(actions.submitMfa).toHaveBeenCalledWith('recovery_code', 'ABCD-EFGH');

    // Standalone MfaScreen also renders the exact fixed recovery input
    cleanup();
    const standalone = render(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <MfaScreen />
      </SafeAreaProvider>,
    );
    fireEvent.press(within(standalone.root).getByRole('tab', {name: 'Recovery Code'}));
    fireEvent.changeText(standalone.getByTestId('mfa-recovery-input'), 'WXYZ-1234');
    fireEvent.press(standalone.getByRole('button', {name: 'Verify'}));
    expect(actions.submitMfa).toHaveBeenCalledWith('recovery_code', 'WXYZ-1234');
  });

  it('handles Pre-Auth Phone Gate and Google Account Link flows in-place', () => {
    const actions = makeActions();
    let currentState = makeState({phase: 'phone-gate-sending'});
    mockUseAuthFlow.mockImplementation(() => ({state: currentState, actions}));
    const ui = renderLogin();

    expect(ui.getByText('Verify your phone number')).toBeTruthy();
    expect(ui.getByLabelText('Sending verification code')).toBeTruthy();

    currentState = makeState({
      phase: 'phone-gate-verify',
      maskedDestination: '+91 ••••• ••999',
      resendAvailableAt: Date.now() + 30_000,
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );
    fireEvent.changeText(ui.getByTestId('otp-input'), '777888');
    expect(actions.submitPhoneGateOtp).toHaveBeenCalledWith('777888');

    // Google Account Link consent -> password proof with eye toggle
    currentState = makeState({
      phase: 'link-consent',
      linkChallengeDisplay: {
        maskedExistingIdentifier: 's***@company.com',
        requiredProof: 'password',
        providerLabel: 'Google',
      },
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );
    expect(ui.getByText('Link your accounts')).toBeTruthy();
    fireEvent.press(ui.getByRole('button', {name: 'Continue to verify'}));
    expect(actions.confirmLink).toHaveBeenCalledTimes(1);

    currentState = makeState({
      phase: 'link-verify',
      linkChallengeDisplay: {
        maskedExistingIdentifier: 's***@company.com',
        requiredProof: 'password',
        providerLabel: 'Google',
      },
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );
    expect(ui.getByText('Confirm your identity')).toBeTruthy();
    fireEvent.changeText(ui.getByLabelText('Password'), 'LinkPass!9');
    fireEvent.press(ui.getByRole('button', {name: 'Confirm & link'}));
    expect(actions.submitLinkProof).toHaveBeenCalledWith({password: 'LinkPass!9'});
  });

  it.each([
    ['light', 320, 720, 1],
    ['light', 390, 844, 1],
    ['dark', 430, 932, 1],
    ['dark', 768, 1024, 1],
    ['light', 320, 720, 2],
  ] as const)('renders cleanly across %s theme at %dx%d (fontScale=%d)', (scheme, width, height, fontScale) => {
    setThemePreference(scheme);
    jest.spyOn(RN, 'useColorScheme').mockReturnValue(scheme);
    const ui = renderLogin(width, height, fontScale);
    expect(ui.getByLabelText('Sign-in method')).toBeTruthy();
    expect(ui.getByRole('button', {name: 'Send WhatsApp code'})).toBeTruthy();
  });

  it('skips shake and cross-fade animations when useReducedMotion is enabled', () => {
    mockUseReducedMotion.mockReturnValue(true);
    const timingSpy = jest.spyOn(RN.Animated, 'timing');
    const actions = makeActions();
    let currentState = makeState();
    mockUseAuthFlow.mockImplementation(() => ({state: currentState, actions}));
    const ui = renderLogin();

    fireEvent.press(ui.getByRole('tab', {name: 'Password'}));
    expect(timingSpy).not.toHaveBeenCalled();

    currentState = makeState({
      phase: 'otp-verify',
      otpChannel: 'whatsapp',
      maskedDestination: '+91 ••••• ••210',
      error: 'Wrong code',
    });
    ui.rerender(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <LoginScreen />
      </SafeAreaProvider>,
    );
    expect(timingSpy).not.toHaveBeenCalled();
  });

  it('keeps src/features/auth free of raw hex literals and raw RN Text imports', () => {
    const authRoot = path.resolve(__dirname, '../../src/features/auth');
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
      });

    for (const file of walk(authRoot)) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(content).not.toMatch(/import\s*\{[^}]*\bText\b[^}]*\}\s*from\s*['"]react-native['"]/);
    }
  });
});
