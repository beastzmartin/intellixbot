/**
 * React hook wrapping the auth coordinator for use in function components.
 *
 * Returns the current coordinator state plus stable action references.
 * Components never import the coordinator singleton directly.
 */

import {useState, useEffect, useCallback, useRef} from 'react';

import {authCoordinator} from '../coordinator';
import type {AuthCoordinatorState} from '../types';

export interface AuthFlowActions {
  loadProviders: () => Promise<void>;
  selectWhatsApp: () => void;
  selectEmailPassword: () => void;
  selectEmailOtp: () => void;
  goBack: () => void;
  submitPhone: (e164Phone: string) => Promise<void>;
  resendOtp: () => Promise<void>;
  submitOtp: (code: string) => Promise<void>;
  setEmail: (email: string) => void;
  submitEmail: (email: string) => Promise<void>;
  goBackToEmailInput: () => void;
  submitEmailPassword: (email: string, password: string) => Promise<void>;
  submitEmailForOtp: (email: string) => Promise<void>;
  submitEmailOtp: (code: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  confirmLink: () => Promise<void>;
  cancelLink: () => Promise<void>;
  submitLinkProof: (proof: {password?: string; otpCode?: string}) => Promise<void>;
  startPhoneGate: () => Promise<void>;
  submitPhoneGateOtp: (code: string) => Promise<void>;
  submitMfa: (factor: string, code: string) => Promise<void>;
  reset: () => void;
}

export function useAuthFlow(): {
  state: AuthCoordinatorState;
  actions: AuthFlowActions;
} {
  const [state, setState] = useState<AuthCoordinatorState>(
    authCoordinator.getState,
  );

  useEffect(() => {
    // Sync to current state in case it changed before this effect ran
    setState(authCoordinator.getState());
    return authCoordinator.subscribe(setState);
  }, []);

  // Stable action refs — these never change identity so callers may safely
  // use them in dependency arrays.
  const actionsRef = useRef<AuthFlowActions>({
    loadProviders: () => authCoordinator.loadProviders(),
    selectWhatsApp: () => authCoordinator.selectWhatsApp(),
    selectEmailPassword: () => authCoordinator.selectEmailPassword(),
    selectEmailOtp: () => authCoordinator.selectEmailOtp(),
    goBack: () => authCoordinator.goBackToMethodPicker(),
    submitPhone: (e164Phone) => authCoordinator.submitPhone(e164Phone),
    resendOtp: () => authCoordinator.resendOtp(),
    submitOtp: (code) => authCoordinator.submitOtp(code),
    setEmail: (email) => authCoordinator.setEmail(email),
    submitEmail: (email) => authCoordinator.submitEmail(email),
    goBackToEmailInput: () => authCoordinator.goBackToEmailInput(),
    submitEmailPassword: (email, password) =>
      authCoordinator.submitEmailPassword(email, password),
    submitEmailForOtp: (email) => authCoordinator.submitEmailForOtp(email),
    submitEmailOtp: (code) => authCoordinator.submitEmailOtp(code),
    signInWithGoogle: () => authCoordinator.signInWithGoogle(),
    confirmLink: () => authCoordinator.confirmLink(),
    cancelLink: () => authCoordinator.cancelLink(),
    submitLinkProof: (proof) => authCoordinator.submitLinkProof(proof),
    startPhoneGate: () => authCoordinator.startPhoneGate(),
    submitPhoneGateOtp: (code) => authCoordinator.submitPhoneGateOtp(code),
    submitMfa: (factor, code) => authCoordinator.submitMfa(factor, code),
    reset: () => authCoordinator.reset(),
  });

  const actions = useCallback(() => actionsRef.current, [])();

  return {state, actions};
}
