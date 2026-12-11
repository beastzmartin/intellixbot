'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Mail, MessageSquare } from 'lucide-react';
import { AuthShell, Notice } from '@/components/auth/AuthShell';
import { CodeStep } from '@/components/auth/CodeStep';
import { Checkbox, PasswordField, TermsText, TextField } from '@/components/auth/fields';
import { MfaStep } from '@/components/auth/MfaStep';
import { PendingPhoneGate, PhoneGateStep, pendingPhoneGate } from '@/components/auth/PhoneGateStep';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { accountApi } from '@/lib/api/account.api';
import { authApi, Challenge, isMfa, isPhoneGate, isSuccess, LoginOutcome, LoginSuccess } from '@/lib/api/auth.api';
import { invitationsApi } from '@/lib/api/invitations.api';
import { ActivationPreview, peopleApi } from '@/lib/api/people.api';
import { useCompleteLogin } from '@/lib/auth/useCompleteLogin';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

type Step = 'intro' | 'code' | 'mfa' | 'phone' | 'password' | 'accept';

function Activate() {
  const params = useSearchParams();
  const [token] = useState(() => params.get('token') || '');
  const { switchWorkspace } = useWorkspace();
  const complete = useCompleteLogin();
  const [preview, setPreview] = useState<ActivationPreview | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('intro');
  const [name, setName] = useState('');
  const [terms, setTerms] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [mfaToken, setMfaToken] = useState('');
  const [phoneGate, setPhoneGate] = useState<PendingPhoneGate | null>(null);
  const [session, setSession] = useState<LoginSuccess | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return setFatal('This activation link is incomplete. Open it again from your message.');
    // The token is a secret: keep it out of history and referrers once read
    window.history.replaceState(null, '', '/activate');
    peopleApi
      .previewActivation(token)
      .then((p) => {
        setPreview(p);
        setName(p.fullName || '');
      })
      .catch((e) => setFatal(e instanceof Error ? e.message : 'This link is no longer valid.'));
  }, [token]);

  const start = async (channel: 'WHATSAPP' | 'EMAIL') => {
    setTermsError(terms ? null : 'Accept to continue.');
    if (!terms) return;
    setBusy(channel);
    setError(null);
    try {
      setChallenge(await authApi.startActivation({ token, channel }));
      setStep('code');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send a code.');
    } finally {
      setBusy(null);
    }
  };

  const accept = async (s: LoginSuccess) => {
    if (!preview) return;
    setStep('accept');
    setError(null);
    try {
      const res = await invitationsApi.acceptInvitation(preview.invitationId, token);
      if (res.workspaceId) await switchWorkspace(res.workspaceId).catch(() => undefined);
      await complete(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Your contact is verified, but joining the workspace failed.');
    }
    setSession(s);
  };

  // Activation follows the same security steps as any sign-in: MFA, then the platform's
  // mobile-verification gate, before the invitation is accepted (P0-1).
  const signedIn = async (r: LoginOutcome) => {
    if (isMfa(r)) {
      setMfaToken(r.mfaToken);
      return setStep('mfa');
    }
    if (isPhoneGate(r)) {
      setPhoneGate(pendingPhoneGate(r));
      return setStep('phone');
    }
    if (!isSuccess(r)) throw new Error('Could not complete the sign-in.');
    setSession(r);
    // An account that already has a password keeps it (the flag survives MFA and the phone gate)
    if (preview?.setupPassword && !r.accountAlreadyExisted) setStep('password');
    else await accept(r);
  };


  if (fatal)
    return (
      <AuthShell title="Activation link not valid" subtitle="It may have expired, been replaced by a newer one, or already been used.">
        <Notice>{fatal}</Notice>
        <p className="mt-5 text-sm text-muted-foreground">
          Ask your workspace administrator to resend it, or{' '}
          <Link href="/login" className="font-medium text-primary hover:underline">sign in</Link> if you already activated.
        </p>
      </AuthShell>
    );
  if (!preview)
    return (
      <AuthShell title="Activate your account">
        <div className="space-y-3" aria-busy="true"><Skeleton className="h-11 rounded-xl" /><Skeleton className="h-11 rounded-xl" /></div>
      </AuthShell>
    );

  const ws = preview.workspace?.name || 'the workspace';
  if (step === 'code' && challenge)
    return (
      <AuthShell title="Verify it’s you">
        <CodeStep
          challenge={challenge}
          onVerify={async (challengeId, otp) =>
            signedIn(await authApi.verifyActivation({ token, challengeId, otp, displayName: name.trim() || undefined, acceptTerms: terms, rememberMe: true }))
          }
          onBack={() => setStep('intro')}
          backLabel="Back"
        />
      </AuthShell>
    );
  if (step === 'mfa')
    return (
      <AuthShell title="Two-factor verification" subtitle="Your account is protected by an authenticator app.">
        <MfaStep onSubmit={async (p) => signedIn(await authApi.verifyMfa({ mfaToken, ...p }))} />
      </AuthShell>
    );
  if (step === 'phone' && phoneGate)
    return (
      <PhoneGateStep
        gate={phoneGate}
        rememberMe
        title={`One more step to join ${ws}`}
        submitLabel="Verify and continue"
        onOutcome={signedIn}
      />
    );
  if (step === 'password' && session)
    return (
      <AuthShell title="Choose a password" subtitle="Only you will know it. Nobody in your workspace can see it.">
        <form
          className="space-y-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (password !== confirm) return setError('The passwords do not match.');
            setBusy('password');
            setError(null);
            try {
              await accountApi.setPassword({ newPassword: password });
              await accept(session);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'That password was not accepted.');
            } finally {
              setBusy(null);
            }
          }}
        >
          <PasswordField label="New password" value={password} onChange={setPassword} autoComplete="new-password" showStrength autoFocus />
          <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} autoComplete="new-password" error={error} />
          <Button type="submit" loading={busy === 'password'} disabled={!password || !confirm} className="h-11 w-full rounded-xl text-sm">Save and continue</Button>
        </form>
      </AuthShell>
    );
  if (step === 'accept')
    return (
      <AuthShell title={error ? 'Almost there' : `Joining ${ws}`}>
        {error ? (
          <div className="space-y-4">
            <Notice>{error}</Notice>
            <Button className="h-11 w-full rounded-xl text-sm" onClick={() => session && accept(session)}>Try again</Button>
          </div>
        ) : (
          <Skeleton className="h-11 rounded-xl" />
        )}
      </AuthShell>
    );

  const usable = preview.channels.filter((c) => c.available);
  return (
    <AuthShell
      title={`Join ${ws}`}
      subtitle={
        <>
          {preview.inviter || 'An administrator'} prepared your access as {preview.designation || preview.role}. Verify your contact to activate it.
        </>
      }
      footer={
        <>
          Already have an account?{' '}
          <Link href={`/login?redirect=${encodeURIComponent(`/invitations/accept?token=${token}`)}`} className="font-medium text-primary hover:underline">
            Sign in to join
          </Link>
        </>
      }
    >
      <div className="space-y-5">
        {preview.personalMessage && (
          <blockquote className="rounded-xl bg-muted px-4 py-3 text-sm">{preview.personalMessage}</blockquote>
        )}
        {error && <Notice>{error}</Notice>}
        <TextField label="Your name" value={name} maxLength={50} autoComplete="name" onChange={(e) => setName(e.target.value)} />
        <Checkbox checked={terms} onChange={(v) => { setTerms(v); setTermsError(null); }} error={termsError}><TermsText /></Checkbox>
        {usable.length === 0 ? (
          <Notice>Verification codes cannot be sent right now. Contact your administrator.</Notice>
        ) : (
          usable.map((c) => (
            <Button key={c.channel} variant={c === usable[0] ? 'primary' : 'outline'} loading={busy === c.channel} disabled={Boolean(busy) || name.trim().length < 2} onClick={() => start(c.channel)} className="h-11 w-full rounded-xl text-sm">
              {c.channel === 'EMAIL' ? <Mail className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
              Send code to {c.masked}
            </Button>
          ))
        )}
        <p className="text-xs text-muted-foreground">Link valid until {new Date(preview.expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</p>
      </div>
    </AuthShell>
  );
}

export default function ActivatePage() {
  return (
    <Suspense fallback={null}>
      <Activate />
    </Suspense>
  );
}
