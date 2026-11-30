'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { AuthShell, Notice } from '@/components/auth/AuthShell';
import { IdentifierField, OtpInput, PasswordField, TextField, useCountry } from '@/components/auth/fields';
import { CodeStep, useCountdown } from '@/components/auth/CodeStep';
import { authApi, AuthProviders, Challenge } from '@/lib/api/auth.api';
import { detectIdentifier, recallIdentifier } from '@/lib/auth/auth-helpers';

type Verified = Awaited<ReturnType<typeof authApi.verifyForgotPassword>>;

function ResetForm({ verified, onExpired }: { verified: Verified; onExpired: (message: string) => void }) {
  const router = useRouter();
  const [second, setSecond] = useState<Challenge | null>(verified.secondChallenge);
  const { left, restart } = useCountdown(second?.resendAvailableIn || 0);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [proof, setProof] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setErrors({ confirm: 'The passwords do not match.' });
    setBusy(true);
    setErrors({});
    try {
      await authApi.resetPassword({
        resetToken: verified.resetToken,
        newPassword: password,
        ...(verified.additionalVerification === 'MFA'
          ? recovery
            ? { recoveryCode: proof }
            : { mfaCode: proof }
          : verified.additionalVerification === 'SECOND_CHANNEL'
            ? { secondOtp: proof, secondChallengeId: second?.challengeId }
            : {}),
      });
      router.replace('/login?reset=1');
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      const message = err instanceof Error ? err.message : 'Could not reset your password.';
      if (code === 'RESET_EXPIRED') return onExpired(message);
      setErrors(
        code === 'PASSWORD_NOT_ACCEPTABLE'
          ? { password: message }
          : /^(MFA|OTP)_/.test(code)
            ? { proof: message }
            : { form: message },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {errors.form && <Notice>{errors.form}</Notice>}
      {verified.additionalVerification === 'SECOND_CHANNEL' && second && (
        <div className="space-y-3">
          <Notice tone="info">
            Your role requires a second check. Enter the code sent to {second.maskedIdentifier}.
          </Notice>
          <OtpInput label="Second verification code" value={proof} onChange={setProof} error={errors.proof} />
          <button
            type="button"
            disabled={left > 0}
            onClick={async () => {
              try {
                const next = await authApi.resendOtp(second.challengeId);
                setSecond(next);
                restart(next.resendAvailableIn);
              } catch (err) {
                setErrors({ proof: err instanceof Error ? err.message : 'Could not resend.' });
              }
            }}
            className="text-sm font-medium text-primary disabled:text-muted-foreground"
          >
            {left > 0 ? `Resend in ${left}s` : 'Resend code'}
          </button>
        </div>
      )}
      {verified.additionalVerification === 'MFA' && (
        <div className="space-y-2">
          {recovery ? (
            <TextField label="Recovery code" value={proof} onChange={(e) => setProof(e.target.value)} error={errors.proof} />
          ) : (
            <OtpInput label="Authenticator code" value={proof} onChange={setProof} error={errors.proof} />
          )}
          <button
            type="button"
            onClick={() => {
              setRecovery(!recovery);
              setProof('');
            }}
            className="text-sm font-medium text-primary hover:underline"
          >
            {recovery ? 'Use authenticator app' : 'Use a recovery code'}
          </button>
        </div>
      )}
      <PasswordField label="New password" autoComplete="new-password" value={password} onChange={setPassword} error={errors.password} showStrength />
      <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={setConfirm} error={errors.confirm} />
      <Button
        type="submit"
        loading={busy}
        disabled={!password || (verified.additionalVerification !== 'NONE' && proof.length < 6)}
        className="h-11 w-full rounded-xl text-sm"
      >
        Change password
      </Button>
      <p className="text-xs text-muted-foreground">Every device will be signed out, including this one.</p>
    </form>
  );
}

export default function ForgotPasswordPage() {
  const { country, setIso, format } = useCountry();
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [identifier, setIdentifier] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [verified, setVerified] = useState<Verified | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setIdentifier(recallIdentifier());
    authApi.providers().then(setProviders).catch(() => setError('The server could not be reached.'));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const kind = detectIdentifier(identifier);
    if (kind === 'UNKNOWN') return setFieldError('Enter a valid email address or mobile number.');
    setFieldError(null);
    setBusy(true);
    try {
      setChallenge(await authApi.forgotPassword(kind === 'PHONE' ? format(identifier) : identifier.trim()));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send a reset code.');
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Link href="/login" className="font-medium text-primary hover:underline">
      Back to sign in
    </Link>
  );

  if (verified) {
    return (
      <AuthShell title="Choose a new password" footer={back}>
        <ResetForm
          verified={verified}
          onExpired={(m) => {
            setVerified(null);
            setChallenge(null);
            setError(m);
          }}
        />
      </AuthShell>
    );
  }
  if (challenge) {
    return (
      <AuthShell
        title="Enter your reset code"
        subtitle="If an account uses this contact, the code lets you reset its password."
        footer={back}
      >
        <CodeStep
          challenge={challenge}
          submitLabel="Continue"
          onBack={() => setChallenge(null)}
          onVerify={async (challengeId, otp) => setVerified(await authApi.verifyForgotPassword({ challengeId, otp }))}
        />
      </AuthShell>
    );
  }
  const unavailable = providers && !providers.emailOtp && !providers.whatsappOtp;
  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your verified email or mobile number and we will send a code."
      footer={back}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Notice>{error}</Notice>}
        {unavailable && (
          <Notice tone="info">Recovery is unavailable because this server has no WhatsApp or email delivery configured.</Notice>
        )}
        <IdentifierField mode="any" value={identifier} onChange={setIdentifier} country={country.iso} onCountry={setIso} error={fieldError} autoFocus />
        <Button type="submit" loading={busy} disabled={Boolean(unavailable)} className="h-11 w-full rounded-xl text-sm">
          Send reset code
        </Button>
      </form>
    </AuthShell>
  );
}
