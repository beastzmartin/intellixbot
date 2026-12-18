/**
 * Root navigator.
 *
 * Order of gates (each renders nothing tenant-related until it passes):
 *  1. Session (Part 1): bootstrap, locked, restoring, offline, signed out.
 *  2. Account-wide phone gate (403 PHONE_VERIFICATION_REQUIRED, Part 2).
 *  3. Onboarding decision from GET /me/onboarding (`required`, Part 2). A failed
 *     check shows a retry surface; it never fails open.
 *  4. Workspace context (Part 3): pending, error, choose, no-workspace, or the
 *     tenant shell for a confirmed scope.
 *
 * Tenant routes sit in a Group keyed `${accountId}:${epoch}` (React Navigation
 * auth-flow pattern with navigationKey), so a scope change removes them and no
 * Back action, gesture or deferred route can return to an earlier workspace.
 */

import {NavigationContainer, DefaultTheme, DarkTheme} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, StatusBar} from 'react-native';

import {organizationAnswers} from '../access/organizationAnswers';
import type {OnboardingState} from '../api/responses';
import {useResolvedColorScheme, useTheme} from '../design/theme';
import {authCoordinator} from '../features/auth/coordinator';
import {fetchOnboardingState} from '../features/onboarding/operations';
import {OnboardingWizardScreen} from '../features/onboarding/screens/OnboardingWizardScreen';
import {ScopeContext, useShellState, workspaceContext} from '../features/workspaces';
import {
  ChooseWorkspaceScreen,
  NoWorkspaceScreen,
  ScopeErrorScreen,
  ShellPendingScreen,
} from '../features/workspaces/screens/ShellSurfaces';
import {WorkspaceSwitcherSheet} from '../features/workspaces/screens/WorkspaceSwitcherSheet';
import {clearAllOfflineCache} from '../infrastructure/offline/cacheStore';
import {outboxQueue} from '../infrastructure/offline/outboxQueue';
import {offlineSyncEngine} from '../infrastructure/offline/syncEngine';
import {BootstrapScreen} from '../screens/BootstrapScreen';
import {LockedScreen} from '../screens/LockedScreen';
import {OfflineScreen} from '../screens/OfflineScreen';
import {RestoringScreen} from '../screens/RestoringScreen';
import {SessionPhoneGateScreen} from '../screens/SessionPhoneGateScreen';
import {sessionManager} from '../session';
import type {SessionState} from '../session/types';

import {AuthNavigator} from './AuthNavigator';
import {AccountStackScreens, TenantNavigator} from './TenantNavigator';
import type {RootStackParamList} from './types';
import {useReducedMotion} from './useReducedMotion';

const Stack = createNativeStackNavigator<RootStackParamList>();

type Onboarding =
  | {status: 'unknown'}
  | {status: 'checking'; state: OnboardingState | null}
  | {status: 'required'; state: OnboardingState}
  | {status: 'failed'; message: string; state: OnboardingState | null}
  | {status: 'complete'};

function useSessionState(): SessionState {
  const [state, setState] = useState<SessionState>(sessionManager.getState());
  useEffect(() => sessionManager.subscribeToSessionChanges(setState), []);
  return state;
}

/**
 * Tenant routes render with the scope they were mounted for. While a removed
 * tenant screen animates out it keeps that (now stale) scope for rendering
 * only; its reads are already aborted and discarded by the scoped layer.
 */
function withMountedScope(Component: React.ComponentType): React.ComponentType {
  function Scoped(): React.JSX.Element | null {
    const shell = useShellState();
    const [mounted] = useState(shell.phase === 'ready' ? shell.scope : null);
    if (
      mounted == null ||
      shell.phase !== 'ready' ||
      shell.scope.epoch !== mounted.epoch ||
      shell.scope.accountId !== mounted.accountId ||
      shell.scope.workspaceId !== mounted.workspaceId
    ) {
      // Never render protected content from a previous workspace or revoked scope during transitions.
      return null;
    }
    return (
      <ScopeContext.Provider value={shell.scope}>
        <Component />
      </ScopeContext.Provider>
    );
  }
  Scoped.displayName = `withMountedScope(${Component.displayName ?? Component.name})`;
  return Scoped;
}

