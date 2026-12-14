'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BrandMark, InlineNotice, Section, Toggle, errorText } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { fieldErrors, integrationsApi, type AssistantView } from '@/lib/api/integrations.api';
import { changesOf, problemsOf, statusReason, toForm, type AssistantForm } from '@/lib/integrations/assistant-settings';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const EXAMPLES: Array<[string, string]> = [
  ['task Call the client tomorrow at 4 pm', 'Drafts a task. Nothing is created yet.'],
  ['1', 'Creates it. Reply 2 to cancel.'],
  ['edit priority high', 'Changes the draft and shows it again.'],
  ['idea Weekly demo day', 'Drafts an idea, visible only to its author.'],
  ['my tasks', 'Lists open tasks. Also: today, overdue, completed tasks.'],
  ['complete 1', 'Asks, then completes the first task of the last list.'],
  ['menu', 'Shows everything they can do here.'],
  ['STOP', 'Ends WhatsApp messages for that person.'],
];

function FieldError({ children }: { children?: string }) {
  return children ? (
    <p role="alert" className="pb-2 text-xs text-destructive">
      {children}
    </p>
  ) : null;
}

/** A switch, plus the reason when the platform or plan keeps it from working. */
function Switch({ label, hint, checked, onChange, disabled, reason, error }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled: boolean; reason?: string | null; error?: string }) {
  return (
    <li className="px-4 py-1.5">
      <Toggle label={label} hint={hint} checked={checked} onChange={onChange} disabled={disabled} />
      {checked && reason && <p className="pb-2 text-xs text-foreground">{reason}</p>}
      <FieldError>{error}</FieldError>
    </li>
  );
}

