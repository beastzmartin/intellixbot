'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { authApi, Challenge } from '@/lib/api/auth.api';
import { ApiError } from '@/lib/api/errors';
import { Notice } from './AuthShell';
import { OtpInput } from './fields';

export function useCountdown(seconds: number) {
  const [until, setUntil] = useState(() => Date.now() + seconds * 1000);
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [until]);
  return { left, restart: (s: number) => setUntil(Date.now() + s * 1000) };
}

/** Enter, resend, and verify a one-time code for any purpose. */
export function CodeStep({
  challenge: initial,
  onVerify,
  submitLabel = 'Verify and continue',
  onBack,
  backLabel = 'Use a different contact',
  onChallenge,
}: {
  challenge: Challenge;
  onVerify: (challengeId: string, code: string) => Promise<void>;
  submitLabel?: string;
  onBack?: () => void;
  backLabel?: string;
  onChallenge?: (c: Challenge) => void;
}) {
  const [challenge, setChallenge] = useState(initial);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const { left, restart } = useCountdown(initial.resendAvailableIn);
  const expiry = useCountdown(initial.expiresIn);

  const verify = async (value: string) => {
    if (busy || value.length !== 6) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await onVerify(challenge.challengeId, value);
    } catch (err) {
      setCode('');
      setError(err instanceof Error ? err.message : 'That code could not be verified.');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setResending(true);
    setError(null);
    try {
      const next = await authApi.resendOtp(challenge.challengeId);
      setChallenge(next);
      onChallenge?.(next);
      restart(next.resendAvailableIn);
      expiry.restart(next.expiresIn);
      setCode('');
      setInfo('A new code is on its way. Earlier codes no longer work.');
    } catch (err) {
      const wait = (err as ApiError)?.errors?.retryAfterSeconds;
      if (wait) restart(wait);
      setError(err instanceof Error ? err.message : 'Could not send a new code.');
    } finally {
      setResending(false);
    }
  };

  const channel = challenge.deliveryChannel === 'email' ? 'email' : 'WhatsApp';
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void verify(code);
      }}
      className="space-y-5"
      noValidate
    >
      {challenge.submissionStatus === 'dev_test_mode' ? (
        <Notice tone="info">
          Developer mode: WhatsApp delivery is not configured, so nothing was sent. Enter the
          <code className="mx-1 font-mono text-xs">DEFAULT_TEST_OTP</code> from the backend environment.
        </Notice>
      ) : (
        <p className="text-sm text-muted-foreground">
          {challenge.submissionStatus === 'unknown'
            ? `We asked ${channel} to send a code to `
            : `Enter the code we sent by ${channel} to `}
          <span className="font-medium text-foreground">{challenge.maskedIdentifier}</span>
          {challenge.submissionStatus === 'unknown' && ', but have no confirmation yet. Resend if it does not arrive.'}
          {challenge.submissionStatus !== 'unknown' && '.'}
        </p>
      )}
      {info && <Notice tone="success">{info}</Notice>}
      <OtpInput value={code} onChange={setCode} onComplete={verify} error={error} disabled={busy} />
      <Button type="submit" loading={busy} disabled={code.length !== 6} className="h-11 w-full rounded-xl text-sm">
        {submitLabel}
      </Button>
      <div className="flex items-center justify-between gap-3 text-sm">
        {onBack ? (
          <button type="button" onClick={onBack} className="text-muted-foreground hover:text-foreground">
            {backLabel}
          </button>
        ) : (
          <span className="text-muted-foreground" aria-live="off">
            {expiry.left > 0
              ? `Expires in ${Math.floor(expiry.left / 60)}:${String(expiry.left % 60).padStart(2, '0')}`
              : 'Code expired'}
          </span>
        )}
        <button
          type="button"
          onClick={resend}
          disabled={left > 0 || resending}
          className="font-medium text-primary hover:underline disabled:text-muted-foreground disabled:no-underline"
        >
          {resending ? 'Sending…' : left > 0 ? `Resend in ${left}s` : 'Resend code'}
        </button>
      </div>
    </form>
  );
}
