'use client';

import React, { useState } from 'react';
import { AuthShell, Notice } from '@/components/auth/AuthShell';
import { CodeStep } from '@/components/auth/CodeStep';
import { IdentifierField, useCountry } from '@/components/auth/fields';
import { Button } from '@/components/ui/Button';
import { authApi, Challenge, LoginOutcome, LoginPhoneGate } from '@/lib/api/auth.api';
import { detectIdentifier } from '@/lib/auth/auth-helpers';

export interface PendingPhoneGate {
  phoneVerificationToken: string;
  hasPhone: boolean;
  maskedPhone?: string;
  email?: string;
  displayName?: string;
}

export const pendingPhoneGate = (r: LoginPhoneGate): PendingPhoneGate => ({
  phoneVerificationToken: r.phoneVerificationToken,
  hasPhone: r.hasPhoneOnFile,
  maskedPhone: r.maskedPhoneNumber,
  email: r.userPreview?.email || undefined,
  displayName: r.userPreview?.displayName || undefined,
});

/**
 * The platform's "verify a WhatsApp number before continuing" step, shared by sign-in and
 * account activation. The gate token comes from the server; the result of verification is a
 * normal sign-in outcome (session, or MFA) handed to `onOutcome`.
 */
export function PhoneGateStep({
  gate,
  rememberMe,
  onOutcome,
  onBack,
  backLabel = 'Back to sign in',
  submitLabel = 'Verify and open workspace',
  title = 'Mobile verification required',
}: {
  gate: PendingPhoneGate;
  rememberMe: boolean;
  onOutcome: (r: LoginOutcome) => Promise<void> | void;
  onBack?: () => void;
  backLabel?: string;
  submitLabel?: string;
  title?: string;
}) {
  const { country, setIso, format } = useCountry();
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  if (challenge) {
    return (
      <AuthShell title="Verify your mobile number" subtitle="Complete WhatsApp OTP verification to access your workspaces.">
        <CodeStep
          challenge={challenge}
          submitLabel={submitLabel}
          backLabel="Change mobile number"
          onBack={() => setChallenge(null)}
          onVerify={async (challengeId, otp) =>
            onOutcome(
              await authApi.verifyPhoneGateOtp({
                phoneVerificationToken: gate.phoneVerificationToken,
                challengeId,
                otp,
                rememberMe,
              }),
            )
          }
        />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={title}
      subtitle={`Welcome${gate.displayName ? `, ${gate.displayName}` : ''}. Verify a WhatsApp mobile number before continuing.`}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          if (!gate.hasPhone && detectIdentifier(phone) !== 'PHONE') {
            setFieldError('Enter a valid mobile number with country code.');
            return;
          }
          setBusy(true);
          try {
            setChallenge(
              await authApi.sendPhoneGateOtp({
                phoneVerificationToken: gate.phoneVerificationToken,
                ...(phone.trim() ? { phoneNumber: format(phone), defaultCountryCode: country.code } : {}),
              }),
            );
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not send WhatsApp verification code.');
          } finally {
            setBusy(false);
          }
        }}
        className="space-y-4"
        noValidate
      >
        {error && <Notice>{error}</Notice>}
        <Notice tone="info">
          {gate.hasPhone && gate.maskedPhone
            ? `We will send a 6-digit code to ${gate.maskedPhone}.`
            : 'All workspace accounts require a verified mobile number for WhatsApp OTP security.'}
        </Notice>
        <IdentifierField
          mode="phone"
          label={gate.hasPhone ? 'Confirm or enter mobile number' : 'WhatsApp mobile number'}
          value={phone}
          onChange={(v) => {
            setPhone(v);
            setFieldError(null);
          }}
          country={country.iso}
          onCountry={setIso}
          showCountryPicker
          error={fieldError}
          autoFocus
        />
        <Button type="submit" loading={busy} className="h-11 w-full rounded-xl text-sm">
          Send WhatsApp code
        </Button>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="w-full text-center text-sm text-muted-foreground hover:text-foreground"
          >
            {backLabel}
          </button>
        )}
      </form>
    </AuthShell>
  );
}
