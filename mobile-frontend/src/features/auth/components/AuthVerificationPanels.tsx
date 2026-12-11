/**
 * Reusable Graphite 2.0 verification panels shared across the single-screen
 * LoginScreen verification <Sheet> and standalone fallback auth screens.
 *
 * Keeps all OTP, MFA, pre-auth Phone Gate, and Google Account Link logic in one
 * place with zero raw hex values, strict reduced-motion gating, and ephemeral
 * password handling.
 */

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';

import {Notice, TextAction} from '../../../components/Notice';
import {BrandIcon} from '../../../design/components/BrandIcon';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonBlock} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import type {AuthFlowActions} from '../hooks/useAuthFlow';
import {useResendTimer} from '../hooks/useResendTimer';
import type {MfaFactor} from '../outcome';
import type {AuthCoordinatorState, AuthPhase, LinkChallengeDisplay, OtpChannel} from '../types';

import {OtpInput} from './OtpInput';

const OTP_LENGTH = 6;

export function formatMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

// ------------------------------------------------------------ OTP Verification

export interface OtpVerifyPanelProps {
  channel: OtpChannel;
  maskedDestination: string | null;
  otpExpiresAt: number | null;
  resendAvailableAt: number | null;
  submitting: boolean;
  error: string | null;
  onSubmit: (code: string) => Promise<void>;
  onResend: () => Promise<void>;
  onEdit?: (() => void) | undefined;
}

export function useOtpVerifyController({
  submitting,
  error,
  otpExpiresAt,
  resendAvailableAt,
  onSubmit,
}: Pick<OtpVerifyPanelProps, 'submitting' | 'error' | 'otpExpiresAt' | 'resendAvailableAt' | 'onSubmit'>) {
  const {secondsRemaining: resendSeconds, canResend} = useResendTimer(resendAvailableAt);
  const {secondsRemaining: expiresSeconds} = useResendTimer(otpExpiresAt);
  const [code, setCode] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const prevErrorRef = useRef<string | null>(null);
  const wasSubmittingRef = useRef(false);

  useEffect(() => {
    const failedNow = error != null && (error !== prevErrorRef.current || wasSubmittingRef.current);
    prevErrorRef.current = error;
    wasSubmittingRef.current = submitting;
    if (failedNow && !submitting) {
      setCode('');
      setShakeKey(k => k + 1);
      triggerHaptic('warning');
    }
  }, [error, submitting]);

  const handleCodeChange = useCallback(
    (next: string) => {
      setCode(next);
      if (next.length === OTP_LENGTH && !submitting) {
        void onSubmit(next);
      }
    },
    [onSubmit, submitting],
  );

  const handleManualSubmit = useCallback(() => {
    if (code.length === OTP_LENGTH && !submitting) {
      void onSubmit(code);
    }
  }, [code, onSubmit, submitting]);

  return {
    code,
    shakeKey,
    hasOtpError: error != null && code.length === 0,
    resendSeconds,
    canResend,
    expiresSeconds,
    handleCodeChange,
    handleManualSubmit,
  };
}

