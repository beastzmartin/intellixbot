/**
 * Auth flow navigator.
 *
 * Mounts the unified single-screen Login experience (`MethodPickerScreen` ->
 * `LoginScreen`) as the permanent sign-in route so every sign-in phase
 * (WhatsApp OTP, Password, Email Code, Google, OTP verify, MFA, Phone Gate,
 * Account Link) transitions seamlessly in-place with zero intermediate route
 * churn. Pre-session account flows (registration, password recovery, account
 * activation, invitation preview) push cleanly on top and pop right back to the
 * preserved login screen on exit.
 */

import {createNativeStackNavigator} from '@react-navigation/native-stack';
import React, {useEffect, useState, useSyncExternalStore} from 'react';
import {Linking} from 'react-native';

import {motion, useTheme} from '../design/theme';
import {AccountFlowScreen} from '../features/auth/accountFlows/AccountFlowScreen';
import {accountFlowCoordinator} from '../features/auth/accountFlows/coordinator';
import {parseAccountLink} from '../features/auth/accountFlows/logic';
import {authCoordinator} from '../features/auth/coordinator';
import {MethodPickerScreen} from '../features/auth/screens/MethodPickerScreen';
import type {AuthCoordinatorState} from '../features/auth/types';

import type {AuthStackParamList} from './types';
import {useReducedMotion} from './useReducedMotion';

const Stack = createNativeStackNavigator<AuthStackParamList>();

export function AuthNavigator(): React.JSX.Element {
  const [coordState, setCoordState] = useState<AuthCoordinatorState>(
    authCoordinator.getState(),
  );

  useEffect(() => {
    setCoordState(authCoordinator.getState());
    return authCoordinator.subscribe(setCoordState);
  }, []);

  const accountFlow = useSyncExternalStore(
    l => accountFlowCoordinator.subscribe(l),
    accountFlowCoordinator.getState,
  );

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
  const showAccountFlow =
    accountFlow.flow != null &&
    coordState.phase !== 'completing' &&
    coordState.phase !== 'mfa-verify';

  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        animation: reduced ? 'none' : 'slide_from_bottom',
        animationDuration: motion.base,
        gestureEnabled: false,
        contentStyle: {backgroundColor: tokens.canvas},
      }}
    >
      <Stack.Screen name="MethodPicker" component={MethodPickerScreen} />
      {showAccountFlow && (
        <Stack.Screen name="AccountFlow" component={AccountFlowScreen} />
      )}
    </Stack.Navigator>
  );
}
