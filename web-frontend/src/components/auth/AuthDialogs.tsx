'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { accountApi, PolicyRequirement, ReauthOption } from '@/lib/api/account.api';
import { Challenge, LoginMethodKey } from '@/lib/api/auth.api';
import { setReauthHandler } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Notice } from './AuthShell';
import { CodeStep } from './CodeStep';
import { PasswordField } from './fields';
import { MfaStep } from './MfaStep';

export const METHOD_LABELS: Record<LoginMethodKey, string> = {
  PASSWORD: 'Password',
  WHATSAPP_OTP: 'WhatsApp code',
  EMAIL_OTP: 'Email code',
  GOOGLE: 'Google',
};

/** Native modal dialog: focus trapping, Escape, and inert background come from the platform. */
export function Modal({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-0 m-auto h-fit max-h-[90vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-border bg-surface p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <div className="flex items-start justify-between gap-4 px-6 pt-6">
        <div>
          <h2 className="text-lg font-bold">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-1 rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="p-6 pt-5">{children}</div>
    </dialog>
  );
}

/** Proves identity with one of the offered options. */
function ReauthForm({ options, onDone }: { options: ReauthOption[]; onDone: () => void }) {
  const [choice, setChoice] = useState<ReauthOption | null>(options.length === 1 ? options[0] : null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (o: ReauthOption) => {
    setError(null);
    if (o.type !== 'OTP') return setChoice(o);
    setBusy(true);
    try {
      setChallenge(await accountApi.sendStepUpOtp(o.channel));
      setChoice(o);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send a code.');
    } finally {
      setBusy(false);
    }
  };

  if (options.length === 0) {
    return (
      <Notice>None of your sign-in methods can be used right now. Sign out, then sign in again.</Notice>
    );
  }
  if (choice?.type === 'TOTP') {
    return (
      <MfaStep
        submitLabel="Confirm"
        onSubmit={async (p) => {
          await accountApi.reauthenticate(p);
          onDone();
        }}
      />
    );
  }
  if (choice?.type === 'PASSWORD') {
    return (
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await accountApi.reauthenticate({ password });
            onDone();
          } catch (err) {
            setPassword('');
            setError(err instanceof Error ? err.message : 'That password is incorrect.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <PasswordField value={password} onChange={setPassword} error={error} autoFocus />
        <Button type="submit" loading={busy} disabled={!password} className="h-11 w-full rounded-xl text-sm">
          Confirm
        </Button>
        {options.length > 1 && (
          <button type="button" onClick={() => setChoice(null)} className="text-sm text-muted-foreground hover:text-foreground">
            Use another method
          </button>
        )}
      </form>
    );
  }
  if (choice && challenge) {
    return (
      <CodeStep
        challenge={challenge}
        submitLabel="Confirm"
        backLabel="Use another method"
        onBack={options.length > 1 ? () => setChoice(null) : undefined}
        onVerify={async (challengeId, otp) => {
          await accountApi.reauthenticate({ challengeId, otp });
          onDone();
        }}
      />
    );
  }
  return (
    <div className="space-y-2.5">
      {error && <Notice>{error}</Notice>}
      {options.map((o) => (
        <Button
          key={o.type === 'OTP' ? o.channel : o.type}
          variant="outline"
          disabled={busy}
          onClick={() => void pick(o)}
          className="h-11 w-full rounded-xl text-sm"
        >
          {o.type === 'PASSWORD'
            ? 'Use your password'
            : o.type === 'TOTP'
              ? 'Use your authenticator app'
              : `Send a code to ${o.masked}`}
        </Button>
      ))}
    </div>
  );
}

function PolicyDialog({
  workspaceId,
  requirements,
  onClose,
}: {
  workspaceId: string;
  requirements: PolicyRequirement[];
  onClose: () => void;
}) {
  const router = useRouter();
  const { workspaces, refreshContext, switchWorkspace } = useWorkspace();
  const { logout } = useAuth();
  const [options, setOptions] = useState<ReauthOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = workspaces.find((w) => w.id === workspaceId)?.name || 'This workspace';
  const has = (c: PolicyRequirement['code']) => requirements.some((r) => r.code === c);

  const startReauth = async () => {
    try {
      const s = await accountApi.security();
      const req = requirements.find((r) => r.code === 'LOGIN_METHOD_NOT_ALLOWED');
      if (has('MFA_REQUIRED') && !s.mfa.enabled) {
        onClose();
        router.push('/account?tab=mfa');
        return;
      }
      const all: ReauthOption[] = has('MFA_REQUIRED') || s.mfa.enabled ? [{ type: 'TOTP' }] : s.recentAuth.options;
      const allowed = req?.allowedMethods;
      const base: ReauthOption[] = req
        ? [
            ...(s.methods.some((m) => m.method === 'PASSWORD' && m.usable) ? [{ type: 'PASSWORD' } as const] : []),
            ...s.recentAuth.options.filter((o) => o.type === 'OTP'),
          ].filter((o) =>
            allowed?.includes(
              o.type === 'PASSWORD' ? 'PASSWORD' : o.type === 'OTP' && o.channel === 'EMAIL' ? 'EMAIL_OTP' : 'WHATSAPP_OTP',
            ),
          )
        : all;
      if (req && base.length === 0) {
        setError(
          `Sign out, then sign in with: ${(allowed || []).map((m) => METHOD_LABELS[m]).join(', ')}. Set that method up in Account Settings first if you have not used it.`,
        );
        return;
      }
      setOptions(base);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your options.');
    }
  };

  const needsContact = has('VERIFIED_EMAIL_REQUIRED') || has('VERIFIED_PHONE_REQUIRED');
  return (
    <Modal title="More verification needed" description={`${name} has sign-in requirements.`} onClose={onClose}>
      {options ? (
        <ReauthForm
          options={options}
          onDone={async () => {
            onClose();
            await refreshContext();
            await switchWorkspace(workspaceId, { force: true, redirectTo: '/dashboard' });
          }}
        />
      ) : (
        <div className="space-y-4">
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            {requirements.map((r) => (
              <li key={r.code}>{r.message}</li>
            ))}
          </ul>
          {error && <Notice tone="info">{error}</Notice>}
          <div className="flex flex-wrap justify-end gap-2">
            {error && (
              <Button variant="outline" onClick={() => void logout()}>
                Sign out
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              Not now
            </Button>
            {needsContact ? (
              <Button
                onClick={() => {
                  onClose();
                  router.push('/account?tab=methods');
                }}
              >
                Verify contact
              </Button>
            ) : (
              !error && <Button onClick={() => void startReauth()}>Continue</Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Your other workspaces are not affected.</p>
        </div>
      )}
    </Modal>
  );
}

/** Mounts the app-wide step-up and workspace-policy prompts. */
export function AuthDialogs() {
  const [reauth, setReauth] = useState<{ options: ReauthOption[]; resolve: (ok: boolean) => void } | null>(null);
  const [policy, setPolicy] = useState<{ workspaceId: string; requirements: PolicyRequirement[] } | null>(null);

  useEffect(() => {
    setReauthHandler(
      (options) =>
        new Promise<boolean>((resolve) => setReauth({ options: (options as ReauthOption[]) || [], resolve })),
    );
    const onPolicy = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.workspaceId && d.requirements?.length) setPolicy((p) => p || d);
    };
    window.addEventListener('atmp:workspace-policy', onPolicy);
    return () => {
      setReauthHandler(null);
      window.removeEventListener('atmp:workspace-policy', onPolicy);
    };
  }, []);

  const settle = useCallback(
    (ok: boolean) => {
      reauth?.resolve(ok);
      setReauth(null);
    },
    [reauth],
  );

  return (
    <>
      {reauth && (
        <Modal
          title="Confirm it is you"
          description="This is a sensitive change, so please verify first."
          onClose={() => settle(false)}
        >
          <ReauthForm options={reauth.options} onDone={() => settle(true)} />
        </Modal>
      )}
      {policy && <PolicyDialog {...policy} onClose={() => setPolicy(null)} />}
    </>
  );
}