export function OtpVerifyBody({
  channel,
  maskedDestination,
  otpExpiresAt,
  submitting,
  error,
  onResend,
  onEdit,
  controller,
}: {
  channel: OtpChannel;
  maskedDestination: string | null;
  otpExpiresAt: number | null;
  submitting: boolean;
  error: string | null;
  onResend: () => Promise<void>;
  onEdit?: (() => void) | undefined;
  controller: ReturnType<typeof useOtpVerifyController>;
}): React.JSX.Element {
  const tokens = useTheme();
  const isEmail = channel === 'email';

  return (
    <View style={styles.stack}>
      <View style={[styles.targetCard, {backgroundColor: tokens.surfaceSecondary}]}>
        <View style={styles.targetInfo}>
          <View style={styles.channelBadge}>
            {isEmail ? (
              <Icon name="mail" color={tokens.brandPrimary} size={18} />
            ) : (
              <BrandIcon name="whatsapp" size={18} />
            )}
            <Text variant="bodySm" color="secondary" style={styles.flexShrink}>
              {isEmail ? 'Sent by email to' : 'Sent via WhatsApp to'}
            </Text>
          </View>
          {maskedDestination != null && maskedDestination !== '' && (
            <Text variant="headingSm" color="primary" numberOfLines={2}>
              {maskedDestination}
            </Text>
          )}
        </View>
        {onEdit != null && (
          <TextAction
            label="Edit"
            onPress={onEdit}
            disabled={submitting}
            accessibilityLabel={isEmail ? 'Edit email address' : 'Edit WhatsApp number'}
          />
        )}
      </View>

      <OtpInput
        value={controller.code}
        onChangeValue={controller.handleCodeChange}
        length={OTP_LENGTH}
        disabled={submitting}
        error={controller.hasOtpError}
        shakeKey={controller.shakeKey}
        autoFocus
        style={styles.otp}
      />

      {error != null && <Notice tone="danger" text={error} />}

      <View style={styles.timersWrap}>
        {otpExpiresAt != null && (
          <Text
            variant="monoSm"
            color={controller.expiresSeconds === 0 ? 'danger' : 'secondary'}
            accessibilityLiveRegion="polite"
          >
            {controller.expiresSeconds === 0
              ? 'Code expired — request a new one'
              : `Code expires in ${formatMmSs(controller.expiresSeconds)}`}
          </Text>
        )}

        <View style={styles.resendRow}>
          <Text variant="bodySm" color="secondary">
            Didn’t receive it?
          </Text>
          {controller.canResend ? (
            <TextAction
              label="Resend code"
              onPress={() => void onResend()}
              disabled={submitting}
              accessibilityLabel="Resend code"
            />
          ) : (
            <Text variant="monoSm" color="secondary" accessibilityLiveRegion="polite">
              Resend in {controller.resendSeconds}s
            </Text>
          )}
        </View>
      </View>
    </View>
  );
}

export function OtpVerifyFooter({
  submitting,
  codeLength,
  onSubmit,
}: {
  submitting: boolean;
  codeLength: number;
  onSubmit: () => void;
}): React.JSX.Element {
  return (
    <Button
      variant="primary"
      size="lg"
      fullWidth
      label="Verify & sign in"
      onPress={onSubmit}
      loading={submitting}
      disabled={codeLength < OTP_LENGTH || submitting}
    />
  );
}

// ------------------------------------------------------------ Two-Factor MFA

const FACTOR_LABELS: Record<MfaFactor, string> = {
  totp: 'Authenticator App',
  recovery_code: 'Recovery Code',
};

const FACTOR_HINTS: Record<MfaFactor, string> = {
  totp: 'Enter the 6-digit code from your authenticator app.',
  recovery_code: 'Enter one of your one-time recovery codes (letters and hyphens allowed).',
};

export function useMfaVerifyController({
  factors,
  submitting,
  error,
  onSubmit,
}: {
  factors: ReadonlyArray<MfaFactor>;
  submitting: boolean;
  error: string | null;
  onSubmit: (factor: MfaFactor, code: string) => Promise<void>;
}) {
  const available = useMemo<ReadonlyArray<MfaFactor>>(
    () => (factors.length > 0 ? factors : ['totp']),
    [factors],
  );
  const [activeFactor, setActiveFactor] = useState<MfaFactor>(available[0] ?? 'totp');
  const [code, setCode] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const prevErrorRef = useRef<string | null>(null);
  const wasSubmittingRef = useRef(false);

  useEffect(() => {
    if (!available.includes(activeFactor)) {
      setActiveFactor(available[0] ?? 'totp');
      setCode('');
    }
  }, [available, activeFactor]);

  useEffect(() => {
    const failedNow = error != null && (error !== prevErrorRef.current || wasSubmittingRef.current);
    prevErrorRef.current = error;
    wasSubmittingRef.current = submitting;
    if (failedNow && !submitting) {
      if (activeFactor === 'totp') {
        setCode('');
      }
      setShakeKey(k => k + 1);
      triggerHaptic('warning');
    }
  }, [error, submitting, activeFactor]);

  const selectFactor = useCallback((factor: MfaFactor) => {
    triggerHaptic('selection');
    setActiveFactor(factor);
    setCode('');
  }, []);

  const handleTotpChange = useCallback(
    (next: string) => {
      setCode(next);
      if (next.length === OTP_LENGTH && !submitting) {
        void onSubmit('totp', next);
      }
    },
    [onSubmit, submitting],
  );

  const handleSubmit = useCallback(() => {
    const trimmed = code.trim();
    if (trimmed !== '' && !submitting) {
      void onSubmit(activeFactor, trimmed);
    }
  }, [activeFactor, code, onSubmit, submitting]);

  return {
    available,
    activeFactor,
    selectFactor,
    code,
    setCode,
    shakeKey,
    hasOtpError: activeFactor === 'totp' && error != null && code.length === 0,
    handleTotpChange,
    handleSubmit,
  };
}

