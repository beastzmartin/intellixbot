'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Plus, X } from 'lucide-react';
import { useCountry } from '@/components/auth/fields';
import { Notice } from '@/components/auth/AuthShell';
import { Button } from '@/components/ui/Button';
import { CreateWorkspaceInvitationPayload, invitationsApi, WorkspaceInvitation } from '@/lib/api/invitations.api';
import { onboardingApi } from '@/lib/api/onboarding.api';
import { apiClient } from '@/lib/api/client';
import { workspacesApi } from '@/lib/api/workspaces.api';
import {
  checkInvites,
  contactKind,
  deliveryNote,
  DEPARTMENT_SUGGESTIONS,
  friendlyError,
  InviteRole,
  inviteRoles,
  InviteRow,
  splitContacts,
} from '@/lib/onboarding/helpers';
import { cn } from '@/lib/utils';
import { BareSelect, FORM_ID, Heading, StepProps } from './parts';

interface Sent {
  key: string;
  contact: string;
  role: string;
  note: string;
  ok: boolean;
  link?: string;
}

const EMPTY: InviteRow = { contact: '', role: 'EMPLOYEE', department: '' };
const FIELD =
  'h-11 w-full min-w-0 rounded-xl border bg-input px-3.5 text-base transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 sm:text-sm';