function Figure({ name, value, note }: { name: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="mt-1 font-mono text-lg tabular-nums text-foreground">{value}</dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

export default function WhatsAppAssistantPage() {
  const { activeWorkspaceId: ws } = useWorkspace();
  const [view, setView] = useState<AssistantView | null>(null);
  const [form, setForm] = useState<AssistantForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!ws) return;
    try {
      const v = await integrationsApi.assistant(ws);
      setView(v);
      setForm(toForm(v.settings));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, [ws]);

  useEffect(() => {
    setView(null);
    setForm(null);
    setNotice(null);
    setProblems({});
    void load();
  }, [load]);

  // A saved message has done its job after a few seconds; an error stays until it is dealt with
  useEffect(() => {
    if (notice?.tone !== 'success') return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  if (loadError && !view) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
        <InlineNotice tone="error">
          {loadError}{' '}
          <button type="button" className="font-medium underline" onClick={() => void load()}>
            Try again
          </button>
        </InlineNotice>
      </div>
    );
  }
  if (!view || !form || !ws) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6 sm:px-6" aria-busy="true">
        <Skeleton className="h-12 w-72 rounded-lg" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
    );
  }

  const locked = !view.canManage || saving;
  const change = changesOf(form, view.settings);
  const set = <K extends keyof AssistantForm>(k: K, v: AssistantForm[K]) => {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    setProblems((p) => ({ ...p, [k]: '' }));
    setNotice(null);
  };

  const save = async () => {
    const found = problemsOf(form, view.ownNumberConnected);
    setProblems(found);
    if (Object.keys(found).length) {
      setNotice({ tone: 'error', text: 'Please correct the marked settings. Nothing was saved.' });
      return;
    }
    if (!change) return;
    setSaving(true);
    setNotice(null);
    try {
      const v = await integrationsApi.updateAssistant(ws, change);
      setView(v);
      setForm(toForm(v.settings));
      setNotice({
        tone: 'success',
        text: change.enabled === true ? 'Saved. The assistant is on for this workspace.' : change.enabled === false ? 'Saved. The assistant is off and open drafts can no longer be confirmed.' : 'Saved. It applies from the next message.',
      });
    } catch (e) {
      setProblems(fieldErrors(e));
      setNotice({ tone: 'error', text: errorText(e) });
    } finally {
      setSaving(false);
    }
  };

  const base = view.status.assistant;
  const blocked = base === 'ENABLED' || base === 'DISABLED' ? null : statusReason(base);
  const reason = (k: keyof AssistantView['status']) => (blocked ? null : statusReason(view.status[k]));
  const voiceReason = reason('platformVoice') || reason('workspaceVoice');
  const month = view.usage.thisMonth;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8 px-4 py-6 pb-28 sm:px-6">
      <header className="flex items-start gap-4">
        <BrandMark provider="WHATSAPP_CLOUD" size={40} />
        <div className="min-w-0">
          <h1 className="text-xl font-medium tracking-tight text-foreground">WhatsApp assistant</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">Members create tasks and ideas by WhatsApp message or voice note. They always see a draft first, and nothing is created until they confirm it.</p>
        </div>
      </header>

      {blocked && <InlineNotice tone="warning">{blocked}</InlineNotice>}
      {!view.canManage && <InlineNotice>Only people who manage integrations can change these settings.</InlineNotice>}

      <section className="rounded-xl border border-border bg-surface px-4 py-2">
        <Toggle
          label="Use the WhatsApp assistant in this workspace"
          hint={form.enabled !== view.settings.enabled ? `Will be switched ${form.enabled ? 'on' : 'off'} when you save.` : form.enabled ? 'On. Members with a verified phone number can use it.' : 'Off. Messages to the assistant are not handled for this workspace.'}
          checked={form.enabled}
          onChange={(v) => set('enabled', v)}
          disabled={locked || (base === 'NOT_IN_ROLLOUT' && !view.settings.enabled)}
        />
        <FieldError>{problems.enabled}</FieldError>
      </section>

      <Section title="Where members write to" hint="The assistant answers from the number the message was sent to">
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          <Switch label="Intellix.Bot number" hint="The official IntellixBot number on WhatsApp. Members of several workspaces are asked which one they mean" checked={form.platformNumber} onChange={(v) => set('platformNumber', v)} disabled={locked} reason={reason('platformNumber')} error={problems.platformNumber} />
          <Switch label={view.ownNumber ? `Your own number (${view.ownNumber})` : 'Your own WhatsApp Business number'} hint="Always creates items in this workspace. Messages from customers are ignored and their text is not kept" checked={form.workspaceNumber} onChange={(v) => set('workspaceNumber', v)} disabled={locked} reason={reason('workspaceNumber')} error={problems.workspaceNumber} />
        </ul>
        {!view.ownNumberConnected && (
          <p className="text-xs text-muted-foreground">
            To use your own number, <Link href="/integrations?open=WHATSAPP_CLOUD" className="underline">connect WhatsApp Business</Link>.
          </p>
        )}
      </Section>

      <Section title="What members can do" hint="Each person also needs the matching permission. Assignment rules and approvals apply as in the app">
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          <Switch label="Create tasks" hint="With assignee, due date, priority and project" checked={form.tasks} onChange={(v) => set('tasks', v)} disabled={locked} reason={reason('tasks')} error={problems.tasks} />
          <Switch label="Create ideas" hint="Saved privately for their author" checked={form.ideas} onChange={(v) => set('ideas', v)} disabled={locked} reason={reason('ideas')} error={problems.ideas} />
          <Switch label="Start and complete tasks" hint="For tasks they can already change in the app. They confirm each time, and approvals still apply" checked={form.manageTasks} onChange={(v) => set('manageTasks', v)} disabled={locked} reason={null} />
          <Switch label="Voice notes" hint="Turned into text by your AI provider. The recording is not stored" checked={form.voice} onChange={(v) => set('voice', v)} disabled={locked} reason={voiceReason} error={problems.voice} />
        </ul>
      </Section>

      <Section title="Language of the answers">
        <select
          aria-label="Language of the answers"
          value={form.language}
          onChange={(e) => set('language', e.target.value as AssistantForm['language'])}
          disabled={locked}
          className="h-10 w-full max-w-sm rounded-lg border border-border bg-surface px-3 text-sm"
        >
          <option value="auto">The language each person writes in</option>
          <option value="en">English</option>
          <option value="hi">Hindi (हिन्दी)</option>
          <option value="hinglish">Hindi in English letters</option>
        </select>
      </Section>

      <Section title="This month">
        <dl className="grid grid-cols-2 divide-x divide-border rounded-xl border border-border bg-surface">
          <Figure name="Tasks created" value={month.tasksCreated.toLocaleString()} />
          <Figure name="Ideas created" value={month.ideasCreated.toLocaleString()} />
        </dl>
      </Section>

      <Section title="How members use it" hint="They send one of these on WhatsApp, in English, Hindi or a mix">
        <dl className="divide-y divide-border rounded-xl border border-border bg-surface">
          {EXAMPLES.map(([say, does]) => (
            <div key={say} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
              <dt className="font-mono text-[13px] text-foreground">{say}</dt>
              <dd className="text-[13px] text-muted-foreground">{does}</dd>
            </div>
          ))}
        </dl>
      </Section>

      {view.canManage && (change || notice) && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated px-4 py-3 shadow-lg">
          <div className="min-w-0 flex-1 text-[13px]" role={notice?.tone === 'error' ? 'alert' : 'status'}>
            {notice ? <span className={notice.tone === 'error' ? 'text-destructive' : 'text-foreground'}>{notice.text}</span> : <span className="text-muted-foreground">You have unsaved changes.</span>}
          </div>
          {change && (
            <div className="flex gap-2">
              <Button
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setForm(toForm(view.settings));
                  setProblems({});
                  setNotice(null);
                }}
              >
                Discard
              </Button>
              <Button loading={saving} onClick={() => void save()}>
                Save changes
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
