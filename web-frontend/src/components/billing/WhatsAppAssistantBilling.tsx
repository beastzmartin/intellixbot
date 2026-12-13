'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { LoadState } from '@/components/admin/kit';
import { errorText } from '@/components/integrations/kit';
import { integrationsApi, type AssistantView } from '@/lib/api/integrations.api';
import { costText, paymentText, priceText, statusReason, switchOnChange } from '@/lib/integrations/assistant-settings';

/** What the WhatsApp assistant costs this workspace, and the switch for it. Everything else is on its settings page. */
export function WhatsAppAssistantBilling({ workspaceId, onWallet }: { workspaceId: string; onWallet: () => void }) {
  const [view, setView] = useState<AssistantView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await integrationsApi.assistant(workspaceId));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [workspaceId]);
  useEffect(() => {
    void load();
  }, [load]);

  const change = async (on: boolean) => {
    if (!view) return;
    setBusy(true);
    setNote(null);
    try {
      setView(await integrationsApi.updateAssistant(workspaceId, on ? switchOnChange(view.settings) : { enabled: false }));
      setNote({ tone: 'success', text: on ? 'The WhatsApp assistant is on for this workspace.' : 'The WhatsApp assistant is off. Open drafts can no longer be confirmed.' });
    } catch (e) {
      setNote({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <LoadState error={error} loading={!view} has={Boolean(view)} onRetry={load}>
      {view && <Body view={view} note={note} accepted={accepted} onAccept={setAccepted} busy={busy} onChange={change} onWallet={onWallet} />}
    </LoadState>
  );
}

function Body({ view, note, accepted, onAccept, busy, onChange, onWallet }: { view: AssistantView; note: { tone: 'success' | 'error'; text: string } | null; accepted: boolean; onAccept: (v: boolean) => void; busy: boolean; onChange: (on: boolean) => Promise<void>; onWallet: () => void }) {
  const { settings: s, billing, usage } = view;
  const base = view.status.assistant;
  const blocked = base === 'ENABLED' || base === 'DISABLED' ? null : statusReason(base);
  const unavailable = base === 'PLATFORM_DISABLED' || base === 'NOT_IN_ROLLOUT';
  const mustAccept = !s.enabled && !s.messageCostsAccepted;
  const figures: Array<[string, string, string?]> = [
    ['Price', priceText(billing), 'Replies from the Intellix.Bot number'],
    ['Next reply', paymentText(billing)],
    ['Replies this month', usage.thisMonth.replies.toLocaleString(), `of ${s.repliesPerMonth.toLocaleString()} allowed`],
    ['Cost this month', costText(usage.thisMonth.cost)],
  ];
  return (
    <div className="space-y-4">
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {blocked && <Notice tone="info">{blocked}</Notice>}
      {billing?.nextReply === 'WALLET' && !billing.walletCovers && (
        <Notice>
          The assistant cannot answer until the wallet has enough balance.{' '}
          <button type="button" className="font-medium underline" onClick={onWallet}>
            Open wallet
          </button>
        </Notice>
      )}
      <section className="rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-start justify-between gap-4 p-5">
          <div className="min-w-0 max-w-xl">
            <h2 className="text-sm font-semibold">WhatsApp assistant is {s.enabled ? 'on' : 'off'}</h2>
            <p className="mt-1 text-sm text-muted-foreground">Members create tasks and ideas by WhatsApp message. They see a draft first, and nothing is created until they confirm it.</p>
            {view.canManage && mustAccept && !unavailable && (
              <label className="mt-3 flex items-start gap-2.5 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--primary)]" checked={accepted} disabled={busy} onChange={(e) => onAccept(e.target.checked)} />
                <span>I understand that WhatsApp replies and AI use can cost this workspace money</span>
              </label>
            )}
            {!view.canManage && <p className="mt-2 text-xs text-muted-foreground">Only people who manage integrations can switch it on or off.</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/integrations/whatsapp-assistant" className="px-2 text-sm font-medium text-primary hover:underline">
              Settings and limits
            </Link>
            {view.canManage &&
              (s.enabled ? (
                <Button variant="secondary" loading={busy} onClick={() => void onChange(false)}>Switch off</Button>
              ) : (
                <Button loading={busy} disabled={unavailable || (mustAccept && !accepted)} onClick={() => void onChange(true)}>Switch on</Button>
              ))}
          </div>
        </div>
        <dl className="grid border-t border-border sm:grid-cols-2 lg:grid-cols-4">
          {figures.map(([name, value, hint]) => (
            <div key={name} className="min-w-0 px-5 py-4">
              <dt className="text-xs text-muted-foreground">{name}</dt>
              <dd className="mt-1 text-sm font-medium tabular-nums text-foreground">{value}</dd>
              {hint && <dd className="mt-0.5 text-xs text-muted-foreground">{hint}</dd>}
            </div>
          ))}
        </dl>
      </section>
      <p className="text-xs text-muted-foreground">Replies use your plan allowance first, then the wallet. AI use is billed separately under AI credits. Replies from your own WhatsApp Business number are billed to you by Meta.</p>
    </div>
  );
}