export function MfaVerifyBody({
  submitting,
  error,
  controller,
}: {
  submitting: boolean;
  error: string | null;
  controller: ReturnType<typeof useMfaVerifyController>;
}): React.JSX.Element {
  const tokens = useTheme();
  const isTotp = controller.activeFactor === 'totp';

  return (
    <View style={styles.stack}>
      <View style={styles.badgeRow}>
        <Icon name="shield" color={tokens.brandPrimary} size={18} />
        <Text variant="bodyMd" color="secondary" style={styles.flex1}>
          {FACTOR_HINTS[controller.activeFactor]}
        </Text>
      </View>

      {controller.available.length > 1 && (
        <Segmented
          options={controller.available.map(factor => ({
            value: factor,
            label: FACTOR_LABELS[factor],
          }))}
          value={controller.activeFactor}
          onChange={controller.selectFactor}
          accessibilityLabel="Verification method"
          style={styles.segmentedFlush}
        />
      )}

      {isTotp ? (
        <OtpInput
          value={controller.code}
          onChangeValue={controller.handleTotpChange}
          length={OTP_LENGTH}
          disabled={submitting}
          error={controller.hasOtpError}
          shakeKey={controller.shakeKey}
          autoFocus
          style={styles.otp}
        />
      ) : (
        <TextField
          label="Recovery code"
          value={controller.code}
          onChangeText={controller.setCode}
          placeholder="XXXX-XXXX"
          autoCapitalize="characters"
          autoCorrect={false}
          editable={!submitting}
          returnKeyType="done"
          onSubmitEditing={controller.handleSubmit}
          autoFocus
          testID="mfa-recovery-input"
        />
      )}

      {error != null && <Notice tone="danger" text={error} />}
    </View>
  );
}

export function MfaVerifyFooter({
  submitting,
  canSubmit,
  onSubmit,
  onCancel,
}: {
  submitting: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
  onCancel?: (() => void) | undefined;
}): React.JSX.Element {
  return (
    <View style={styles.footerStack}>
      <Button
        variant="primary"
        size="lg"
        fullWidth
        label="Verify"
        onPress={onSubmit}
        loading={submitting}
        disabled={!canSubmit || submitting}
      />
      {onCancel != null && (
        <Button
          variant="ghost"
          size="md"
          fullWidth
          label="Cancel sign in"
          onPress={onCancel}
          disabled={submitting}
        />
      )}
    </View>
  );
}

// ------------------------------------------------------------ Pre-Auth Phone Gate

export function PhoneGateBody({
  sending,
  maskedDestination,
  otpExpiresAt,
  submitting,
  error,
  onResend,
  controller,
}: {
  sending: boolean;
  maskedDestination: string | null;
  otpExpiresAt: number | null;
  submitting: boolean;
  error: string | null;
  onResend: () => Promise<void>;
  controller: ReturnType<typeof useOtpVerifyController>;
}): React.JSX.Element {
  if (sending) {
    return (
      <View style={styles.stack}>
        <Text variant="bodyMd" color="secondary">
          Confirm your WhatsApp number to open your workspaces.
        </Text>
        <View style={styles.sendingBox} accessibilityRole="progressbar" accessibilityLabel="Sending verification code">
          <SkeletonBlock width="100%" height={54} />
          <View style={styles.sendingRow}>
            <ActivityIndicator size="small" />
            <Text variant="bodySm" color="secondary">
              Sending WhatsApp verification code…
            </Text>
          </View>
        </View>
        {error != null && (
          <>
            <Notice tone="danger" text={error} />
            <Button
              variant="secondary"
              size="md"
              label="Send code again"
              onPress={() => void onResend()}
              disabled={submitting}
            />
          </>
        )}
      </View>
    );
  }

  return (
    <View style={styles.stack}>
      <Text variant="bodyMd" color="secondary">
        Confirm your WhatsApp number to open your workspaces.
      </Text>

      <View style={styles.channelBadge}>
        <BrandIcon name="whatsapp" size={18} />
        <Text variant="bodySm" color="secondary" style={styles.flex1}>
          Code sent to{' '}
          <Text variant="labelMd" color="primary">
            {maskedDestination ?? 'your mobile number'}
          </Text>
        </Text>
      </View>

      <OtpInput
        value={controller.code}
        onChangeValue={controller.handleCodeChange}
        length={OTP_LENGTH}
        disabled={submitting}
        error={controller.hasOtpError}
        shakeKey={controller.shakeKey}
        autoFocus
        style={styles.otp}
      />

      {error != null && <Notice tone="danger" text={error} />}

      <View style={styles.timersWrap}>
        {otpExpiresAt != null && (
          <Text
            variant="monoSm"
            color={controller.expiresSeconds === 0 ? 'danger' : 'secondary'}
            accessibilityLiveRegion="polite"
          >
            {controller.expiresSeconds === 0
              ? 'Code expired — request a new one'
              : `Code expires in ${formatMmSs(controller.expiresSeconds)}`}
          </Text>
        )}
        <View style={styles.resendRow}>
          <Text variant="bodySm" color="secondary">
            Didn’t receive it?
          </Text>
          {controller.canResend ? (
            <TextAction label="Resend code" onPress={() => void onResend()} disabled={submitting} />
          ) : (
            <Text variant="monoSm" color="secondary" accessibilityLiveRegion="polite">
              Resend in {controller.resendSeconds}s
            </Text>
          )}
        </View>
      </View>
    </View>
  );
}

