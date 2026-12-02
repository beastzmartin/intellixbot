'use client';

import React, { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/auth/AuthDialogs';
import { Notice } from '@/components/auth/AuthShell';
import { OtpInput, PasswordField } from '@/components/auth/fields';
import { MfaStep } from '@/components/auth/MfaStep';
import { accountApi } from '@/lib/api/account.api';
import { authApi } from '@/lib/api/auth.api';
import { qrSvgPath } from '@/lib/auth/qr';
import { errorText, isCancelled, Row, Section, TabProps, when } from './shared';

type Message = { tone: 'error' | 'success'; text: string } | null;

export function PasswordTab({ security, reload }: TabProps) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const has = security.password.set;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (next !== confirm) return setErrors({ confirm: 'The passwords do not match.' });
    setErrors({});
    setBusy(true);
    try {
      const r = await accountApi.setPassword({ currentPassword: has ? current : undefined, newPassword: next });
      setCurrent('');
      setNext('');
      setConfirm('');
      setMessage({ tone: 'success', text: r.message });
      await reload();
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'PASSWORD_NOT_ACCEPTABLE' || code === 'PASSWORD_UNCHANGED') setErrors({ next: errorText(err) });
      else if (code === 'INVALID_CREDENTIALS') setErrors({ current: errorText(err) });
      else if (!isCancelled(err)) setMessage({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const contact = security.identities.email.verified || security.identities.phone.verified;
  return (
    <div className="space-y-4">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Section
        title={has ? 'Change password' : 'Create a password'}
        description={
          has
            ? `Last changed ${when(security.password.changedAt)}. Changing it signs your other devices out.`
            : 'Adds password sign-in with your verified email or mobile number. Long phrases are welcome.'
        }
      >
        {!contact && <Notice tone="info" className="mb-4">Verify an email or mobile number first so the password can be used and recovered.</Notice>}
        <form onSubmit={submit} className="max-w-md space-y-4" noValidate>
          {has && <PasswordField label="Current password" value={current} onChange={setCurrent} error={errors.current} />}
          <PasswordField label="New password" autoComplete="new-password" value={next} onChange={setNext} error={errors.next} showStrength />
          <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={setConfirm} error={errors.confirm} />
          <Button type="submit" loading={busy} disabled={!next || (has && !current)}>
            {has ? 'Change password' : 'Create password'}
          </Button>
        </form>
      </Section>
      {has && (
        <Section title="Remove password" description="Sign in with one-time codes only. You can create a password again later.">
          <Button variant="outline" onClick={() => setRemoving(true)}>
            Remove password
          </Button>
        </Section>
      )}
      {removing && (
        <Modal title="Remove your password?" onClose={() => setRemoving(false)}>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRemoving(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                setRemoving(false);
                try {
                  const r = await accountApi.removePassword();
                  setMessage({ tone: 'success', text: r.message });
                  await reload();
                } catch (err) {
                  if (!isCancelled(err)) setMessage({ tone: 'error', text: errorText(err) });
                }
              }}
            >
              Remove
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RecoveryCodes({ codes, onClose }: { codes: string[]; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  return (
    <Modal title="Save your recovery codes" description="Each works once if you lose your phone. They are shown only now." onClose={onClose}>
      <ul className="grid grid-cols-1 gap-1.5 rounded-xl bg-muted p-4 font-mono text-sm sm:grid-cols-2">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'taskflow-recovery-codes.txt';
            a.click();
            URL.revokeObjectURL(url);
          }}
        >
          Download
        </Button>
        <Button onClick={onClose}>I saved them</Button>
      </div>
    </Modal>
  );
}

export function MfaTab({ security, reload }: TabProps) {
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      if (!isCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const confirm = (value: string) =>
    run(async () => {
      try {
        const r = await accountApi.confirmTotp(value);
        setSetup(null);
        setCodes(r.recoveryCodes);
        await reload();
      } finally {
        setCode('');
      }
    });

  const qr = setup ? qrSvgPath(setup.otpauthUrl) : null;
  return (
    <div className="space-y-4">
      {error && !setup && <Notice>{error}</Notice>}
      <Section
        title="Authenticator app"
        description="Adds a second factor that is independent of your phone number and inbox. Works with any authenticator app."
      >
        {security.mfa.enabled ? (
          <div className="divide-y divide-border">
            <Row title="Two-factor authentication" badge={<Badge variant="success">On</Badge>} detail={`Since ${when(security.mfa.enabledAt)}`}>
              <Button size="sm" variant="outline" onClick={() => setDisabling(true)}>
                Turn off
              </Button>
            </Row>
            <Row title="Recovery codes" detail={`${security.mfa.recoveryCodesRemaining} of 10 left`}>
              <Button
                size="sm"
                variant="outline"
                loading={busy}
                onClick={() =>
                  run(async () => {
                    setCodes((await accountApi.regenerateRecoveryCodes()).recoveryCodes);
                    await reload();
                  })
                }
              >
                Generate new codes
              </Button>
            </Row>
          </div>
        ) : setup && qr ? (
          <div className="grid gap-6 sm:grid-cols-[auto_1fr]">
            <svg
              viewBox={`0 0 ${qr.size} ${qr.size}`}
              role="img"
              aria-label="QR code for your authenticator app"
              className="h-44 w-44 rounded-xl bg-white"
              shapeRendering="crispEdges"
            >
              <path d={qr.path} fill="#000" />
            </svg>
            <div className="space-y-4">
              <p className="text-sm">Scan the code with your authenticator app, or enter this key:</p>
              <code className="block break-all rounded-lg bg-muted px-3 py-2 font-mono text-sm">
                {setup.secret.match(/.{1,4}/g)?.join(' ')}
              </code>
              <form
                className="max-w-xs space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void confirm(code);
                }}
              >
                <OtpInput label="Code from the app" value={code} onChange={setCode} onComplete={confirm} error={error} disabled={busy} />
                <div className="flex gap-2">
                  <Button type="submit" loading={busy} disabled={code.length !== 6}>
                    Turn on
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setSetup(null)}>
                    Cancel
                  </Button>
                </div>
              </form>
            </div>
          </div>
        ) : (
          <Button loading={busy} onClick={() => run(async () => setSetup(await accountApi.beginTotp()))}>
            Set up authenticator app
          </Button>
        )}
      </Section>
      {codes && <RecoveryCodes codes={codes} onClose={() => setCodes(null)} />}
      {disabling && (
        <Modal
          title="Turn off two-factor authentication"
          description="Workspaces that require it will ask you to turn it on again."
          onClose={() => setDisabling(false)}
        >
          <MfaStep
            submitLabel="Turn off"
            onSubmit={async (p) => {
              await accountApi.disableTotp(p);
              setDisabling(false);
              await reload();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

export function ConnectedTab({ security, reload }: TabProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const g = security.google;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      if (!isCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Connected accounts" description="Sign in with an external provider. Connections never merge accounts automatically.">
      {error && <Notice className="mb-4">{error}</Notice>}
      {g.configuredOnServer || g.connected ? (
        <Row
          title="Google"
          badge={g.connected && <Badge variant="success">Connected</Badge>}
          detail={
            g.connected ? (
              <span className="inline-flex items-center gap-2">
                {g.avatarUrl && (
                  <img src={g.avatarUrl} alt={g.displayName || g.email || 'Google profile'} className="h-5 w-5 rounded-full object-cover" />
                )}
                <span>
                  {[g.displayName, g.email].filter(Boolean).join(' · ') || 'Google account'} — linked {when(g.connectedAt)}
                </span>
              </span>
            ) : (
              'Not connected — link your Google identity for one-click sign-in'
            )
          }
        >
          {g.connected ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => run(async () => { await accountApi.disconnectGoogle(); await reload(); })}>
              Disconnect
            </Button>
          ) : (
            <Button size="sm" variant="outline" loading={busy} onClick={() => run(async () => window.location.assign((await authApi.linkGoogle()).authorizationUrl))}>
              Connect
            </Button>
          )}
        </Row>
      ) : (
        <p className="text-sm text-muted-foreground">No external sign-in providers are configured on this server.</p>
      )}
    </Section>
  );
}