export function TeamStep({ state, run, saveDraft, setError, setPrimary, setWorking: setFlowWorking }: StepProps) {
  const ws = state.workspace!;
  const draft = state.draft.TEAM || {};
  const { country, format } = useCountry();
  const [existing, setExisting] = useState<Array<{ id: string; name: string }>>([]);
  const [chosen, setChosen] = useState<string[]>(Array.isArray(draft.departments) ? draft.departments : []);
  const [custom, setCustom] = useState('');
  const [rows, setRows] = useState<InviteRow[]>(
    Array.isArray(draft.rows) && draft.rows.length ? draft.rows.map((r: InviteRow) => ({ ...EMPTY, ...r })) : [EMPTY],
  );
  const [sent, setSent] = useState<Sent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const submitting = useRef(false);
  const roles = inviteRoles(state.permissions.updateWorkspace);
  const roleLabel = (key: string) => roles.find((r) => r.value === key)?.label || 'Member';
  const { invite, createDepartment } = state.permissions;

  const load = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [departments, invitations] = await Promise.all([
        createDepartment ? workspacesApi.getDepartments(ws.id) : [],
        invite ? invitationsApi.listWorkspaceInvitations(ws.id) : [],
      ]);
      setExisting(departments.map((d: { id: string; name: string }) => ({ id: d.id, name: d.name })));
      setSent(
        (invitations as WorkspaceInvitation[])
          .filter((i) => ['PENDING', 'SENT', 'DELIVERED', 'ACCEPTED'].includes(i.status))
          .map((i) => ({
            key: i.id,
            contact: i.recipientEmail || i.recipientPhoneNumber || i.fullName || 'Invitation link',
            role: i.role?.name || 'Member',
            note: i.status === 'ACCEPTED' ? 'Joined' : 'Invited',
            ok: true,
          })),
      );
    } catch (err) {
      setLoadError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [ws.id, createDepartment, invite]);
  useEffect(() => void load(), [load]);

  const filled = rows.filter((r) => r.contact.trim()).length;
  useEffect(() => {
    setPrimary(filled ? `Send ${filled} invitation${filled === 1 ? '' : 's'}` : null);
    return () => setPrimary(null);
  }, [filled, setPrimary]);

  const remember = (nextRows: InviteRow[], nextChosen: string[]) =>
    saveDraft('TEAM', {
      departments: nextChosen,
      rows: nextRows.filter((r) => r.contact.trim()).map(({ contact, role, department }) => ({ contact, role, department })),
    });
  const changeRows = (next: InviteRow[]) => {
    setRows(next);
    remember(next, chosen);
  };
  const changeChosen = (next: string[]) => {
    setChosen(next);
    remember(rows, next);
  };
  const edit = (i: number, part: Partial<InviteRow>) =>
    changeRows(rows.map((r, j) => (j === i ? { ...r, ...part, error: null } : r)));

  const has = (list: string[], name: string) => list.some((n) => n.toLowerCase() === name.toLowerCase());
  const names = [...existing.map((d) => d.name), ...chosen.filter((c) => !has(existing.map((d) => d.name), c))];
  const suggestions = DEPARTMENT_SUGGESTIONS.filter((d) => !has(names, d));

  const addCustom = () => {
    const name = custom.trim().slice(0, 100);
    if (name && !has(names, name)) changeChosen([...chosen, name]);
    setCustom('');
  };

  const copy = async (item: Sent) => {
    try {
      await navigator.clipboard.writeText(item.link!);
      setCopied(item.key);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      window.prompt('Copy this invitation link', item.link);
    }
  };

  /** Creates what is still missing. Anything that fails stays on screen with its reason. */
  const submit = async () => {
    const checked = checkInvites(rows, format);
    setRows(checked.rows);
    if (!checked.valid) return;
    setError(null);

    const departments = [...existing];
    const failedDepartments: string[] = [];
    let problem: string | null = null;
    for (const name of chosen) {
      if (departments.some((d) => d.name.toLowerCase() === name.toLowerCase())) continue;
      try {
        const made = await apiClient<{ id: string; name: string }>(`/workspaces/${ws.id}/departments`, {
          method: 'POST',
          body: JSON.stringify({ name }),
        });
        departments.push({ id: made.id, name });
      } catch (err) {
        failedDepartments.push(name);
        problem = `${name}: ${friendlyError(err)}`;
      }
    }
    setExisting(departments);
    setChosen(failedDepartments);

    let remaining: InviteRow[] = [];
    let undelivered = false;
    if (checked.filled.length) {
      const payload: CreateWorkspaceInvitationPayload[] = checked.filled.map((i) => {
        const row = rows[i];
        const email = contactKind(row.contact) === 'EMAIL';
        const department = departments.find((d) => d.name === row.department);
        return {
          invitationType: row.role,
          ...(email
            ? { recipientEmail: row.contact.trim().toLowerCase(), sendViaEmail: true }
            : { recipientPhoneNumber: format(row.contact), sendViaWhatsapp: true }),
          ...(department ? { departmentIds: [department.id] } : {}),
        };
      });
      const res = await invitationsApi.bulkCreateInvitations(ws.id, payload);
      const fresh: Sent[] = [];
      for (const result of res.results as Array<{ index: number; success: boolean; data?: any; error?: string }>) {
        const row = rows[checked.filled[result.index]];
        if (!result.success) {
          remaining.push({ ...row, error: result.error || 'This invitation could not be created.' });
          continue;
        }
        const note = deliveryNote(result.data?.invitation || {});
        if (!note.sent) undelivered = true;
        fresh.push({
          key: result.data?.invitation?.id || row.contact,
          contact: row.contact.trim(),
          role: roleLabel(row.role),
          note: note.text,
          ok: note.sent,
          link: result.data?.inviteUrl,
        });
      }
      setSent((list) => [...fresh, ...list.filter((s) => !fresh.some((f) => f.contact === s.contact))]);
    }
    const next = remaining.length ? remaining : [EMPTY];
    setRows(next);
    remember(next, failedDepartments);
    if (problem) setError(problem);
    // Stay while something needs attention: a failed row, or a link only the person can pass on
    if (problem || remaining.length || undelivered) return;
    await run(() => onboardingApi.team());
  };

  if (loading) {
    return (
      <div aria-busy="true">
        <Heading title="Bring your team in" />
        <div className="space-y-3">
          <div className="h-11 animate-pulse rounded-xl bg-muted" />
          <div className="h-11 animate-pulse rounded-xl bg-muted" />
        </div>
      </div>
    );
  }

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (submitting.current) return;
        submitting.current = true;
        setWorking(true);
        setFlowWorking(true);
        try {
          await submit();
        } catch (err) {
          setError(friendlyError(err));
        } finally {
          submitting.current = false;
          setWorking(false);
          setFlowWorking(false);
        }
      }}
    >
      <fieldset disabled={working} className="min-w-0">
        <Heading title="Bring your team in">Everything here is optional. You can do it any time from your workspace.</Heading>
        {loadError && (
          <Notice className="mb-6">
            {loadError}{' '}
            <button type="button" onClick={() => void load()} className="font-medium underline">
              Try again
            </button>
          </Notice>
        )}
        <div className="space-y-8">
          {createDepartment && (
            <section aria-labelledby="onb-departments">
              <h2 id="onb-departments" className="text-sm font-medium">
                Departments
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">Group people by what they do.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {names.map((n) => {
                  const saved = has(existing.map((d) => d.name), n);
                  return (
                    <span
                      key={n}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-primary bg-primary/10 pl-3.5 pr-2 text-sm font-medium text-primary-ink"
                    >
                      {n}
                      {saved ? (
                        <Check className="mx-1 h-3.5 w-3.5" aria-label="Created" />
                      ) : (
                        <button
                          type="button"
                          aria-label={`Remove ${n}`}
                          onClick={() => changeChosen(chosen.filter((c) => c !== n))}
                          className="rounded p-1 hover:bg-primary/15"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  );
                })}
                {suggestions.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => changeChosen([...chosen, n])}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm text-muted-foreground transition-colors duration-150 hover:border-border-strong hover:text-foreground"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden /> {n}
                  </button>
                ))}
              </div>
              <div className="mt-2.5 flex gap-2">
                <input
                  aria-label="Add another department"
                  placeholder="Add another"
                  value={custom}
                  maxLength={100}
                  onChange={(e) => setCustom(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    addCustom();
                  }}
                  onBlur={addCustom}
                  className={cn(FIELD, 'border-border')}
                />
                <Button type="button" variant="outline" onClick={addCustom} disabled={!custom.trim()} className="h-11 rounded-xl">
                  Add
                </Button>
              </div>
            </section>
          )}

          {invite && (
            <section aria-labelledby="onb-people">
              <h2 id="onb-people" className="text-sm font-medium">
                People
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Emails are invited by email, mobile numbers by WhatsApp. Numbers without a code use {country.code}.
              </p>
              <ul className="mt-3 space-y-3">
                {rows.map((row, i) => (
                  <li key={i} className="rounded-xl border border-border bg-surface p-3 sm:border-0 sm:bg-transparent sm:p-0">
                    <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                      <input
                        aria-label={`Email or mobile number ${i + 1}`}
                        aria-invalid={Boolean(row.error)}
                        aria-describedby={row.error ? `onb-row-${i}` : undefined}
                        placeholder="Email or mobile number"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={row.contact}
                        onChange={(e) => edit(i, { contact: e.target.value })}
                        onBlur={() => {
                          if (row.contact.trim() && !contactKind(row.contact)) {
                            setRows((all) =>
                              all.map((r, j) => (j === i ? { ...r, error: 'Enter an email address or mobile number.' } : r)),
                            );
                          }
                        }}
                        onPaste={(e) => {
                          const parts = splitContacts(e.clipboardData.getData('text'));
                          if (parts.length < 2) return;
                          e.preventDefault();
                          const before = rows.slice(0, i);
                          const after = rows.slice(i + 1).filter((r) => r.contact.trim());
                          changeRows(
                            [...before, ...parts.map((contact) => ({ ...EMPTY, contact, role: row.role })), ...after].slice(0, 50),
                          );
                        }}
                        className={cn(FIELD, row.error ? 'border-destructive' : 'border-border')}
                      />
                      <div className="flex w-full gap-2 sm:w-auto">
                        <BareSelect
                          label={`Role ${i + 1}`}
                          value={row.role}
                          onChange={(e) => edit(i, { role: e.target.value as InviteRole })}
                          className="sm:w-32"
                        >
                          {roles.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </BareSelect>
                        {names.length > 0 && (
                          <BareSelect
                            label={`Department ${i + 1}`}
                            value={has(names, row.department) ? row.department : ''}
                            onChange={(e) => edit(i, { department: e.target.value })}
                            className="sm:w-36"
                          >
                            <option value="">No department</option>
                            {names.map((n) => (
                              <option key={n}>{n}</option>
                            ))}
                          </BareSelect>
                        )}
                        {rows.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Remove row ${i + 1}`}
                            onClick={() => changeRows(rows.filter((_, j) => j !== i))}
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                    {row.error && (
                      <p id={`onb-row-${i}`} role="alert" className="mt-1.5 text-xs text-destructive">
                        {row.error}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              {rows.length < 50 && (
                <button
                  type="button"
                  onClick={() => changeRows([...rows, EMPTY])}
                  className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary-ink hover:underline"
                >
                  <Plus className="h-4 w-4" aria-hidden /> Add another person
                </button>
              )}

              {sent.length > 0 && (
                <ul aria-label="Invited people" className="mt-5 divide-y divide-border rounded-xl border border-border bg-surface">
                  {sent.map((s) => (
                    <li key={s.key} className="flex items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">{s.contact}</p>
                        <p className={cn('text-xs', s.ok ? 'text-muted-foreground' : 'text-amber-700 dark:text-warning')}>
                          {s.role} · {s.note}
                        </p>
                      </div>
                      {s.link && (
                        <Button type="button" size="sm" variant="outline" onClick={() => void copy(s)}>
                          {copied === s.key ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copied === s.key ? 'Copied' : 'Copy link'}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
        <p className="sr-only" role="status">
          {working ? 'Saving' : ''}
        </p>
      </fieldset>
    </form>
  );
}
