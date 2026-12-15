'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BrandMark, InlineNotice, Toggle, errorText } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { fieldErrors, integrationsApi, type AssistantView } from '@/lib/api/integrations.api';
import { changesOf, problemsOf, statusReason, toForm, type AssistantForm } from '@/lib/integrations/assistant-settings';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Languages, Lightbulb, ListChecks, MessageSquareText, Phone, Sparkles, Terminal } from 'lucide-react';
import { CardHeading, PageHero, PremiumPage, StatCard, StatusPill, gradientCta, premiumCard, premiumControl } from '@/components/premium/kit';
import { cn } from '@/lib/utils';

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
    <li className="px-5 py-2 transition-colors hover:bg-muted/30">
      <Toggle label={label} hint={hint} checked={checked} onChange={onChange} disabled={disabled} />
      {checked && reason && <p className="pb-2 text-xs text-foreground">{reason}</p>}
      <FieldError>{error}</FieldError>
    </li>
  );
}

/** A titled premium card holding a list of switches or rows. */
function Block({ icon, tone, title, hint, children, footer }: { icon: React.ComponentProps<typeof CardHeading>['icon']; tone?: React.ComponentProps<typeof CardHeading>['tone']; title: string; hint?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <section className={cn(premiumCard, 'overflow-hidden')}>
      <CardHeading icon={icon} tone={tone} title={title} hint={hint} className="border-b border-border/60 px-5 py-4" />
      {children}
      {footer && <div className="border-t border-border/60 bg-muted/20 px-5 py-3">{footer}</div>}
    </section>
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
      <PremiumPage width="max-w-4xl">
        <InlineNotice tone="error">
          {loadError}{' '}
          <button type="button" className="font-medium underline" onClick={() => void load()}>
            Try again
          </button>
        </InlineNotice>
      </PremiumPage>
    );
  }
  if (!view || !form || !ws) {
    return (
      <PremiumPage width="max-w-4xl">
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-12 w-72 rounded-xl" />
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-56 rounded-2xl" />
        </div>
      </PremiumPage>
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
    <PremiumPage width="max-w-4xl" className="pb-28">
      <PageHero
        crumbs={[{ label: 'Integrations', href: '/integrations' }, { label: 'WhatsApp assistant' }]}
        title={
          <span className="flex items-center gap-3.5">
            <BrandMark provider="WHATSAPP_CLOUD" size={44} className="rounded-2xl shadow-sm" />
            WhatsApp assistant
          </span>
        }
        description="Members create tasks and ideas by WhatsApp message or voice note. They always see a draft first, and nothing is created until they confirm it."
        meta={
          view.settings.enabled ? (
            <StatusPill tone="success" live>
              Live in this workspace
            </StatusPill>
          ) : (
            <StatusPill tone="neutral">Off</StatusPill>
          )
        }
      />

      {blocked && <InlineNotice tone="warning">{blocked}</InlineNotice>}
      {!view.canManage && <InlineNotice>Only people who manage integrations can change these settings.</InlineNotice>}

      <section className={cn('relative overflow-hidden rounded-2xl border px-5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]', form.enabled ? 'border-success/25 bg-success/[0.04]' : 'border-border/80 bg-surface')}>
        <span aria-hidden className={cn('pointer-events-none absolute -bottom-6 -right-4 select-none opacity-[0.08]', form.enabled ? 'text-success-ink' : 'text-muted-foreground')}>
          <MessageSquareText className="h-28 w-28" strokeWidth={1.25} />
        </span>
        <div className="relative">
          <Toggle
            label="Use the WhatsApp assistant in this workspace"
            hint={form.enabled !== view.settings.enabled ? `Will be switched ${form.enabled ? 'on' : 'off'} when you save.` : form.enabled ? 'On. Members with a verified phone number can use it.' : 'Off. Messages to the assistant are not handled for this workspace.'}
            checked={form.enabled}
            onChange={(v) => set('enabled', v)}
            disabled={locked || (base === 'NOT_IN_ROLLOUT' && !view.settings.enabled)}
          />
          <FieldError>{problems.enabled}</FieldError>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-4">
        <StatCard label="Tasks created this month" value={month.tasksCreated.toLocaleString()} icon={ListChecks} tone="primary" hint="From WhatsApp drafts" />
        <StatCard label="Ideas created this month" value={month.ideasCreated.toLocaleString()} icon={Lightbulb} tone="warning" hint="Private to their authors" />
      </div>

      <Block
        icon={Phone}
        tone="success"
        title="Where members write to"
        hint="The assistant answers from the number the message was sent to"
        footer={
          !view.ownNumberConnected ? (
            <p className="text-xs text-muted-foreground">
              To use your own number, <Link href="/integrations?open=WHATSAPP_CLOUD" className="font-medium text-primary-ink underline-offset-2 hover:underline">connect WhatsApp Business</Link>.
            </p>
          ) : undefined
        }
      >
        <ul className="divide-y divide-border/60">
          <Switch label="Intellix.Bot number" hint="The official IntellixBot number on WhatsApp. Members of several workspaces are asked which one they mean" checked={form.platformNumber} onChange={(v) => set('platformNumber', v)} disabled={locked} reason={reason('platformNumber')} error={problems.platformNumber} />
          <Switch label={view.ownNumber ? `Your own number (${view.ownNumber})` : 'Your own WhatsApp Business number'} hint="Always creates items in this workspace. Messages from customers are ignored and their text is not kept" checked={form.workspaceNumber} onChange={(v) => set('workspaceNumber', v)} disabled={locked} reason={reason('workspaceNumber')} error={problems.workspaceNumber} />
        </ul>
      </Block>

      <Block icon={Sparkles} title="What members can do" hint="Each person also needs the matching permission. Assignment rules and approvals apply as in the app">
        <ul className="divide-y divide-border/60">
          <Switch label="Create tasks" hint="With assignee, due date, priority and project" checked={form.tasks} onChange={(v) => set('tasks', v)} disabled={locked} reason={reason('tasks')} error={problems.tasks} />
          <Switch label="Create ideas" hint="Saved privately for their author" checked={form.ideas} onChange={(v) => set('ideas', v)} disabled={locked} reason={reason('ideas')} error={problems.ideas} />
          <Switch label="Start and complete tasks" hint="For tasks they can already change in the app. They confirm each time, and approvals still apply" checked={form.manageTasks} onChange={(v) => set('manageTasks', v)} disabled={locked} reason={null} />
          <Switch label="Voice notes" hint="Turned into text by your AI provider. The recording is not stored" checked={form.voice} onChange={(v) => set('voice', v)} disabled={locked} reason={voiceReason} error={problems.voice} />
        </ul>
      </Block>

      <Block icon={Languages} tone="info" title="Language of the answers">
        <div className="px-5 py-4">
          <select
            aria-label="Language of the answers"
            value={form.language}
            onChange={(e) => set('language', e.target.value as AssistantForm['language'])}
            disabled={locked}
            className={cn(premiumControl, 'h-10 max-w-sm')}
          >
            <option value="auto">The language each person writes in</option>
            <option value="en">English</option>
            <option value="hi">Hindi (हिन्दी)</option>
            <option value="hinglish">Hindi in English letters</option>
          </select>
        </div>
      </Block>

      <Block icon={Terminal} tone="neutral" title="How members use it" hint="They send one of these on WhatsApp, in English, Hindi or a mix">
        <dl className="divide-y divide-border/60">
          {EXAMPLES.map(([say, does]) => (
            <div key={say} className="grid gap-1 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-4">
              <dt>
                <code className="inline-block rounded-lg border border-success/20 bg-success/[0.06] px-2 py-0.5 font-mono text-[13px] text-foreground">{say}</code>
              </dt>
              <dd className="text-[13px] text-muted-foreground">{does}</dd>
            </div>
          ))}
        </dl>
      </Block>

      {view.canManage && (change || notice) && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-surface-elevated/90 px-4 py-3 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)] backdrop-blur-md">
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
              <Button loading={saving} onClick={() => void save()} className={gradientCta}>
                Save changes
              </Button>
            </div>
          )}
        </div>
      )}
    </PremiumPage>
  );
}