const TenantScreen = withMountedScope(TenantNavigator);
const SwitcherScreen = withMountedScope(WorkspaceSwitcherSheet);

function TenantAccountNavigator(): React.JSX.Element {
  return <AccountStackScreens withWorkspaceHeader={false} showBackToTenant />;
}
const TenantAccountScreen = withMountedScope(TenantAccountNavigator);

function OutsideAccountStack(): React.JSX.Element {
  return <AccountStackScreens withWorkspaceHeader={false} />;
}

export function RootNavigator(): React.JSX.Element {
  const session = useSessionState();
  const shell = useShellState();
  const tokens = useTheme();
  const scheme = useResolvedColorScheme();
  const reduced = useReducedMotion();
  const [onboarding, setOnboarding] = useState<Onboarding>({status: 'unknown'});
  const checkedSession = useRef<string | null>(null);

  const sessionId = session.status === 'ready' ? session.identity.sessionId : null;

  const checkOnboarding = useCallback(async () => {
    setOnboarding(prev => ({status: 'checking', state: 'state' in prev ? prev.state : null}));
    const r = await fetchOnboardingState();
    if (!r.ok) {
      setOnboarding(prev => ({
        status: 'failed',
        message: r.isNetworkError ? 'You are offline. Connect to continue.' : r.problem.detail ?? 'Setup status could not be checked.',
        state: 'state' in prev ? prev.state : null,
      }));
      return;
    }
    setOnboarding(r.data.required ? {status: 'required', state: r.data} : {status: 'complete'});
  }, []);

  const prevSessionStatus = useRef<SessionState['status']>(session.status);
  const lastAccountId = useRef<string | null>(
    session.status === 'ready' ||
      session.status === 'locked' ||
      session.status === 'phone-verification-required'
      ? session.identity.userId
      : null,
  );

  // Sign-out / lock / unexpected session expiry: isolate account state cleanly.
  useEffect(() => {
    const prevStatus = prevSessionStatus.current;
    prevSessionStatus.current = session.status;

    if (
      session.status === 'ready' ||
      session.status === 'locked' ||
      session.status === 'phone-verification-required'
    ) {
      if (session.identity.userId) {
        lastAccountId.current = session.identity.userId;
      }
      if (session.status === 'ready' && session.identity.userId) {
        void outboxQueue.resumeAuthPausedForAccount(session.identity.userId);
      }
    }

    if (session.status === 'locked') {
      void clearAllOfflineCache();
    }
    if (session.status === 'signed-out') {
      void clearAllOfflineCache();
      const explicitAccountId = sessionManager.consumeExplicitSignOutAccountId();
      if (explicitAccountId != null) {
        // Explicit user sign-out purges only that user's outbox/receipts without exposing to next account.
        void outboxQueue.clearForAccount(explicitAccountId);
      } else if (lastAccountId.current != null) {
        // Unexpected refresh expiry preserves pending punches in 'auth_required' state until re-auth.
        void outboxQueue.pauseAccountForReauth(lastAccountId.current);
      }
      lastAccountId.current = null;
      // Do not reset on initial bootstrap -> signed-out transition; child MethodPicker
      // effects fire before parent effects in the same commit and call loadProviders().
      if (prevStatus !== 'bootstrapping' && prevStatus !== 'signed-out') {
        authCoordinator.reset();
        // The sign-in screen's own load ran before this effect and was just discarded.
        void authCoordinator.loadProviders();
      }
      workspaceContext.stop();
      organizationAnswers.clear();
      checkedSession.current = null;
      setOnboarding({status: 'unknown'});
    }
  }, [session]);

  // Onboarding check once per session.
  useEffect(() => {
    if (sessionId == null || checkedSession.current === sessionId) {
      return;
    }
    checkedSession.current = sessionId;
    void checkOnboarding();
  }, [sessionId, checkOnboarding]);

  // Shell entry on Part 2's ready signal.
  useEffect(() => {
    if (sessionId != null && onboarding.status === 'complete') {
      workspaceContext.start(sessionId);
    }
  }, [sessionId, onboarding.status]);

  // Changed grants or a new scope invalidate organization answers too.
  useEffect(() => workspaceContext.onScopeChange(() => organizationAnswers.clear()), []);

  // Revalidate and resume pending offline sync on foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active' && sessionManager.getState().status === 'ready') {
        void workspaceContext.revalidate().then(() => {
          const wsState = workspaceContext.getState();
          if (wsState.phase === 'ready') {
            void offlineSyncEngine.flushScope(wsState.scope, {ignoreBackoff: true});
          }
        });
      }
    });
    return () => sub.remove();
  }, []);

  const baseTheme = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background: tokens.canvas,
      card: tokens.surface,
      border: tokens.hairline,
      text: tokens.textPrimary,
      primary: tokens.brandPrimary,
    },
  };

  const renderSessionScreens = (): React.ReactNode => {
    switch (session.status) {
      case 'bootstrapping':
        return <Stack.Screen name="Bootstrap" component={BootstrapScreen} />;
      case 'locked':
        return <Stack.Screen name="Locked" component={LockedScreen} />;
      case 'restoring':
        return <Stack.Screen name="Restoring" component={RestoringScreen} />;
      case 'offline':
        return <Stack.Screen name="Offline" component={OfflineScreen} />;
      case 'signed-out':
        return <Stack.Screen name="AuthFlow" component={AuthNavigator} options={{animationTypeForReplace: 'pop'}} />;
      case 'phone-verification-required':
        return <Stack.Screen name="PhoneGate" component={SessionPhoneGateScreen} />;
      case 'ready':
        return null;
    }
  };

  const renderReady = (): React.ReactNode => {
    if (onboarding.status === 'unknown' || (onboarding.status === 'checking' && onboarding.state == null)) {
      return <Stack.Screen name="Restoring" component={RestoringScreen} />;
    }
    if (onboarding.status !== 'complete') {
      return (
        <Stack.Screen name="Onboarding">
          {() => (
            <OnboardingWizardScreen
              initial={null}
              loadError={onboarding.status === 'failed' ? onboarding.message : null}
              onFinished={() => void checkOnboarding()}
            />
          )}
        </Stack.Screen>
      );
    }
    switch (shell.phase) {
      case 'idle':
      case 'loading':
      case 'switching':
        // Replaces tenant content instantly: no cross-fade over the previous workspace.
        return <Stack.Screen name="ShellPending" component={ShellPendingScreen} options={{animation: 'none'}} />;
      case 'error':
        return (
          <>
            <Stack.Screen name="ScopeError" component={ScopeErrorScreen} options={{animation: 'none'}} />
            <Stack.Screen name="OutsideAccount" component={OutsideAccountStack} />
          </>
        );
      case 'choose':
        return (
          <>
            <Stack.Screen name="ChooseWorkspace" component={ChooseWorkspaceScreen} />
            <Stack.Screen name="OutsideAccount" component={OutsideAccountStack} />
          </>
        );
      case 'no-workspace':
        return (
          <>
            <Stack.Screen name="NoWorkspace" component={NoWorkspaceScreen} />
            <Stack.Screen name="OutsideAccount" component={OutsideAccountStack} />
          </>
        );
      case 'ready':
        return (
          <Stack.Group navigationKey={`${shell.scope.accountId}:${shell.scope.epoch}`}>
            <Stack.Screen name="Tenant" component={TenantScreen} />
            <Stack.Screen
              name="TenantAccount"
              component={TenantAccountScreen}
              options={{
                gestureEnabled: true,
                contentStyle: {backgroundColor: tokens.canvas},
              }}
            />
            <Stack.Screen
              name="WorkspaceSwitcher"
              component={SwitcherScreen}
              options={{
                presentation: 'formSheet',
                sheetAllowedDetents: 'all',
                sheetGrabberVisible: true,
                gestureEnabled: true,
                contentStyle: {backgroundColor: tokens.canvas},
              }}
            />
          </Stack.Group>
        );
    }
  };

  return (
    <NavigationContainer theme={navTheme}>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} backgroundColor={tokens.canvas} />
      <Stack.Navigator
          screenOptions={{
            headerShown: false,
            animation: reduced ? 'none' : 'fade',
            animationDuration: 200,
            gestureEnabled: false,
            contentStyle: {backgroundColor: tokens.canvas},
          }}
        >
          {session.status === 'ready' ? renderReady() : renderSessionScreens()}
        </Stack.Navigator>
    </NavigationContainer>
  );
}
