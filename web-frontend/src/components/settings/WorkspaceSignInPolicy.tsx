'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Notice } from '@/components/auth/AuthShell';
import { METHOD_LABELS } from '@/components/auth/AuthDialogs';
import { accountApi, WorkspaceAuthPolicy } from '@/lib/api/account.api';
import { LoginMethodKey } from '@/lib/api/auth.api';

const METHODS = Object.keys(METHOD_LABELS) as LoginMethodKey[];

export function AccountSettingsLink() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your account</CardTitle>
        <CardDescription>
          Profile, login methods, password, two-factor authentication, and devices belong to you across every workspace.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Link href="/account">
          <Button size="sm">Open Account Settings</Button>
        </Link>
      </CardContent>
    </Card>
  );
}

function MethodList({
  label,
  value,
  onChange,
}: {
  label: string;
  value: LoginMethodKey[] | null;
  onChange: (v: LoginMethodKey[] | null) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value === null} onChange={(e) => onChange(e.target.checked ? null : [...METHODS])} />
          Any method
        </label>
        {value !== null &&
          METHODS.map((m) => (
            <label key={m} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={value.includes(m)}
                onChange={(e) => onChange(e.target.checked ? [...value, m] : value.filter((x) => x !== m))}
              />
              {METHOD_LABELS[m]}
            </label>
          ))}
      </div>
    </fieldset>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-3">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 accent-[var(--primary)]" />
    </label>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: number | null;
  options: Array<[number | null, string]>;
  onChange: (v: number | null) => void;
}) {
  const list = options.some(([v]) => v === value) ? options : [...options, [value, String(value)] as [number, string]];
  return (
    <label className="block text-sm font-medium">
      {label}
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
        className="mt-1.5 h-10 w-full rounded-xl border border-border bg-input px-3 text-sm font-normal"
      >
        {list.map(([v, text]) => (
          <option key={String(v)} value={v ?? ''}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Owner-controlled requirements for entering this workspace. Other workspaces are never affected. */
export function WorkspaceSignInPolicy({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const [policy, setPolicy] = useState<WorkspaceAuthPolicy | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    setPolicy(null);
    setMessage(null);
    accountApi
      .getWorkspacePolicy(workspaceId)
      .then(setPolicy)
      .catch((e) => setMessage({ tone: 'error', text: e.message }));
  }, [workspaceId]);

  const patch = (p: Partial<WorkspaceAuthPolicy>) => setPolicy((cur) => (cur ? { ...cur, ...p } : cur));
  const invalid = policy && [policy.allowedMethods, policy.privilegedAllowedMethods].some((l) => l && l.length === 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Workspace sign-in policy</CardTitle>
        <CardDescription>
          Requirements for entering {workspaceName || 'this workspace'}. Members keep access to their other workspaces.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        {policy && (
          <>
            <div className="divide-y divide-border border-y border-border">
              <Toggle
                label="Require two-factor authentication"
                hint="Every member must use an authenticator app."
                checked={policy.requireMfa}
                onChange={(v) => patch({ requireMfa: v })}
              />
              <Toggle
                label="Require two-factor for privileged roles"
                hint="Owners, administrators, managers, HR & payroll roles, and sensitive custom/org roles."
                checked={policy.requireMfaForPrivileged}
                onChange={(v) => patch({ requireMfaForPrivileged: v })}
              />
              <Toggle
                label="Require a verified email"
                hint="Members without one are asked to add it first."
                checked={policy.requireVerifiedEmail}
                onChange={(v) => patch({ requireVerifiedEmail: v })}
              />
              <Toggle
                label="Require a verified mobile number"
                hint="Members without one are asked to add it first."
                checked={policy.requireVerifiedPhone}
                onChange={(v) => patch({ requireVerifiedPhone: v })}
              />
            </div>
            <MethodList label="Allowed login methods" value={policy.allowedMethods} onChange={(v) => patch({ allowedMethods: v })} />
            <MethodList
              label="Allowed for privileged roles"
              value={policy.privilegedAllowedMethods}
              onChange={(v) => patch({ privilegedAllowedMethods: v })}
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <Choice
                label="Confirm identity every"
                value={policy.sessionMaxAgeMinutes}
                onChange={(v) => patch({ sessionMaxAgeMinutes: v })}
                options={[[null, 'Never'], [60, '1 hour'], [480, '8 hours'], [1440, '1 day'], [10080, '7 days']]}
              />
              <Choice
                label="Invitations expire after"
                value={policy.invitationExpiryDays}
                onChange={(v) => patch({ invitationExpiryDays: v })}
                options={[[null, 'Default (7 days)'], [1, '1 day'], [3, '3 days'], [7, '7 days'], [30, '30 days']]}
              />
              <Choice
                label="Guest access lasts"
                value={policy.guestAccessDays}
                onChange={(v) => patch({ guestAccessDays: v })}
                options={[[null, 'Until the invitation date'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year']]}
              />
            </div>
            {invalid && <p className="text-xs text-destructive">Choose at least one method, or allow any.</p>}
            <Button
              loading={busy}
              disabled={Boolean(invalid)}
              onClick={async () => {
                setBusy(true);
                setMessage(null);
                try {
                  setPolicy(await accountApi.updateWorkspacePolicy(workspaceId, policy));
                  setMessage({ tone: 'success', text: 'Sign-in policy saved.' });
                } catch (e) {
                  setMessage({ tone: 'error', text: e instanceof Error ? e.message : 'Could not save the policy.' });
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save policy
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