// ------------------------------------------------------------ Google Account Link

export function useAccountLinkController({
  isLinkVerify,
  linkChallengeDisplay,
  otpChannel,
  otpExpiresAt,
  resendAvailableAt,
  submitting,
  error,
  onSubmitProof,
}: {
  isLinkVerify: boolean;
  linkChallengeDisplay: LinkChallengeDisplay | null;
  otpChannel: OtpChannel | null;
  otpExpiresAt: number | null;
  resendAvailableAt: number | null;
  submitting: boolean;
  error: string | null;
  onSubmitProof: (proof: {password?: string; otpCode?: string}) => Promise<void>;
}) {
  const needsPassword = linkChallengeDisplay?.requiredProof === 'password';
  const needsOtp = !needsPassword && linkChallengeDisplay != null;
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const {secondsRemaining: resendSeconds, canResend} = useResendTimer(resendAvailableAt);
  const {secondsRemaining: expiresSeconds} = useResendTimer(otpExpiresAt);
  const prevErrorRef = useRef<string | null>(null);
  const wasSubmittingRef = useRef(false);

  // Ephemeral clear on unmount or phase exit
  useEffect(() => {
    if (!isLinkVerify) {
      setPassword('');
      setShowPassword(false);
      setOtpCode('');
    }
  }, [isLinkVerify]);

  useEffect(() => {
    return () => {
      setPassword('');
    };
  }, []);

  useEffect(() => {
    const failedNow = error != null && (error !== prevErrorRef.current || wasSubmittingRef.current);
    prevErrorRef.current = error;
    wasSubmittingRef.current = submitting;
    if (failedNow && !submitting) {
      setPassword('');
      setOtpCode('');
      setShakeKey(k => k + 1);
      triggerHaptic('warning');
    }
  }, [error, submitting]);

  const handleOtpChange = useCallback(
    (next: string) => {
      setOtpCode(next);
      if (next.length === OTP_LENGTH && needsOtp && !submitting) {
        void onSubmitProof({otpCode: next});
      }
    },
    [needsOtp, onSubmitProof, submitting],
  );

  const handleSubmitProof = useCallback(() => {
    if (submitting) {
      return;
    }
    if (needsPassword && password !== '') {
      const pwd = password;
      setPassword('');
      void onSubmitProof({password: pwd});
    } else if (needsOtp && otpCode.length === OTP_LENGTH) {
      void onSubmitProof({otpCode});
    }
  }, [needsOtp, needsPassword, onSubmitProof, otpCode, password, submitting]);

  return {
    needsPassword,
    needsOtp,
    otpChannel: otpChannel ?? 'whatsapp',
    password,
    setPassword,
    showPassword,
    toggleShowPassword: () => setShowPassword(v => !v),
    otpCode,
    shakeKey,
    hasOtpError: error != null && otpCode.length === 0,
    resendSeconds,
    canResend,
    expiresSeconds,
    handleOtpChange,
    handleSubmitProof,
  };
}

