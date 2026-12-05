/**
 * Auth flow navigator.
 *
 * A nested native stack that maps authCoordinator phase → screen.
 * Keeps the same conditional-rendering pattern as the root navigator so
 * screen transitions are always driven by coordinator state.
 *
 * Back gestures are disabled: navigation is entirely coordinator-driven.
 * The coordinator's goBackToMethodPicker() action provides programmatic back.
 */

import {createNativeStackNavigator} from '@react-navigation/native-stack';
import React, {useState, useEffect, useSyncExternalStore} from 'react';
import {Linking} from 'react-native';

import {motion, useTheme} from '../design/theme';
import {AccountFlowScreen} from '../features/auth/accountFlows/AccountFlowScreen';
import {accountFlowCoordinator} from '../features/auth/accountFlows/coordinator';
import {parseAccountLink} from '../features/auth/accountFlows/logic';
import {authCoordinator} from '../features/auth/coordinator';
import {AccountLinkScreen} from '../features/auth/screens/AccountLinkScreen';
import {EmailInputScreen} from '../features/auth/screens/EmailInputScreen';
import {EmailOtpVerifyScreen} from '../features/auth/screens/EmailOtpVerifyScreen';
import {MethodPickerScreen} from '../features/auth/screens/MethodPickerScreen';
import {MfaScreen} from '../features/auth/screens/MfaScreen';
import {OtpVerifyScreen} from '../features/auth/screens/OtpVerifyScreen';
import {PasswordScreen} from '../features/auth/screens/PasswordScreen';
import {PhoneGateScreen} from '../features/auth/screens/PhoneGateScreen';
import {PhoneInputScreen} from '../features/auth/screens/PhoneInputScreen';
import type {AuthCoordinatorState, AuthPhase} from '../features/auth/types';

import type {AuthStackParamList} from './types';
import {useReducedMotion} from './useReducedMotion';


const Stack = createNativeStackNavigator<AuthStackParamList>();

type AuthScreen = keyof AuthStackParamList;

function screenForPhase(phase: AuthPhase): AuthScreen {
  switch (phase) {
    case 'idle':
    case 'loading-providers':
    case 'method-picker':
    case 'google-signing':
    case 'completing':
      return 'MethodPicker';

    case 'phone-input':
    case 'otp-sending':
      return 'PhoneInput';

    case 'otp-verify':
      return 'OtpVerify';

    case 'email-input':
    case 'email-otp-sending':
      return 'EmailInput';

    case 'password-input':
    case 'password-sending':
      return 'Password';

    case 'email-otp-verify':
      return 'EmailOtpVerify';

    case 'link-consent':
    case 'link-verify':
      return 'AccountLink';

    case 'phone-gate-sending':
    case 'phone-gate-verify':
      return 'PreAuthPhoneGate';

    case 'mfa-verify':
      return 'Mfa';
  }
}

export function AuthNavigator(): React.JSX.Element {
  const [coordState, setCoordState] = useState<AuthCoordinatorState>(
    authCoordinator.getState(),
  );

  useEffect(() => {
    // Sync to current state in case it changed before effect ran
    setCoordState(authCoordinator.getState());
    return authCoordinator.subscribe(setCoordState);
  }, []);

  const accountFlow = useSyncExternalStore(l => accountFlowCoordinator.subscribe(l), accountFlowCoordinator.getState);

  // Repo unit 15: activation and invitation links open before any session exists.
  // The token goes straight into the coordinator's private field; it is never logged or stored.
  useEffect(() => {
    const handle = (url: string | null): void => {
      const link = url != null ? parseAccountLink(url) : null;
      if (link?.kind === 'activate') {
        void accountFlowCoordinator.beginActivation(link.token);
      } else if (link?.kind === 'invite') {
        void accountFlowCoordinator.beginInvitePreview(link.token);
      }
    };
    void Linking.getInitialURL().then(handle).catch(() => undefined);
    const sub = Linking.addEventListener('url', e => handle(e.url));
    return () => {
      sub.remove();
      accountFlowCoordinator.exit();
    };
  }, []);

  const tokens = useTheme();
  const reduced = useReducedMotion();
  const activeScreen: AuthScreen = accountFlow.flow != null && coordState.phase !== 'completing' && coordState.phase !== 'mfa-verify' ? 'AccountFlow' : screenForPhase(coordState.phase);

  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        // Reduce Motion swaps the slide for an instant change.
        animation: reduced ? 'none' : 'slide_from_right',
        animationDuration: motion.base,
        gestureEnabled: false,
        contentStyle: {backgroundColor: tokens.canvas},
      }}
    >
      {activeScreen === 'MethodPicker' && (
        <Stack.Screen name="MethodPicker" component={MethodPickerScreen} />
      )}
      {activeScreen === 'PhoneInput' && (
        <Stack.Screen name="PhoneInput" component={PhoneInputScreen} />
      )}
      {activeScreen === 'OtpVerify' && (
        <Stack.Screen name="OtpVerify" component={OtpVerifyScreen} />
      )}
      {activeScreen === 'EmailInput' && (
        <Stack.Screen name="EmailInput" component={EmailInputScreen} />
      )}
      {activeScreen === 'Password' && (
        <Stack.Screen name="Password" component={PasswordScreen} />
      )}
      {activeScreen === 'EmailOtpVerify' && (
        <Stack.Screen name="EmailOtpVerify" component={EmailOtpVerifyScreen} />
      )}
      {activeScreen === 'AccountLink' && (
        <Stack.Screen name="AccountLink" component={AccountLinkScreen} />
      )}
      {activeScreen === 'PreAuthPhoneGate' && (
        <Stack.Screen name="PreAuthPhoneGate" component={PhoneGateScreen} />
      )}
      {activeScreen === 'AccountFlow' && (
        <Stack.Screen name="AccountFlow" component={AccountFlowScreen} />
      )}
      {activeScreen === 'Mfa' && (
        <Stack.Screen name="Mfa" component={MfaScreen} />
      )}
    </Stack.Navigator>
  );
}
