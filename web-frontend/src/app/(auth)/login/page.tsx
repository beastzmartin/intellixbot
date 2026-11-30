'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { AuthShell, Notice } from '@/components/auth/AuthShell';
import { Checkbox, IdentifierField, PasswordField, useCountry } from '@/components/auth/fields';
import { CodeStep } from '@/components/auth/CodeStep';
import { MfaStep } from '@/components/auth/MfaStep';
import { authApi, AuthProviders, Challenge, isMfa, isSuccess, LoginOutcome } from '@/lib/api/auth.api';
import {
  authErrorMessage,
  detectIdentifier,
  recallIdentifier,
  rememberIdentifier,
  safeInternalPath,
} from '@/lib/auth/auth-helpers';
import { useAuth } from '@/lib/auth/AuthContext';
import { useCompleteLogin } from '@/lib/auth/useCompleteLogin';
import { cn } from '@/lib/utils';

type Method = 'password' | 'whatsapp' | 'email';

const TAB_LABELS: Record<Method, string> = { password: 'Password', whatsapp: 'WhatsApp OTP', email: 'Email OTP' };

export default function LoginPage() {
  const router = useRouter();
  const complete = useCompleteLogin();
  const { isAuthenticated, isLoading } = useAuth();
  const { country, setIso, format } = useCountry();

  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [method, setMethod] = useState<Method>('whatsapp');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [redirect, setRedirect] = useState<string | null>(null);
  const [busy, setBusy] = useState<'submit' | 'google' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [handled, setHandled] = useState(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const frag = new URLSearchParams(window.location.hash.slice(1));
    setRedirect(safeInternalPath(q.get('redirect') || frag.get('redirect')));
    setIdentifier(recallIdentifier());
    if (q.get('reset') === '1') setNotice('Password changed. Sign in with your new password.');
    if (frag.get('mfaToken')) setMfaToken(frag.get('mfaToken'));
    if (frag.get('error')) setError(authErrorMessage(frag.get('error') as string));
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);

    authApi
      .providers()
      .then(setProviders)
      .catch(() => setUnreachable(true));
  }, []);

  useEffect(() => {
    if (!isLoading && isAuthenticated && !handled && !busy && !mfaToken && !challenge) {
      setHandled(true);
      void complete(null, redirect);
    }
  }, [isLoading, isAuthenticated, handled, busy, mfaToken, challenge, complete, redirect]);

  const tabs = useMemo<Method[]>(
    () => [
      'password' as const,
      ...(providers?.whatsappOtp ? (['whatsapp'] as const) : []),
      ...(providers?.emailOtp ? (['email'] as const) : []),
    ],
    [providers],
  );

  const choose = (next: Method) => {
    setMethod(next);
    setError(null);
    setFieldError(null);
    setPasswordError(null);
  };

  const finish = async (res: LoginOutcome) => {
    setHandled(true);
    if (isMfa(res)) {
      setChallenge(null);
      setMfaToken(res.mfaToken);
    } else if (isSuccess(res)) {
      await complete(res, redirect);
    } else {
      // The email is proven but has no account yet
      const frag = new URLSearchParams({ registrationToken: res.registrationToken, ...(redirect ? { redirect } : {}) });
      router.push(`/register#${frag}`);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setFieldError(null);
    setPasswordError(null);
    const kind = detectIdentifier(identifier);
    const wanted = method === 'whatsapp' ? 'PHONE' : method === 'email' ? 'EMAIL' : null;
    if (kind === 'UNKNOWN' || (wanted && kind !== wanted)) {
      setFieldError(
        wanted === 'PHONE'
          ? 'Enter a valid mobile number.'
          : wanted === 'EMAIL'
            ? 'Enter a valid email address.'
            : 'Enter a valid email address or mobile number.',
      );
      return;
    }
    if (method === 'password' && !password) {
      setPasswordError('Enter your password.');
      return;
    }
    setBusy('submit');
    try {
      if (method === 'password') {
        const id = kind === 'PHONE' ? format(identifier) : identifier.trim();
        await finish(await authApi.loginWithPassword({ identifier: id, password, rememberMe: remember }));
      } else if (method === 'whatsapp') {
        setChallenge(await authApi.sendOtp(format(identifier)));
      } else {
        setChallenge(await authApi.sendEmailOtp(identifier.trim()));
      }
    } catch (err) {
      setPassword('');
      setError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const google = async () => {
    setBusy('google');
    setError(null);
    try {
      const { authorizationUrl } = await authApi.startGoogle(redirect);
      window.location.assign(authorizationUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in is unavailable.');
      setBusy(null);
    }
  };

  if (mfaToken) {
    return (
      <AuthShell title="Two-factor authentication" subtitle="Enter the 6-digit code from your authenticator app.">
        <MfaStep
          submitLabel="Sign in"
          onSubmit={async (proof) => finish(await authApi.verifyMfa({ mfaToken, ...proof }))}
          onBack={() => setMfaToken(null)}
        />
      </AuthShell>
    );
  }

  if (challenge) {
    return (
      <AuthShell title={challenge.deliveryChannel === 'email' ? 'Check your email' : 'Check WhatsApp'}>
        <CodeStep
          challenge={challenge}
          submitLabel="Sign in"
          backLabel="Use another method"
          onBack={() => setChallenge(null)}
          onVerify={async (challengeId, otp) =>
            finish(await authApi.verifyOtp({ challengeId, otp, rememberMe: remember }))
          }
        />
      </AuthShell>
    );
  }

  const registerHref = `/register${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`;
  const forInvitation = redirect?.startsWith('/invitations/');
  return (
    <AuthShell
      title="Welcome back"
      subtitle={forInvitation ? 'Sign in to review and accept your invitation.' : 'Sign in to your TaskFlow account.'}
      footer={
        providers?.registration && (
          <>
            New to TaskFlow?{' '}
            <Link href={registerHref} className="font-medium text-primary hover:underline">
              Create account
            </Link>
          </>
        )
      }
    >
      <div className="space-y-5">
        {unreachable && <Notice>The server could not be reached. Check your connection and reload.</Notice>}
        {error && <Notice>{error}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}

        {tabs.length > 1 && (
          <div role="tablist" aria-label="Sign-in method" className="flex rounded-xl bg-muted p-1">
            {tabs.map((t) => (
              <button
                key={t}
                role="tab"
                type="button"
                aria-selected={method === t}
                onClick={() => choose(t)}
                className={cn(
                  'h-9 flex-1 rounded-lg text-[13px] font-medium transition-colors',
                  method === t ? 'bg-surface text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {TAB_LABELS[t]}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={submit} className="space-y-4" noValidate>
          <IdentifierField
            mode={method === 'password' ? 'any' : method === 'whatsapp' ? 'phone' : 'email'}
            value={identifier}
            onChange={(v) => {
              setIdentifier(v);
              rememberIdentifier(v);
              setFieldError(null);
            }}
            country={country.iso}
            onCountry={setIso}
            error={fieldError}
          />
          {method === 'password' && (
            <PasswordField
              value={password}
              onChange={(v) => {
                setPassword(v);
                setPasswordError(null);
              }}
              error={passwordError}
              action={
                <Link
                  href="/forgot-password"
                  className="text-sm font-medium text-primary hover:underline"
                >
                  Forgot password?
                </Link>
              }
            />
          )}
          <Checkbox checked={remember} onChange={setRemember}>
            Remember me on this device
          </Checkbox>
          <Button type="submit" loading={busy === 'submit'} disabled={busy !== null} className="h-11 w-full rounded-xl text-sm">
            {method === 'password' ? 'Sign in' : method === 'whatsapp' ? 'Continue with WhatsApp' : 'Email me a code'}
          </Button>
        </form>

        {method === 'password' && tabs.length > 1 && (
          <button
            type="button"
            onClick={() => choose(tabs.includes('email') && detectIdentifier(identifier) === 'EMAIL' ? 'email' : tabs[1])}
            className="w-full text-center text-sm font-medium text-primary hover:underline"
          >
            Login with OTP instead
          </button>
        )}

        {(providers?.google || (providers?.whatsappOtp && method !== 'whatsapp')) && (
          <>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or
              <span className="h-px flex-1 bg-border" />
            </div>
            <div className="space-y-2.5">
              {providers?.whatsappOtp && method !== 'whatsapp' && (
                <Button type="button" variant="outline" onClick={() => choose('whatsapp')} className="h-11 w-full rounded-xl text-sm">
                  Continue with WhatsApp
                </Button>
              )}
              {providers?.google && (
                <Button
                  type="button"
                  variant="outline"
                  loading={busy === 'google'}
                  disabled={busy !== null}
                  onClick={google}
                  className="h-11 w-full rounded-xl text-sm"
                >
                  Continue with Google
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </AuthShell>
  );
}