export function AccountLinkBody({
  isLinkVerify,
  linkChallengeDisplay,
  otpExpiresAt,
  submitting,
  error,
  onResend,
  controller,
}: {
  isLinkVerify: boolean;
  linkChallengeDisplay: LinkChallengeDisplay;
  otpExpiresAt: number | null;
  submitting: boolean;
  error: string | null;
  onResend: () => Promise<void>;
  controller: ReturnType<typeof useAccountLinkController>;
}): React.JSX.Element {
  const tokens = useTheme();

  if (!isLinkVerify) {
    return (
      <View style={styles.stack}>
        <View style={styles.badgeRow}>
          <BrandIcon name="google" size={20} />
          <Text variant="bodyMd" color="secondary" style={styles.flex1}>
            An account already exists for{' '}
            <Text variant="labelMd" color="primary">
              {linkChallengeDisplay.maskedExistingIdentifier}
            </Text>
            . Verify once to link {linkChallengeDisplay.providerLabel}.
          </Text>
        </View>
        {error != null && <Notice tone="danger" text={error} />}
      </View>
    );
  }

  return (
    <View style={styles.stack}>
      <Text variant="bodyMd" color="secondary">
        Verify ownership of{' '}
        <Text variant="labelMd" color="primary">
          {linkChallengeDisplay.maskedExistingIdentifier}
        </Text>{' '}
        to link {linkChallengeDisplay.providerLabel}.
      </Text>

      {controller.needsPassword ? (
        <TextField
          label="Password"
          value={controller.password}
          onChangeText={controller.setPassword}
          placeholder="Enter your password"
          secureTextEntry={!controller.showPassword}
          textContentType="password"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!submitting}
          returnKeyType="done"
          onSubmitEditing={controller.handleSubmitProof}
          autoFocus
          trailing={
            <IconButton
              icon={controller.showPassword ? 'eye-off' : 'eye'}
              label={controller.showPassword ? 'Hide password' : 'Show password'}
              color={tokens.textSecondary}
              onPress={controller.toggleShowPassword}
              disabled={submitting}
            />
          }
        />
      ) : (
        <>
          <OtpInput
            value={controller.otpCode}
            onChangeValue={controller.handleOtpChange}
            length={OTP_LENGTH}
            disabled={submitting}
            error={controller.hasOtpError}
            shakeKey={controller.shakeKey}
            autoFocus
            style={styles.otp}
          />
          <View style={styles.timersWrap}>
            {otpExpiresAt != null && (
              <Text
                variant="monoSm"
                color={controller.expiresSeconds === 0 ? 'danger' : 'secondary'}
                accessibilityLiveRegion="polite"
              >
                {controller.expiresSeconds === 0
                  ? 'Code expired — request a new one'
                  : `Code expires in ${formatMmSs(controller.expiresSeconds)}`}
              </Text>
            )}
            <View style={styles.resendRow}>
              <Text variant="bodySm" color="secondary">
                Didn’t receive it?
              </Text>
              {controller.canResend ? (
                <TextAction label="Resend code" onPress={() => void onResend()} disabled={submitting} />
              ) : (
                <Text variant="monoSm" color="secondary" accessibilityLiveRegion="polite">
                  Resend in {controller.resendSeconds}s
                </Text>
              )}
            </View>
          </View>
        </>
      )}

      {error != null && <Notice tone="danger" text={error} />}
    </View>
  );
}

export function AccountLinkFooter({
  isLinkVerify,
  submitting,
  canSubmitProof,
  onConfirmConsent,
  onSubmitProof,
  onCancel,
}: {
  isLinkVerify: boolean;
  submitting: boolean;
  canSubmitProof: boolean;
  onConfirmConsent: () => void;
  onSubmitProof: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.footerStack}>
      {!isLinkVerify ? (
        <Button
          variant="primary"
          size="lg"
          fullWidth
          label="Continue to verify"
          onPress={onConfirmConsent}
          loading={submitting}
          disabled={submitting}
        />
      ) : (
        <Button
          variant="primary"
          size="lg"
          fullWidth
          label="Confirm & link"
          onPress={onSubmitProof}
          loading={submitting}
          disabled={!canSubmitProof || submitting}
        />
      )}
      <Button
        variant="ghost"
        size="md"
        fullWidth
        label="Cancel"
        onPress={onCancel}
        disabled={submitting}
      />
    </View>
  );
}

