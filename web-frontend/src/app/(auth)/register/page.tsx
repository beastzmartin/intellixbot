'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { AuthShell, Notice } from '@/components/auth/AuthShell';
import { Checkbox, IdentifierField, PasswordField, TermsText, TextField, useCountry } from '@/components/auth/fields';
import { CodeStep } from '@/components/auth/CodeStep';
import { MfaStep } from '@/components/auth/MfaStep';
import { authApi, AuthProviders, Challenge, isMfa, isSuccess, LoginOutcome } from '@/lib/api/auth.api';
import { saasApi } from '@/lib/api/saas.api';
import { detectIdentifier, recallIdentifier, safeInternalPath } from '@/lib/auth/auth-helpers';
import { useCompleteLogin } from '@/lib/auth/useCompleteLogin';

export default function RegisterPage() {
  const complete = useCompleteLogin();
  const { country, setIso, format } = useCountry();
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [channel, setChannel] = useState<'email' | 'phone'>('phone');
  const [phoneOnly, setPhoneOnly] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [redirect, setRedirect] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [existing, setExisting] = useState<(() => Promise<void>) | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const frag = new URLSearchParams(window.location.hash.slice(1));
    setRedirect(safeInternalPath(q.get('redirect') || frag.get('redirect')));
    if (frag.get('registrationToken')) setToken(frag.get('registrationToken'));
    if (frag.get('displayName')) setName(frag.get('displayName') as string);
    const prefill = recallIdentifier();
    if (prefill) {
      if (!prefill.includes('@')) setIdentifier(prefill);
    }
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    saasApi.site().then((s) => setPhoneOnly(s.phoneOnlyRegistration !== false), () => undefined);
    authApi
      .providers()
      .then((p) => {
        setProviders(p);
        if (p.emailOtp && !p.whatsappOtp) setChannel('email');
      })
      .catch(() => setErrors({ form: 'The server could not be reached. Check your connection and reload.' }));
  }, []);

  const finish = async (res: LoginOutcome) => {
    if (isMfa(res)) {
      setChallenge(null);
      setMfaToken(res.mfaToken);
    } else if (isSuccess(res)) {
      if (res.accountAlreadyExisted) setExisting(() => () => complete(res, redirect));
      else await complete(res, redirect);
    }
  };

  const clear = (key: string) =>
    setErrors((cur) => {
      if (!cur[key]) return cur;
      const { [key]: _gone, ...rest } = cur;
      return rest;
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (name.trim().length < 2) next.name = 'Enter your full name.';
    const kind = detectIdentifier(identifier);
    if (!token && channel === 'email' && kind !== 'EMAIL') next.identifier = 'Enter a valid email address.';
    if (!token && channel === 'phone' && kind !== 'PHONE') next.identifier = 'Enter a valid mobile number.';
    if (password && password !== confirm) next.confirm = 'The passwords do not match.';
    if (!accepted) next.terms = 'Accept the terms to continue.';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const common = { displayName: name.trim(), password: password || undefined, acceptTerms: true };
      if (token) await finish(await authApi.completeRegistration({ registrationToken: token, ...common }));
      else
        setChallenge(
          await authApi.register({ identifier: channel === 'phone' ? format(identifier) : identifier.trim(), ...common }),
        );
    } catch (err) {
      const code = (err as { code?: string }).code;
      const message = err instanceof Error ? err.message : 'Could not create your account.';
      setErrors(code === 'PASSWORD_NOT_ACCEPTABLE' ? { password: message } : { form: message });
      if (code === 'REGISTRATION_EXPIRED') setToken(null);
    } finally {
      setBusy(false);
    }
  };

  const loginHref = `/login${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`;

  if (existing) {
    return (
      <AuthShell title="You already have an account">
        <div className="space-y-5">
          <Notice tone="info">
            We signed you in to your existing account. The name and password you just entered were not applied to it.
          </Notice>
          <Button onClick={() => void existing()} className="h-11 w-full rounded-xl text-sm">
            Continue
          </Button>
        </div>
      </AuthShell>
    );
  }
  if (mfaToken) {
    return (
      <AuthShell title="Two-factor authentication" subtitle="This contact already has a protected account.">
        <MfaStep submitLabel="Sign in" onSubmit={async (p) => finish(await authApi.verifyMfa({ mfaToken, ...p }))} />
      </AuthShell>
    );
  }
  if (challenge) {
    return (
      <AuthShell title="Verify your contact">
        <CodeStep
          challenge={challenge}
          submitLabel="Create account"
          onBack={() => setChallenge(null)}
          onVerify={async (challengeId, otp) => finish(await authApi.verifyRegistration({ challengeId, otp }))}
        />
      </AuthShell>
    );
  }

  const none = providers && !providers.registration;
  return (
    <AuthShell
      title={token ? 'Finish creating your account' : 'Create your account'}
      subtitle={
        token
          ? 'Your email is verified. Add your name to continue.'
          : redirect?.startsWith('/invitations/')
            ? 'Use the email or number your invitation was sent to.'
            : phoneOnly
              ? 'You only need your mobile number. You can add an email later.'
              : 'Use an email address or a WhatsApp number. You can add the other later.'
      }
      footer={
        <>
          Already have an account?{' '}
          <Link href={loginHref} className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {errors.form && <Notice>{errors.form}</Notice>}
        {none && !token && (
          <Notice tone="info">
            Registration is unavailable because this server has no WhatsApp or email delivery configured.
          </Notice>
        )}
        <TextField
          label="Full name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            clear('name');
          }}
          autoComplete="name"
          maxLength={50}
          error={errors.name}
        />
        {!token && (
          <div>
            <IdentifierField
              mode={channel}
              value={identifier}
              onChange={(v) => {
                setIdentifier(v);
                clear('identifier');
              }}
              country={country.iso}
              onCountry={setIso}
              error={errors.identifier}
            />
            {!phoneOnly && providers?.emailOtp && providers?.whatsappOtp && (
              <button
                type="button"
                onClick={() => {
                  setChannel(channel === 'email' ? 'phone' : 'email');
                  setIdentifier('');
                  setErrors({});
                }}
                className="mt-2 text-sm font-medium text-primary hover:underline"
              >
                {channel === 'email' ? 'Use a WhatsApp number instead' : 'Use an email address instead'}
              </button>
            )}
          </div>
        )}
        <PasswordField
          label="Password (optional)"
          autoComplete="new-password"
          value={password}
          onChange={(v) => {
            setPassword(v);
            clear('password');
          }}
          error={errors.password}
          showStrength
        />
        {password && (
          <PasswordField
            label="Confirm password"
            autoComplete="new-password"
            value={confirm}
            onChange={(v) => {
              setConfirm(v);
              clear('confirm');
            }}
            error={errors.confirm}
          />
        )}
        <Checkbox checked={accepted} onChange={(v) => {
            setAccepted(v);
            clear('terms');
          }} error={errors.terms}>
          <TermsText />
        </Checkbox>
        <Button type="submit" loading={busy} disabled={Boolean(none && !token)} className="h-11 w-full rounded-xl text-sm">
          {token ? 'Create account' : 'Continue'}
        </Button>
      </form>
    </AuthShell>
  );
}
