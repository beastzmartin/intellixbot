'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { AuthShell, Notice } from '@/components/auth/AuthShell';
import {
  Checkbox,
  GoogleSignInButton,
  IdentifierField,
  PasswordField,
  TermsText,
  TextField,
  useCountry,
} from '@/components/auth/fields';
import { CodeStep } from '@/components/auth/CodeStep';
import { MfaStep } from '@/components/auth/MfaStep';
import {
  authApi,
  AuthProviders,
  Challenge,
  isMfa,
  isPhoneGate,
  isSuccess,
  LoginOutcome,
} from '@/lib/api/auth.api';
import {
  clearPendingRegistration,
  detectIdentifier,
  loadPendingRegistration,
  passwordStrength,
  recallIdentifier,
  rememberIdentifier,
  safeInternalPath,
  savePendingRegistration,
} from '@/lib/auth/auth-helpers';
import { useCompleteLogin } from '@/lib/auth/useCompleteLogin';
import { cn } from '@/lib/utils';

type SignupMode = 'email_password' | 'whatsapp';
type Step = 'form' | 'email_otp' | 'phone_collect' | 'phone_otp';

function StepProgress({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="mb-5 flex items-center gap-2 text-xs" aria-label="Registration progress">
      {steps.map((label, idx) => {
        const done = idx < current;
        const active = idx === current;
        return (
          <li key={label} className="flex flex-1 items-center gap-1.5">
            <span
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                done
                  ? 'bg-emerald-600 text-white'
                  : active
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-border bg-muted text-muted-foreground',
              )}
            >
              {done ? '✓' : idx + 1}
            </span>
            <span className={cn('truncate', active ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export default function RegisterPage() {
  const complete = useCompleteLogin();
  const { country, setIso, format } = useCountry();

  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [mode, setMode] = useState<SignupMode>('email_password');
  const [step, setStep] = useState<Step>('form');

  const [token, setToken] = useState<string | null>(null);
  const [providerKind, setProviderKind] = useState<'GOOGLE' | 'EMAIL' | null>(null);
  const [googleAvatar, setGoogleAvatar] = useState<string | null>(null);
  const [redirect, setRedirect] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accepted, setAccepted] = useState(false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'submit' | 'google' | null>(null);
  const [accountExistsHint, setAccountExistsHint] = useState(false);

  const [emailChallenge, setEmailChallenge] = useState<Challenge | null>(null);
  const [phoneChallenge, setPhoneChallenge] = useState<Challenge | null>(null);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [existing, setExisting] = useState<(() => Promise<void>) | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const frag = new URLSearchParams(window.location.hash.slice(1));
    const resolvedRedirect = safeInternalPath(q.get('redirect') || frag.get('redirect'));
    setRedirect(resolvedRedirect);

    const fragTok = frag.get('registrationToken');
    if (fragTok) {
      const fName = frag.get('displayName') || '';
      const fEmail = frag.get('email') || '';
      const fAvatar = frag.get('avatarUrl') || undefined;
      const fProv = (frag.get('provider') as 'GOOGLE' | 'EMAIL') || 'GOOGLE';
      setToken(fragTok);
      setProviderKind(fProv);
      if (fName) setFullName(fName);
      if (fEmail) setEmail(fEmail);
      if (fAvatar) setGoogleAvatar(fAvatar);
      setStep('phone_collect');
      savePendingRegistration({
        registrationToken: fragTok,
        displayName: fName,
        email: fEmail,
        avatarUrl: fAvatar,
        provider: fProv,
        redirect: resolvedRedirect,
      });
    } else {
      const saved = loadPendingRegistration();
      if (saved?.registrationToken) {
        setToken(saved.registrationToken);
        setProviderKind(saved.provider || 'EMAIL');
        if (saved.displayName) setFullName(saved.displayName);
        if (saved.email) setEmail(saved.email);
        if (saved.phoneNumber) setPhone(saved.phoneNumber);
        if (saved.avatarUrl) setGoogleAvatar(saved.avatarUrl);
        if (saved.redirect && !resolvedRedirect) setRedirect(saved.redirect);
        setStep('phone_collect');
      } else {
        const prefill = recallIdentifier();
        if (prefill) {
          if (prefill.includes('@')) setEmail(prefill);
          else setPhone(prefill);
        }
      }
    }

    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    authApi
      .providers()
      .then((p) => {
        setProviders(p);
        if (!p.emailOtp && p.whatsappOtp) setMode('whatsapp');
      })
      .catch(() =>
        setErrors({ form: 'The server could not be reached. Check your connection and reload.' }),
      );
  }, []);

  const clear = (key: string) =>
    setErrors((cur) => {
      if (!cur[key]) return cur;
      const { [key]: _gone, ...rest } = cur;
      return rest;
    });

  const resetPending = () => {
    clearPendingRegistration();
    setToken(null);
    setProviderKind(null);
    setGoogleAvatar(null);
    setPhoneChallenge(null);
    setEmailChallenge(null);
    setStep('form');
    setErrors({});
  };

  const finish = async (res: LoginOutcome) => {
    clearPendingRegistration();
    if (isMfa(res)) {
      setEmailChallenge(null);
      setPhoneChallenge(null);
      setMfaToken(res.mfaToken);
    } else if (isPhoneGate(res)) {
      setStep('phone_collect');
    } else if (isSuccess(res)) {
      if (res.accountAlreadyExisted) setExisting(() => () => complete(res, redirect));
      else await complete(res, redirect);
    }
  };

  const validateFullName = (v: string) =>
    v.trim().length < 2 ? 'Enter your full name (at least 2 characters).' : '';
  const validateEmail = (v: string) =>
    detectIdentifier(v) !== 'EMAIL' ? 'Enter a valid email address.' : '';
  const validatePhone = (v: string) =>
    detectIdentifier(v) !== 'PHONE' ? 'Enter a valid mobile number with country code.' : '';
  const validatePassword = (v: string, required: boolean) => {
    if (!required && !v) return '';
    if (!v) return 'Enter a password.';
    const st = passwordStrength(v, providers?.passwordPolicy);
    return st.score <= 1 ? st.hint || 'Choose a stronger password.' : '';
  };

  const submitInitialForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountExistsHint(false);
    const next: Record<string, string> = {};
    const nameErr = validateFullName(fullName);
    if (nameErr) next.name = nameErr;

    if (mode === 'email_password') {
      const emailErr = validateEmail(email);
      const phoneErr = validatePhone(phone);
      const pwErr = validatePassword(password, true);
      if (emailErr) next.email = emailErr;
      if (phoneErr) next.phone = phoneErr;
      if (pwErr) next.password = pwErr;
      if (password && password !== confirm) next.confirm = 'Passwords do not match.';
      if (!accepted) next.terms = 'Accept the Terms of Service and Privacy Policy.';
      setErrors(next);
      if (Object.keys(next).length) return;

      setBusy('submit');
      try {
        const canonicalPhone = format(phone);
        const res = await authApi.startEmailRegistration({
          fullName: fullName.trim(),
          email: email.trim(),
          phoneNumber: canonicalPhone,
          defaultCountryCode: country.code,
          password,
          confirmPassword: confirm,
          acceptTerms: true,
        });
        setEmailChallenge(res);
        setStep('email_otp');
      } catch (err) {
        const code = (err as { code?: string }).code;
        const message = err instanceof Error ? err.message : 'Could not start registration.';
        if (code === 'ACCOUNT_ALREADY_EXISTS') {
          rememberIdentifier(email.trim() || phone.trim());
          setAccountExistsHint(true);
        }
        setErrors(code === 'PASSWORD_NOT_ACCEPTABLE' ? { password: message } : { form: message });
      } finally {
        setBusy(null);
      }
      return;
    }

    const phoneErr = validatePhone(phone);
    const pwErr = validatePassword(password, false);
    if (phoneErr) next.phone = phoneErr;
    if (pwErr) next.password = pwErr;
    if (password && password !== confirm) next.confirm = 'Passwords do not match.';
    if (!accepted) next.terms = 'Accept the Terms of Service and Privacy Policy.';
    setErrors(next);
    if (Object.keys(next).length) return;

    setBusy('submit');
    try {
      const ch = await authApi.register({
        identifier: format(phone),
        displayName: fullName.trim(),
        password: password || undefined,
        acceptTerms: true,
      });
      setPhoneChallenge(ch);
      setStep('phone_otp');
    } catch (err) {
      const code = (err as { code?: string }).code;
      const message = err instanceof Error ? err.message : 'Could not create your account.';
      setErrors(code === 'PASSWORD_NOT_ACCEPTABLE' ? { password: message } : { form: message });
    } finally {
      setBusy(null);
    }
  };

  const submitPhoneForToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const needsPhone = providers?.requirePhoneVerification !== false;
    const next: Record<string, string> = {};
    const nameErr = validateFullName(fullName);
    const phoneErr = needsPhone ? validatePhone(phone) : '';
    const pwErr = validatePassword(password, false);
    if (nameErr) next.name = nameErr;
    if (phoneErr) next.phone = phoneErr;
    if (pwErr) next.password = pwErr;
    if (password && password !== confirm) next.confirm = 'Passwords do not match.';
    if (!accepted) next.terms = 'Accept the Terms of Service and Privacy Policy.';
    setErrors(next);
    if (Object.keys(next).length) return;

    setBusy('submit');
    try {
      if (!needsPhone) {
        const res = await authApi.completeRegistration({
          registrationToken: token,
          displayName: fullName.trim(),
          password: password || undefined,
          acceptTerms: true,
        });
        await finish(res);
        return;
      }
      const formatted = format(phone);
      const ch = await authApi.sendRegistrationPhoneOtp({
        registrationToken: token,
        phoneNumber: formatted,
        defaultCountryCode: country.code,
        displayName: fullName.trim(),
      });
      savePendingRegistration({
        registrationToken: token,
        displayName: fullName.trim(),
        email: email || undefined,
        avatarUrl: googleAvatar || undefined,
        provider: providerKind || 'GOOGLE',
        phoneNumber: formatted,
        redirect,
      });
      setPhoneChallenge(ch);
      setStep('phone_otp');
    } catch (err) {
      const code = (err as { code?: string }).code;
      const message = err instanceof Error ? err.message : 'Could not complete registration.';
      setErrors({ form: message });
      if (code === 'REGISTRATION_EXPIRED') resetPending();
    } finally {
      setBusy(null);
    }
  };

  const startGoogle = async () => {
    setBusy('google');
    setErrors({});
    try {
      const { authorizationUrl } = await authApi.startGoogle(redirect);
      window.location.assign(authorizationUrl);
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : 'Google sign-in is unavailable.' });
      setBusy(null);
    }
  };

  const loginHref = `/login${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`;

  if (existing) {
    return (
      <AuthShell title="You already have an account">
        <div className="space-y-5">
          <Notice tone="info">
            We signed you in to your existing account and preserved your workspaces and roles without creating duplicates.
          </Notice>
          <Button onClick={() => void existing()} className="h-11 w-full rounded-xl text-sm">
            Continue to workspace
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (mfaToken) {
    return (
      <AuthShell title="Two-factor authentication" subtitle="This account has two-factor authentication enabled.">
        <MfaStep submitLabel="Sign in" onSubmit={async (p) => finish(await authApi.verifyMfa({ mfaToken, ...p }))} />
      </AuthShell>
    );
  }

  if (step === 'email_otp' && emailChallenge) {
    return (
      <AuthShell title="Verify your email address" subtitle="Enter the 6-digit code sent to your inbox.">
        <StepProgress steps={['Account', 'Email OTP', 'WhatsApp OTP']} current={1} />
        <CodeStep
          challenge={emailChallenge}
          submitLabel="Verify email & continue"
          backLabel="Edit registration details"
          onBack={() => setStep('form')}
          onVerify={async (challengeId, otp) => {
            const res = await authApi.verifyEmailRegistration({ challengeId, otp });
            setToken(res.registrationToken);
            setProviderKind('EMAIL');
            savePendingRegistration({
              registrationToken: res.registrationToken,
              displayName: res.displayName || fullName,
              email: res.email || email,
              phoneNumber: res.phoneNumber || format(phone),
              provider: 'EMAIL',
              redirect,
            });
            if (res.challenge) {
              setPhoneChallenge(res.challenge);
              setStep('phone_otp');
            } else {
              setStep('phone_collect');
            }
          }}
        />
      </AuthShell>
    );
  }

  if (step === 'phone_otp' && phoneChallenge) {
    return (
      <AuthShell
        title="Verify your WhatsApp number"
        subtitle="A verified mobile number is required to secure your unified account."
      >
        <StepProgress
          steps={token ? (providerKind === 'GOOGLE' ? ['Google Profile', 'Mobile Number', 'WhatsApp OTP'] : ['Account', 'Email OTP', 'WhatsApp OTP']) : ['Mobile Details', 'WhatsApp OTP']}
          current={token ? 2 : 1}
        />
        <CodeStep
          challenge={phoneChallenge}
          submitLabel="Verify & create account"
          backLabel="Change mobile number"
          onBack={() => setStep(token ? 'phone_collect' : 'form')}
          onVerify={async (challengeId, otp) => {
            if (token) {
              await finish(
                await authApi.verifyRegistrationPhoneOtp({
                  registrationToken: token,
                  challengeId,
                  otp,
                  displayName: fullName.trim() || undefined,
                  password: providerKind === 'GOOGLE' && password ? password : undefined,
                  acceptTerms: true,
                }),
              );
            } else {
              await finish(await authApi.verifyRegistration({ challengeId, otp }));
            }
          }}
        />
      </AuthShell>
    );
  }

  if (step === 'phone_collect' && token) {
    const needsPhone = providers?.requirePhoneVerification !== false;
    return (
      <AuthShell
        title="Complete your profile"
        subtitle={
          providerKind === 'GOOGLE'
            ? needsPhone
              ? 'Your Google identity is verified. Confirm your WhatsApp number to complete signup.'
              : 'Your Google identity is verified. Confirm your details to create your account.'
            : 'Your email is verified. Verify your WhatsApp number to activate your account.'
        }
        footer={
          <button type="button" onClick={resetPending} className="font-medium text-primary hover:underline">
            Start over with a different account
          </button>
        }
      >
        <StepProgress
          steps={
            providerKind === 'GOOGLE'
              ? needsPhone
                ? ['Google Verified', 'Mobile & Profile', 'WhatsApp OTP']
                : ['Google Verified', 'Profile']
              : ['Details', 'Email OTP', 'WhatsApp OTP']
          }
          current={providerKind === 'GOOGLE' ? 1 : 2}
        />

        <form onSubmit={submitPhoneForToken} className="space-y-4" noValidate>
          {(email || googleAvatar) && (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3">
              {googleAvatar ? (
                <img src={googleAvatar} alt={fullName || email} className="h-9 w-9 rounded-full object-cover" />
              ) : (
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                  {(fullName || email || 'U').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{fullName || 'Verified identity'}</p>
                {email && <p className="truncate text-xs text-muted-foreground">{email}</p>}
              </div>
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {providerKind === 'GOOGLE' ? 'Google' : 'Email verified'}
              </span>
            </div>
          )}

          {errors.form && <Notice>{errors.form}</Notice>}

          <TextField
            label="Full name"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              clear('name');
            }}
            onBlur={() => {
              const e = validateFullName(fullName);
              if (e) setErrors((c) => ({ ...c, name: e }));
            }}
            autoComplete="name"
            maxLength={50}
            error={errors.name}
          />

          {needsPhone && (
            <IdentifierField
              mode="phone"
              label="WhatsApp mobile number"
              value={phone}
              onChange={(v) => {
                setPhone(v);
                clear('phone');
              }}
              onBlur={() => {
                if (!phone.trim()) return;
                const e = validatePhone(phone);
                if (e) setErrors((c) => ({ ...c, phone: e }));
              }}
              country={country.iso}
              onCountry={setIso}
              showCountryPicker
              error={errors.phone}
              autoFocus={!phone}
            />
          )}

          {providerKind === 'GOOGLE' && (
            <>
              <PasswordField
                label="Password (optional)"
                autoComplete="new-password"
                value={password}
                policy={providers?.passwordPolicy}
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
            </>
          )}

          <Checkbox
            checked={accepted}
            onChange={(v) => {
              setAccepted(v);
              clear('terms');
            }}
            error={errors.terms}
          >
            <TermsText termsUrl={providers?.termsUrl} privacyUrl={providers?.privacyUrl} />
          </Checkbox>

          <Button type="submit" loading={busy === 'submit'} className="h-11 w-full rounded-xl text-sm">
            {needsPhone ? 'Send WhatsApp verification code' : 'Create account'}
          </Button>
        </form>
      </AuthShell>
    );
  }

  const regDisabled = providers && !providers.registration;
  return (
    <AuthShell
      title="Create your account"
      subtitle="One unified account across Email, Google, and WhatsApp OTP with workspace isolation."
      footer={
        <>
          Already have an account?{' '}
          <Link href={loginHref} className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <div className="space-y-5">
        {providers?.google && (
          <>
            <GoogleSignInButton loading={busy === 'google'} disabled={busy !== null} onClick={startGoogle} />
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or create with
              <span className="h-px flex-1 bg-border" />
            </div>
          </>
        )}

        {providers?.emailOtp && providers?.whatsappOtp && (
          <div role="tablist" aria-label="Registration method" className="flex rounded-xl bg-muted p-1">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'email_password'}
              onClick={() => {
                setMode('email_password');
                setErrors({});
                setAccountExistsHint(false);
              }}
              className={cn(
                'h-9 flex-1 rounded-lg text-[13px] font-medium transition-colors',
                mode === 'email_password'
                  ? 'bg-surface text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Email & Password
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'whatsapp'}
              onClick={() => {
                setMode('whatsapp');
                setErrors({});
                setAccountExistsHint(false);
              }}
              className={cn(
                'h-9 flex-1 rounded-lg text-[13px] font-medium transition-colors',
                mode === 'whatsapp'
                  ? 'bg-surface text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Mobile WhatsApp OTP
            </button>
          </div>
        )}

        <StepProgress
          steps={mode === 'email_password' ? ['Details', 'Email OTP', 'WhatsApp OTP'] : ['Mobile Details', 'WhatsApp OTP']}
          current={0}
        />

        <form onSubmit={submitInitialForm} className="space-y-4" noValidate>
          {errors.form && (
            <Notice>
              {errors.form}
              {accountExistsHint && (
                <div className="mt-2">
                  <Link href={loginHref} className="font-semibold text-primary hover:underline">
                    Sign in with your existing account →
                  </Link>
                </div>
              )}
            </Notice>
          )}
          {regDisabled && (
            <Notice tone="info">
              Self-registration is currently disabled or verification providers are not configured.
            </Notice>
          )}

          <TextField
            label="Full name"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              clear('name');
            }}
            onBlur={() => {
              if (!fullName.trim()) return;
              const e = validateFullName(fullName);
              if (e) setErrors((c) => ({ ...c, name: e }));
            }}
            autoComplete="name"
            placeholder="Sam Rivera"
            maxLength={50}
            error={errors.name}
          />

          {mode === 'email_password' && (
            <IdentifierField
              mode="email"
              label="Work or personal email"
              value={email}
              onChange={(v) => {
                setEmail(v);
                clear('email');
              }}
              onBlur={() => {
                if (!email.trim()) return;
                const e = validateEmail(email);
                if (e) setErrors((c) => ({ ...c, email: e }));
              }}
              country={country.iso}
              onCountry={setIso}
              error={errors.email}
            />
          )}

          <IdentifierField
            mode="phone"
            label="Mobile number (WhatsApp OTP required)"
            value={phone}
            onChange={(v) => {
              setPhone(v);
              clear('phone');
            }}
            onBlur={() => {
              if (!phone.trim()) return;
              const e = validatePhone(phone);
              if (e) setErrors((c) => ({ ...c, phone: e }));
            }}
            country={country.iso}
            onCountry={setIso}
            showCountryPicker
            error={errors.phone}
          />

          <PasswordField
            label={mode === 'email_password' ? 'Password' : 'Password (optional)'}
            autoComplete="new-password"
            value={password}
            policy={providers?.passwordPolicy}
            onChange={(v) => {
              setPassword(v);
              clear('password');
            }}
            onBlur={() => {
              if (!password) return;
              const e = validatePassword(password, mode === 'email_password');
              if (e) setErrors((c) => ({ ...c, password: e }));
            }}
            error={errors.password}
            showStrength
          />

          {(mode === 'email_password' || Boolean(password)) && (
            <PasswordField
              label="Confirm password"
              autoComplete="new-password"
              value={confirm}
              onChange={(v) => {
                setConfirm(v);
                clear('confirm');
              }}
              onBlur={() => {
                if (confirm && confirm !== password) {
                  setErrors((c) => ({ ...c, confirm: 'Passwords do not match.' }));
                }
              }}
              error={errors.confirm}
            />
          )}

          <Checkbox
            checked={accepted}
            onChange={(v) => {
              setAccepted(v);
              clear('terms');
            }}
            error={errors.terms}
          >
            <TermsText termsUrl={providers?.termsUrl} privacyUrl={providers?.privacyUrl} />
          </Checkbox>

          <Button
            type="submit"
            loading={busy === 'submit'}
            disabled={Boolean(regDisabled) || busy !== null}
            className="h-11 w-full rounded-xl text-sm"
          >
            {mode === 'email_password' ? 'Continue to email verification' : 'Send WhatsApp code'}
          </Button>
        </form>
      </div>
    </AuthShell>
  );
}
