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
import React, {useState, useEffect} from 'react';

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

  const activeScreen = screenForPhase(coordState.phase);

  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        animationDuration: 200,
        gestureEnabled: false,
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
      {activeScreen === 'Mfa' && (
        <Stack.Screen name="Mfa" component={MfaScreen} />
      )}
    </Stack.Navigator>
  );
}
