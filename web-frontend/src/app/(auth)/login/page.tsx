'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { AuthShell, Notice, useSite } from '@/components/auth/AuthShell';
import {
  Checkbox,
  GoogleSignInButton,
  IdentifierField,
  PasswordField,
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

const TAB_LABELS: Record<Method, string> = {
  password: 'Password',
  whatsapp: 'WhatsApp OTP',
  email: 'Email OTP',
};

interface PendingGoogleLink {
  linkToken: string;
  maskedEmail: string;
  maskedPhone?: string;
  displayName?: string;
  methods: Array<'PASSWORD' | 'WHATSAPP_OTP' | 'EMAIL_OTP'>;
  hasMfa: boolean;
}

interface PendingPhoneGate {
  phoneVerificationToken: string;
  hasPhone: boolean;
  maskedPhone?: string;
  email?: string;
  displayName?: string;
}

export default function LoginPage() {
  const router = useRouter();
  const siteName = useSite()?.appName || 'IntellixBot';
  const complete = useCompleteLogin();
  const { isAuthenticated, isLoading } = useAuth();
  const { country, setIso, format } = useCountry();

  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [method, setMethod] = useState<Method>('password');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [googleLink, setGoogleLink] = useState<PendingGoogleLink | null>(null);
  const [linkProofMode, setLinkProofMode] = useState<'PASSWORD' | 'WHATSAPP_OTP' | 'EMAIL_OTP'>('PASSWORD');
  const [linkPassword, setLinkPassword] = useState('');
  const [linkMfaCode, setLinkMfaCode] = useState('');
  const [linkChallenge, setLinkChallenge] = useState<Challenge | null>(null);

  const [phoneGate, setPhoneGate] = useState<PendingPhoneGate | null>(null);
  const [gatePhone, setGatePhone] = useState('');
  const [gateChallenge, setGateChallenge] = useState<Challenge | null>(null);

  const [redirect, setRedirect] = useState<string | null>(null);
  const [busy, setBusy] = useState<'submit' | 'google' | 'link' | 'gate' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [touchedId, setTouchedId] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [handled, setHandled] = useState(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const frag = new URLSearchParams(window.location.hash.slice(1));
    setRedirect(safeInternalPath(q.get('redirect') || frag.get('redirect')));
    setIdentifier(recallIdentifier());
    if (q.get('reset') === '1') setNotice('Password changed. Sign in with your new password.');
    if (frag.get('mfaToken')) setMfaToken(frag.get('mfaToken'));

    const linkToken = frag.get('linkToken');
    if (linkToken) {
      const methodsRaw = (frag.get('methods') || 'PASSWORD')
        .split(',')
        .filter((x): x is 'PASSWORD' | 'WHATSAPP_OTP' | 'EMAIL_OTP' =>
          ['PASSWORD', 'WHATSAPP_OTP', 'EMAIL_OTP'].includes(x),
        );
      setGoogleLink({
        linkToken,
        maskedEmail: frag.get('email') || 'your email',
        maskedPhone: frag.get('phone') || undefined,
        displayName: frag.get('displayName') || undefined,
        methods: methodsRaw.length ? methodsRaw : ['PASSWORD'],
        hasMfa: frag.get('hasMfa') === 'true',
      });
      setLinkProofMode(methodsRaw.includes('PASSWORD') ? 'PASSWORD' : methodsRaw[0] || 'PASSWORD');
    } else if (frag.get('phoneVerificationToken')) {
      setPhoneGate({
        phoneVerificationToken: frag.get('phoneVerificationToken') as string,
        hasPhone: frag.get('hasPhone') === 'true',
        maskedPhone: frag.get('phone') || undefined,
        email: frag.get('email') || undefined,
        displayName: frag.get('displayName') || undefined,
      });
    } else if (frag.get('error')) {
      setError(authErrorMessage(frag.get('error') as string));
    }

    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    authApi
      .providers()
      .then((p) => {
        setProviders(p);
        if (!p.password && p.whatsappOtp) setMethod('whatsapp');
        else if (!p.password && p.emailOtp) setMethod('email');
      })
      .catch(() => setUnreachable(true));
  }, []);

  useEffect(() => {
    if (
      !isLoading &&
      isAuthenticated &&
      !handled &&
      !busy &&
      !mfaToken &&
      !challenge &&
      !googleLink &&
      !phoneGate
    ) {
      setHandled(true);
      void complete(null, redirect);
    }
  }, [
    isLoading,
    isAuthenticated,
    handled,
    busy,
    mfaToken,
    challenge,
    googleLink,
    phoneGate,
    complete,
    redirect,
  ]);

  const tabs = useMemo<Method[]>(
    () => [
      ...(providers?.password !== false ? (['password'] as const) : []),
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
    setTouchedId(false);
  };

  const validateIdentifierInput = (val: string, curMethod: Method): string | null => {
    const kind = detectIdentifier(val);
    const wanted = curMethod === 'whatsapp' ? 'PHONE' : curMethod === 'email' ? 'EMAIL' : null;
    if (kind === 'UNKNOWN' || (wanted && kind !== wanted)) {
      return wanted === 'PHONE'
        ? 'Enter a valid WhatsApp mobile number.'
        : wanted === 'EMAIL'
          ? 'Enter a valid email address.'
          : 'Enter a valid email address or mobile number.';
    }
    return null;
  };

  const finish = async (res: LoginOutcome) => {
    setHandled(true);
    if (isMfa(res)) {
      setChallenge(null);
      setGoogleLink(null);
      setPhoneGate(null);
      setMfaToken(res.mfaToken);
    } else if (isPhoneGate(res)) {
      setChallenge(null);
      setGoogleLink(null);
      setMfaToken(null);
      setPhoneGate({
        phoneVerificationToken: res.phoneVerificationToken,
        hasPhone: res.hasPhoneOnFile,
        maskedPhone: res.maskedPhoneNumber,
        email: res.userPreview?.email || undefined,
        displayName: res.userPreview?.displayName || undefined,
      });
    } else if (isSuccess(res)) {
      await complete(res, redirect);
    } else {
      const frag = new URLSearchParams({
        registrationToken: res.registrationToken,
        ...(res.displayName ? { displayName: res.displayName } : {}),
        ...(res.email ? { email: res.email } : {}),
        ...(redirect ? { redirect } : {}),
      });
      router.push(`/register#${frag}`);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPasswordError(null);
    setTouchedId(true);
    const idErr = validateIdentifierInput(identifier, method);
    if (idErr) {
      setFieldError(idErr);
      return;
    }
    setFieldError(null);
    if (method === 'password' && !password) {
      setPasswordError('Enter your password.');
      return;
    }
    setBusy('submit');
    try {
      const kind = detectIdentifier(identifier);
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
      <AuthShell
        title="Two-factor authentication"
        subtitle="Enter the 6-digit verification code from your authenticator app."
      >
        <MfaStep
          submitLabel="Sign in"
          onSubmit={async (proof) => finish(await authApi.verifyMfa({ mfaToken, ...proof }))}
          onBack={() => setMfaToken(null)}
        />
      </AuthShell>
    );
  }

  if (phoneGate) {
    if (gateChallenge) {
      return (
        <AuthShell
          title="Verify your mobile number"
          subtitle="Complete WhatsApp OTP verification to access your workspaces."
        >
          <CodeStep
            challenge={gateChallenge}
            submitLabel="Verify and open workspace"
            backLabel="Change mobile number"
            onBack={() => setGateChallenge(null)}
            onVerify={async (challengeId, otp) =>
              finish(
                await authApi.verifyPhoneGateOtp({
                  phoneVerificationToken: phoneGate.phoneVerificationToken,
                  challengeId,
                  otp,
                  rememberMe: remember,
                }),
              )
            }
          />
        </AuthShell>
      );
    }

    return (
      <AuthShell
        title="Mobile verification required"
        subtitle={`Welcome${phoneGate.displayName ? `, ${phoneGate.displayName}` : ''}. Verify a WhatsApp mobile number before continuing.`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            if (!phoneGate.hasPhone && detectIdentifier(gatePhone) !== 'PHONE') {
              setFieldError('Enter a valid mobile number with country code.');
              return;
            }
            setBusy('gate');
            try {
              const ch = await authApi.sendPhoneGateOtp({
                phoneVerificationToken: phoneGate.phoneVerificationToken,
                ...(gatePhone.trim() ? { phoneNumber: format(gatePhone), defaultCountryCode: country.code } : {}),
              });
              setGateChallenge(ch);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not send WhatsApp verification code.');
            } finally {
              setBusy(null);
            }
          }}
          className="space-y-4"
          noValidate
        >
          {error && <Notice>{error}</Notice>}
          <Notice tone="info">
            {phoneGate.hasPhone && phoneGate.maskedPhone
              ? `We will send a 6-digit code to ${phoneGate.maskedPhone}.`
              : 'All workspace accounts require a verified mobile number for WhatsApp OTP security.'}
          </Notice>
          <IdentifierField
            mode="phone"
            label={phoneGate.hasPhone ? 'Confirm or enter mobile number' : 'WhatsApp mobile number'}
            value={gatePhone}
            onChange={(v) => {
              setGatePhone(v);
              setFieldError(null);
            }}
            country={country.iso}
            onCountry={setIso}
            showCountryPicker
            error={fieldError}
            autoFocus
          />
          <Button type="submit" loading={busy === 'gate'} className="h-11 w-full rounded-xl text-sm">
            Send WhatsApp code
          </Button>
          <button
            type="button"
            onClick={() => {
              setPhoneGate(null);
              setError(null);
            }}
            className="w-full text-center text-sm text-muted-foreground hover:text-foreground"
          >
            Back to sign in
          </button>
        </form>
      </AuthShell>
    );
  }

  if (googleLink) {
    if (linkChallenge) {
      return (
        <AuthShell
          title="Confirm Google connection"
          subtitle={`Verify the code sent to connect Google to ${googleLink.maskedEmail}.`}
        >
          <div className="space-y-4">
            {googleLink.hasMfa && (
              <TextField
                label="Authenticator code"
                value={linkMfaCode}
                onChange={(e) => setLinkMfaCode(e.target.value)}
                placeholder="6-digit 2FA code"
              />
            )}
            <CodeStep
              challenge={linkChallenge}
              submitLabel="Connect Google & Sign In"
              backLabel="Try another verification method"
              onBack={() => setLinkChallenge(null)}
              onVerify={async (challengeId, otp) =>
                finish(
                  await authApi.confirmGoogleLink({
                    linkToken: googleLink.linkToken,
                    challengeId,
                    otp,
                    ...(googleLink.hasMfa && linkMfaCode ? { mfaCode: linkMfaCode } : {}),
                    rememberMe: remember,
                  }),
                )
              }
            />
          </div>
        </AuthShell>
      );
    }

    return (
      <AuthShell
        title="Connect Google to existing account"
        subtitle={`An account already exists for ${googleLink.maskedEmail}. Verify ownership once to link Google without creating duplicates.`}
      >
        <div className="space-y-4">
          {error && <Notice>{error}</Notice>}
          {googleLink.methods.length > 1 && (
            <div className="flex rounded-xl bg-muted p-1">
              {googleLink.methods.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setLinkProofMode(m);
                    setError(null);
                  }}
                  className={cn(
                    'h-9 flex-1 rounded-lg text-xs font-medium transition-colors',
                    linkProofMode === m ? 'bg-surface text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {m === 'PASSWORD' ? 'Password' : m === 'WHATSAPP_OTP' ? 'WhatsApp OTP' : 'Email OTP'}
                </button>
              ))}
            </div>
          )}

          {linkProofMode === 'PASSWORD' ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setBusy('link');
                try {
                  await finish(
                    await authApi.confirmGoogleLink({
                      linkToken: googleLink.linkToken,
                      password: linkPassword,
                      ...(googleLink.hasMfa && linkMfaCode ? { mfaCode: linkMfaCode } : {}),
                      rememberMe: remember,
                    }),
                  );
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Verification failed.');
                } finally {
                  setBusy(null);
                }
              }}
              className="space-y-4"
              noValidate
            >
              <PasswordField
                label="Existing account password"
                value={linkPassword}
                onChange={setLinkPassword}
                autoFocus
              />
              {googleLink.hasMfa && (
                <TextField
                  label="Authenticator or recovery code"
                  value={linkMfaCode}
                  onChange={(e) => setLinkMfaCode(e.target.value)}
                  placeholder="6-digit 2FA code"
                />
              )}
              <Button type="submit" loading={busy === 'link'} className="h-11 w-full rounded-xl text-sm">
                Verify, Link Google & Sign In
              </Button>
            </form>
          ) : (
            <div className="space-y-3">
              <Notice tone="info">
                Send a one-time code to your verified{' '}
                {linkProofMode === 'WHATSAPP_OTP'
                  ? `WhatsApp (${googleLink.maskedPhone || 'mobile number'})`
                  : `email (${googleLink.maskedEmail})`}.
              </Notice>
              <Button
                type="button"
                loading={busy === 'link'}
                onClick={async () => {
                  setBusy('link');
                  setError(null);
                  try {
                    setLinkChallenge(
                      await authApi.sendGoogleLinkChallenge({
                        linkToken: googleLink.linkToken,
                        channel: linkProofMode === 'WHATSAPP_OTP' ? 'WHATSAPP' : 'EMAIL',
                      }),
                    );
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Could not send code.');
                  } finally {
                    setBusy(null);
                  }
                }}
                className="h-11 w-full rounded-xl text-sm"
              >
                Send verification code
              </Button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setGoogleLink(null);
              setError(null);
            }}
            className="w-full text-center text-sm text-muted-foreground hover:text-foreground"
          >
            Cancel and return to sign in
          </button>
        </div>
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
      subtitle={
        forInvitation
          ? 'Sign in to review and accept your invitation.'
          : `Sign in to your unified ${siteName} account.`
      }
      footer={
        providers?.registration !== false && (
          <>
            New to {siteName}?{' '}
            <Link href={registerHref} className="font-medium text-primary hover:underline">
              Create an account
            </Link>
          </>
        )
      }
    >
      <div className="space-y-5">
        {unreachable && <Notice>The server could not be reached. Check your connection and reload.</Notice>}
        {error && <Notice>{error}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}

        {providers?.google && (
          <>
            <GoogleSignInButton loading={busy === 'google'} disabled={busy !== null} onClick={google} />
            {tabs.length > 0 && (
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                or continue with
                <span className="h-px flex-1 bg-border" />
              </div>
            )}
          </>
        )}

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
              if (touchedId) setFieldError(validateIdentifierInput(v, method));
              else setFieldError(null);
            }}
            onBlur={() => {
              if (!identifier.trim()) return;
              setTouchedId(true);
              setFieldError(validateIdentifierInput(identifier, method));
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
                <Link href="/forgot-password" className="text-sm font-medium text-primary hover:underline">
                  Forgot password?
                </Link>
              }
            />
          )}
          <Checkbox checked={remember} onChange={setRemember}>
            Keep me signed in on this device
          </Checkbox>
          <Button
            type="submit"
            loading={busy === 'submit'}
            disabled={busy !== null}
            className="h-11 w-full rounded-xl text-sm"
          >
            {method === 'password' ? 'Sign in' : method === 'whatsapp' ? 'Send WhatsApp code' : 'Email me a code'}
          </Button>
        </form>

        {method === 'password' && (providers?.whatsappOtp || providers?.emailOtp) && (
          <div className="flex justify-center gap-4 text-xs text-muted-foreground">
            {providers?.whatsappOtp && (
              <button
                type="button"
                onClick={() => choose('whatsapp')}
                className="font-medium text-primary hover:underline"
              >
                Use WhatsApp OTP
              </button>
            )}
            {providers?.emailOtp && (
              <button
                type="button"
                onClick={() => choose('email')}
                className="font-medium text-primary hover:underline"
              >
                Use Email OTP
              </button>
            )}
          </div>
        )}
      </div>
    </AuthShell>
  );
}
