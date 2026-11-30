'use client';

import React, { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { METHOD_LABELS, Modal } from '@/components/auth/AuthDialogs';
import { Notice } from '@/components/auth/AuthShell';
import { CodeStep } from '@/components/auth/CodeStep';
import { IdentifierField, useCountry } from '@/components/auth/fields';
import { MfaStep } from '@/components/auth/MfaStep';
import { accountApi } from '@/lib/api/account.api';
import { Challenge, LoginMethodKey } from '@/lib/api/auth.api';
import { ApiError } from '@/lib/api/errors';
import { detectIdentifier } from '@/lib/auth/auth-helpers';
import { useAuth } from '@/lib/auth/AuthContext';
import { errorText, isCancelled, Row, Section, TabProps, when } from './shared';

type Kind = 'EMAIL' | 'PHONE';
type Conflict = { message: string; token: string | null; requiresMfa: boolean; name: string | null };

function IdentifierDialog({ kind, changing, onClose, onDone }: { kind: Kind; changing: boolean; onClose: () => void; onDone: () => void }) {
  const { country, setIso, format } = useCountry();
  const [value, setValue] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noun = kind === 'EMAIL' ? 'email address' : 'mobile number';

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (detectIdentifier(value) !== kind) return setError(`Enter a valid ${noun}.`);
    setBusy(true);
    setError(null);
    try {
      setChallenge(await accountApi.startIdentifier(kind, kind === 'PHONE' ? format(value) : value.trim()));
    } catch (err) {
      setError(isCancelled(err) ? 'Confirm it is you to continue.' : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (proof: { code?: string; recoveryCode?: string } = {}) => {
    await accountApi.resolveIdentifier({
      resolutionToken: conflict?.token as string,
      mfaCode: proof.code,
      recoveryCode: proof.recoveryCode,
    });
    onDone();
  };

  return (
    <Modal title={`${changing ? 'Change' : 'Add'} ${noun}`} onClose={onClose}>
      {conflict ? (
        <div className="space-y-4">
          <Notice tone="info">{conflict.message}</Notice>
          {conflict.token && (
            <>
              <p className="text-sm text-muted-foreground">
                Moving it signs {conflict.name ? `“${conflict.name}”` : 'the other account'} out everywhere. Its workspaces
                and data stay with it and are not merged.
              </p>
              {error && <Notice>{error}</Notice>}
              {conflict.requiresMfa ? (
                <MfaStep submitLabel="Move to this account" onSubmit={resolve} />
              ) : (
                <Button
                  loading={busy}
                  className="w-full"
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await resolve();
                    } catch (err) {
                      setError(errorText(err));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Move to this account
                </Button>
              )}
            </>
          )}
        </div>
      ) : challenge ? (
        <CodeStep
          challenge={challenge}
          submitLabel="Verify"
          onBack={() => setChallenge(null)}
          backLabel="Back"
          onVerify={async (id, otp) => {
            try {
              await accountApi.verifyIdentifier(id, otp);
              onDone();
            } catch (err) {
              const e = err as ApiError;
              if (e.code !== 'IDENTIFIER_BELONGS_TO_ANOTHER_ACCOUNT') throw err;
              setConflict({
                message: e.message,
                token: e.errors?.resolutionToken || null,
                requiresMfa: Boolean(e.errors?.requiresMfa),
                name: e.errors?.otherAccount?.displayName || null,
              });
            }
          }}
        />
      ) : (
        <form onSubmit={start} className="space-y-4" noValidate>
          <IdentifierField
            mode={kind === 'EMAIL' ? 'email' : 'phone'}
            value={value}
            onChange={setValue}
            country={country.iso}
            onCountry={setIso}
            error={error}
            autoFocus
          />
          <Button type="submit" loading={busy} className="h-11 w-full rounded-xl text-sm">
            Send verification code
          </Button>
        </form>
      )}
    </Modal>
  );
}

export function LoginMethodsTab({ security, reload }: TabProps) {
  const { refreshProfile } = useAuth();
  const [editing, setEditing] = useState<Kind | null>(null);
  const [removing, setRemoving] = useState<Kind | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    setError(null);
    setDone(null);
    try {
      await fn();
      await Promise.all([reload(), refreshProfile()]);
      setDone(ok);
    } catch (err) {
      if (!isCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const identity = (kind: Kind) => {
    const id = kind === 'EMAIL' ? security.identities.email : security.identities.phone;
    const label = kind === 'EMAIL' ? 'Email address' : 'Mobile number (WhatsApp)';
    const available = kind === 'EMAIL' ? security.providers.emailOtp : security.providers.whatsappOtp;
    return (
      <Row
        title={label}
        detail={id.value || 'Not added'}
        badge={id.value && <Badge variant={id.verified ? 'success' : 'warning'}>{id.verified ? 'Verified' : 'Unverified'}</Badge>}
      >
        {available ? (
          <Button size="sm" variant="outline" onClick={() => setEditing(kind)}>
            {!id.value ? 'Add' : id.verified ? 'Change' : 'Verify'}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">
            {kind === 'EMAIL' ? 'Email delivery' : 'WhatsApp delivery'} is not configured on this server
          </span>
        )}
        {id.value && (
          <Button size="sm" variant="ghost" onClick={() => setRemoving(kind)}>
            Remove
          </Button>
        )}
      </Row>
    );
  };

  const setup: Record<LoginMethodKey, string> = {
    PASSWORD: 'Create a password and verify an email or mobile number.',
    WHATSAPP_OTP: 'Add and verify a mobile number.',
    EMAIL_OTP: 'Add and verify an email address.',
    GOOGLE: 'Connect a Google account.',
  };

  return (
    <div className="space-y-4">
      {error && <Notice>{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}
      <Section title="Verified contacts" description="Used to sign in, recover your account, and receive security alerts.">
        <div className="divide-y divide-border">
          {identity('EMAIL')}
          {identity('PHONE')}
        </div>
      </Section>
      <Section title="Login methods" description="Every method opens this same account. At least one must stay available.">
        <div className="divide-y divide-border">
          {security.methods
            .filter((m) => m.availableOnServer || m.configured)
            .map((m) => (
              <Row
                key={m.method}
                title={METHOD_LABELS[m.method]}
                badge={
                  <Badge variant={m.usable ? 'success' : 'secondary'}>
                    {m.usable ? 'On' : !m.configured ? 'Not set up' : !m.enabled ? 'Off' : 'Unavailable'}
                  </Badge>
                }
                detail={
                  !m.configured
                    ? setup[m.method]
                    : !m.availableOnServer
                      ? 'Not available on this server right now.'
                      : m.lastUsedAt
                        ? `Last used ${when(m.lastUsedAt)}`
                        : 'Not used yet'
                }
              >
                {m.configured && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busy === m.method}
                    onClick={() =>
                      act(
                        m.method,
                        () => accountApi.setMethod(m.method, !m.enabled),
                        `${METHOD_LABELS[m.method]} sign-in turned ${m.enabled ? 'off' : 'on'}.`,
                      )
                    }
                  >
                    {m.enabled ? 'Turn off' : 'Turn on'}
                  </Button>
                )}
              </Row>
            ))}
        </div>
      </Section>
      {editing && (
        <IdentifierDialog
          kind={editing}
          changing={Boolean((editing === 'EMAIL' ? security.identities.email : security.identities.phone).verified)}
          onClose={() => setEditing(null)}
          onDone={() => {
            const k = editing;
            setEditing(null);
            void act('identity', async () => undefined, `${k === 'EMAIL' ? 'Email address' : 'Mobile number'} verified.`);
          }}
        />
      )}
      {removing && (
        <Modal
          title={`Remove ${removing === 'EMAIL' ? 'email address' : 'mobile number'}?`}
          description="You will no longer be able to sign in or recover your account with it."
          onClose={() => setRemoving(null)}
        >
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const k = removing;
                setRemoving(null);
                void act('remove', () => accountApi.removeIdentifier(k), 'Contact removed.');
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