type VerificationKind = 'otp' | 'mfa' | 'phone-gate' | 'link';

function kindForPhase(phase: AuthPhase): VerificationKind | null {
  switch (phase) {
    case 'otp-verify':
    case 'email-otp-verify':
      return 'otp';
    case 'mfa-verify':
      return 'mfa';
    case 'phone-gate-sending':
    case 'phone-gate-verify':
      return 'phone-gate';
    case 'link-consent':
    case 'link-verify':
      return 'link';
    default:
      return null;
  }
}

function OtpSheetShell({
  state,
  actions,
  onEditDestination,
}: {
  state: AuthCoordinatorState;
  actions: AuthFlowActions;
  onEditDestination: (channel: OtpChannel) => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const channel: OtpChannel = state.otpChannel === 'email' ? 'email' : 'whatsapp';
  const submitFn = channel === 'email' ? actions.submitEmailOtp : actions.submitOtp;
  const controller = useOtpVerifyController({
    submitting: state.submitting,
    error: state.error,
    otpExpiresAt: state.otpExpiresAt,
    resendAvailableAt: state.resendAvailableAt,
    onSubmit: submitFn,
  });
  const handleEdit = useCallback(() => onEditDestination(channel), [channel, onEditDestination]);

  return (
    <Sheet
      title="Enter 6-digit code"
      onClose={handleEdit}
      dismissDisabled={state.submitting}
      tabletCentered
      maxWidth={440}
      maxHeight="88%"
      footer={
        <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
          <OtpVerifyFooter
            submitting={state.submitting}
            codeLength={controller.code.length}
            onSubmit={controller.handleManualSubmit}
          />
        </View>
      }
    >
      <View style={styles.sheetBody}>
        <OtpVerifyBody
          channel={channel}
          maskedDestination={state.maskedDestination}
          otpExpiresAt={state.otpExpiresAt}
          submitting={state.submitting}
          error={state.error}
          onResend={actions.resendOtp}
          onEdit={handleEdit}
          controller={controller}
        />
      </View>
    </Sheet>
  );
}

function MfaSheetShell({
  state,
  actions,
}: {
  state: AuthCoordinatorState;
  actions: AuthFlowActions;
}): React.JSX.Element {
  const tokens = useTheme();
  const controller = useMfaVerifyController({
    factors: state.mfaFactors ?? ['totp'],
    submitting: state.submitting,
    error: state.error,
    onSubmit: (factor, code) => actions.submitMfa(factor, code),
  });

  return (
    <Sheet
      title="Two-factor verification"
      onClose={actions.goBack}
      dismissDisabled={state.submitting}
      tabletCentered
      maxWidth={440}
      maxHeight="88%"
      footer={
        <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
          <MfaVerifyFooter
            submitting={state.submitting}
            canSubmit={controller.code.trim().length > 0}
            onSubmit={controller.handleSubmit}
            onCancel={actions.goBack}
          />
        </View>
      }
    >
      <View style={styles.sheetBody}>
        <MfaVerifyBody submitting={state.submitting} error={state.error} controller={controller} />
      </View>
    </Sheet>
  );
}

function PhoneGateSheetShell({
  state,
  actions,
}: {
  state: AuthCoordinatorState;
  actions: AuthFlowActions;
}): React.JSX.Element {
  const tokens = useTheme();
  const sending = state.phase === 'phone-gate-sending';
  const controller = useOtpVerifyController({
    submitting: state.submitting,
    error: state.error,
    otpExpiresAt: state.otpExpiresAt,
    resendAvailableAt: state.resendAvailableAt,
    onSubmit: actions.submitPhoneGateOtp,
  });

  return (
    <Sheet
      title="Verify your phone number"
      onClose={actions.goBack}
      dismissDisabled={state.submitting}
      tabletCentered
      maxWidth={440}
      maxHeight="88%"
      footer={
        <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
          <View style={styles.footerStack}>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              label="Verify & sign in"
              onPress={controller.handleManualSubmit}
              loading={state.submitting && !sending}
              disabled={sending || controller.code.length < OTP_LENGTH || state.submitting}
            />
            <Button
              variant="ghost"
              size="md"
              fullWidth
              label="Cancel sign in"
              onPress={actions.goBack}
              disabled={state.submitting}
            />
          </View>
        </View>
      }
    >
      <View style={styles.sheetBody}>
        <PhoneGateBody
          sending={sending}
          maskedDestination={state.maskedDestination}
          otpExpiresAt={state.otpExpiresAt}
          submitting={state.submitting}
          error={state.error}
          onResend={actions.startPhoneGate}
          controller={controller}
        />
      </View>
    </Sheet>
  );
}

function AccountLinkSheetShell({
  state,
  actions,
}: {
  state: AuthCoordinatorState;
  actions: AuthFlowActions;
}): React.JSX.Element | null {
  const tokens = useTheme();
  const link = state.linkChallengeDisplay;
  const isLinkVerify = state.phase === 'link-verify';
  const controller = useAccountLinkController({
    isLinkVerify,
    linkChallengeDisplay: link,
    otpChannel: state.otpChannel,
    otpExpiresAt: state.otpExpiresAt,
    resendAvailableAt: state.resendAvailableAt,
    submitting: state.submitting,
    error: state.error,
    onSubmitProof: actions.submitLinkProof,
  });

  if (link == null) {
    return null;
  }

  const canSubmitProof =
    (controller.needsPassword && controller.password !== '') ||
    (controller.needsOtp && controller.otpCode.length === OTP_LENGTH);

  return (
    <Sheet
      title={isLinkVerify ? 'Confirm your identity' : 'Link your accounts'}
      onClose={() => void actions.cancelLink()}
      dismissDisabled={state.submitting}
      tabletCentered
      maxWidth={440}
      maxHeight="88%"
      footer={
        <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
          <AccountLinkFooter
            isLinkVerify={isLinkVerify}
            submitting={state.submitting}
            canSubmitProof={canSubmitProof}
            onConfirmConsent={() => void actions.confirmLink()}
            onSubmitProof={controller.handleSubmitProof}
            onCancel={() => void actions.cancelLink()}
          />
        </View>
      }
    >
      <View style={styles.sheetBody}>
        <AccountLinkBody
          isLinkVerify={isLinkVerify}
          linkChallengeDisplay={link}
          otpExpiresAt={state.otpExpiresAt}
          submitting={state.submitting}
          error={state.error}
          onResend={actions.resendOtp}
          controller={controller}
        />
      </View>
    </Sheet>
  );
}

/**
 * Anchors secondary challenge steps (OTP, MFA, Phone Gate, Google Link) onto
 * the unified LoginScreen via a single Graphite <Sheet>, keeping the user on
 * one screen with zero route churn.
 */
export function AuthVerificationSheet({
  state,
  actions,
  onEditDestination,
}: {
  state: AuthCoordinatorState;
  actions: AuthFlowActions;
  onEditDestination: (channel: OtpChannel) => void;
}): React.JSX.Element | null {
  const lastKindRef = useRef<VerificationKind | null>(null);
  const directKind = kindForPhase(state.phase);

  if (directKind != null) {
    lastKindRef.current = directKind;
  } else if (state.phase !== 'completing') {
    lastKindRef.current = null;
  }

  const activeKind = directKind ?? (state.phase === 'completing' ? lastKindRef.current : null);
  if (activeKind == null) {
    return null;
  }

  switch (activeKind) {
    case 'otp':
      return <OtpSheetShell state={state} actions={actions} onEditDestination={onEditDestination} />;
    case 'mfa':
      return <MfaSheetShell state={state} actions={actions} />;
    case 'phone-gate':
      return <PhoneGateSheetShell state={state} actions={actions} />;
    case 'link':
      return <AccountLinkSheetShell state={state} actions={actions} />;
  }
}

const styles = StyleSheet.create({
  stack: {gap: spacing.base},
  footerStack: {gap: spacing.sm},
  sheetBody: {
    paddingHorizontal: spacing.base,
    paddingTop: spacing.xs,
    paddingBottom: spacing.base,
  },
  sheetFooter: {
    borderTopWidth: hairlineWidth,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
  },
  flex1: {flex: 1, minWidth: 0},
  flexShrink: {flexShrink: 1},
  targetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
  },
  targetInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  channelBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  segmentedFlush: {
    marginHorizontal: 0,
    marginVertical: 0,
  },
  otp: {
    marginVertical: spacing.xs,
  },
  timersWrap: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  resendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  sendingBox: {
    gap: spacing.sm,
  },
  sendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
});
