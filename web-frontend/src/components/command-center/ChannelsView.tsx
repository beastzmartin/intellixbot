'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Circle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogFooter } from '@/components/ui/Dialog';
import { SmtpPanel, WhatsAppPanel } from '@/components/integrations/MessagingPanels';
import { integrationsApi, type Connection } from '@/lib/api/integrations.api';
import { commandCenterApi, money, SENDER_LABEL, type ChannelModes, type Overview, type SenderMode, type SenderModes } from '@/lib/api/command-center.api';
import { ErrorState, LoadingBlock, Panel, StatusDot, Toast, errorMessage } from './primitives';

const MODE_DETAIL: Record<'WHATSAPP' | 'EMAIL', Record<SenderMode, string>> = {
  WHATSAPP: {
    INTELLIX_OFFICIAL: "Sent from Intellix.Bot's verified number. Uses your plan allowance, then the wallet at the price shown.",
    WORKSPACE_OWN: 'Sent only from your WhatsApp Business number. No Intellix.Bot charge; Meta may bill you. If your number fails, the message fails and you are told.',
    WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK: 'Your number first. If it fails, the official number sends it, but only when the wallet authorizes the charge before sending.',
  },
  EMAIL: {
    INTELLIX_OFFICIAL: "Sent from Intellix.Bot's mail servers. Uses your plan allowance, then the wallet at the price shown.",
    WORKSPACE_OWN: 'Sent only through your SMTP server. No Intellix.Bot charge. If your server fails, the email fails and you are told.',
    WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK: 'Your SMTP server first. If it fails, Intellix.Bot sends it, but only when the wallet authorizes the charge before sending.',
  },
};

export function ChannelsView({ ws, overview, reload }: { ws: string; overview: Overview; reload: () => Promise<void> }) {
  const [modes, setModes] = useState<SenderModes | null>(null);
  const [conns, setConns] = useState<Connection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [m, c] = await Promise.all([
        commandCenterApi.senderModes(ws),
        overview.access.integrations ? integrationsApi.connections(ws) : Promise.resolve([] as Connection[]),
      ]);
      setModes(m);
      setConns(c);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [ws, overview.access.integrations]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    await Promise.all([load(), reload()]);
  };

  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!modes || !conns) return <LoadingBlock rows={4} />;

  const wa = conns.find((c) => c.providerKey === 'WHATSAPP_CLOUD' && c.status !== 'DISCONNECTED') || null;
  const smtp = conns.find((c) => c.providerKey === 'SMTP' && c.status !== 'DISCONNECTED') || null;
  const ch = overview.channels;

  return (
    <div className="space-y-4">
      <Toast notice={notice} onClose={() => setNotice(null)} />
      <div className="grid gap-4 lg:grid-cols-2">
        <SenderModePanel ws={ws} channel="WHATSAPP" data={modes.whatsapp} canManage={modes.canManage} canAuthorizeCharges={modes.canAuthorizeCharges} onSaved={async (t) => { setNotice({ tone: 'success', text: t }); await refresh(); }} onError={(t) => setNotice({ tone: 'error', text: t })} />
        <SenderModePanel ws={ws} channel="EMAIL" data={modes.email} canManage={modes.canManage} canAuthorizeCharges={modes.canAuthorizeCharges} onSaved={async (t) => { setNotice({ tone: 'success', text: t }); await refresh(); }} onError={(t) => setNotice({ tone: 'error', text: t })} />
      </div>

      {overview.access.integrations && (
        <>
          <Panel title="Your WhatsApp Business number" hint="Meta WhatsApp Cloud API. Credentials are encrypted and never shown again after saving.">
            <WhatsAppSteps ch={ch} conn={wa} />
            {ch?.whatsapp.workspace && (
              <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs">
                <span className="text-muted-foreground">Webhook</span>
                <StatusDot
                  tone={{ ERROR: 'bad', VERIFICATION_PENDING: 'warn', VERIFIED: 'info', RECENT_ACTIVITY: 'ok', NO_RECENT_ACTIVITY: 'off' }[ch.whatsapp.workspace.webhook.state] as 'bad'}
                  label={{ ERROR: 'Calls are failing', VERIFICATION_PENDING: 'Not verified yet', VERIFIED: 'Verified by Meta', RECENT_ACTIVITY: 'Receiving callbacks', NO_RECENT_ACTIVITY: 'Verified, quiet for 7 days' }[ch.whatsapp.workspace.webhook.state]}
                />
                {ch.whatsapp.workspace.webhook.lastEventAt && <span className="text-muted-foreground">Last callback {new Date(ch.whatsapp.workspace.webhook.lastEventAt).toLocaleString()}</span>}
                {ch.whatsapp.workspace.webhook.note && <span className="text-muted-foreground">{ch.whatsapp.workspace.webhook.note}</span>}
              </div>
            )}
            {overview.access.integrationsManage ? (
              <WhatsAppPanel ws={ws} conn={wa} onChanged={() => void refresh()} onRemoved={() => void refresh()} />
            ) : (
              <p className="text-xs text-muted-foreground">You can see the connection status. Changing it needs integration management rights.</p>
            )}
          </Panel>
          <Panel title="Your SMTP server" hint="Send workspace email from your own domain.">
            {overview.access.integrationsManage ? (
              <SmtpPanel ws={ws} conn={smtp} onChanged={() => void refresh()} onRemoved={() => void refresh()} />
            ) : (
              <p className="text-xs text-muted-foreground">{smtp ? `Connected: ${smtp.name} (${smtp.status.toLowerCase()})` : 'No SMTP server connected.'}</p>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

function SenderModePanel({
  ws,
  channel,
  data,
  canManage,
  canAuthorizeCharges,
  onSaved,
  onError,
}: {
  ws: string;
  channel: 'WHATSAPP' | 'EMAIL';
  data: ChannelModes;
  canManage: boolean;
  canAuthorizeCharges: boolean;
  onSaved: (t: string) => Promise<void>;
  onError: (t: string) => void;
}) {
  const current = data.route?.mode ?? null;
  const [pick, setPick] = useState<SenderMode | null>(current);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setPick(current), [current]);

  const paid = (m: SenderMode) => m !== 'WORKSPACE_OWN' && Boolean(data.officialRate);
  const submit = async (acknowledgeCharges: boolean) => {
    if (!pick || busy) return;
    setBusy(true);
    try {
      await commandCenterApi.setSenderMode(ws, { channel, mode: pick, acknowledgeCharges });
      setConfirm(false);
      await onSaved(`${channel === 'EMAIL' ? 'Email' : 'WhatsApp'} sender set to ${SENDER_LABEL[pick].toLowerCase()}.`);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const r = data.route;
  return (
    <Panel
      title={channel === 'EMAIL' ? 'Email sender' : 'WhatsApp sender'}
      hint={
        r
          ? r.primary === 'NONE'
            ? r.blockedReason
            : r.modeSource === 'DERIVED'
            ? 'No sender chosen yet: following your connection settings as before. Choose one to make it explicit.'
            : undefined
          : 'Routing status is unavailable right now.'
      }
    >
      <div className="space-y-2" role="radiogroup" aria-label={`${channel === 'EMAIL' ? 'Email' : 'WhatsApp'} sender`}>
        {data.options.map((o) => (
          <label
            key={o.mode}
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 transition-colors',
              pick === o.mode ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50',
              (!o.available || !canManage) && 'cursor-not-allowed opacity-60',
            )}
          >
            <input type="radio" className="mt-0.5" name={`mode-${channel}`} checked={pick === o.mode} disabled={!o.available || !canManage} onChange={() => setPick(o.mode)} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-foreground">
                {SENDER_LABEL[o.mode]}
                {current === o.mode && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">In use</span>}
              </span>
              <span className="block text-xs text-muted-foreground">{MODE_DETAIL[channel][o.mode]}</span>
              {paid(o.mode) && data.officialRate && (
                <span className="mt-0.5 block text-[11px] text-foreground">
                  Official price: {money(data.officialRate.amountMinor, data.officialRate.currency)} per {data.officialRate.unitSize > 1 ? `${data.officialRate.unitSize} messages` : 'message'} after included allowance
                </span>
              )}
              {!o.available && o.reason && <span className="mt-0.5 block text-[11px] text-warning">{o.reason}</span>}
            </span>
          </label>
        ))}
      </div>
      {canManage ? (
        <div className="mt-3 flex justify-end">
          <Button
            size="sm"
            disabled={!pick || pick === current || (r?.modeSource === 'EXPLICIT' && pick === current)}
            loading={busy && !confirm}
            onClick={() => (pick && paid(pick) ? setConfirm(true) : void submit(false))}
          >
            Use this sender
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">Changing the sender needs notification management rights.</p>
      )}

      <Dialog
        isOpen={confirm}
        onClose={() => setConfirm(false)}
        title="This sender can charge the wallet"
        description={
          data.officialRate
            ? `Messages carried by the Intellix.Bot official sender cost ${money(data.officialRate.amountMinor, data.officialRate.currency)} per ${data.officialRate.unitSize > 1 ? `${data.officialRate.unitSize} messages` : 'message'} once the plan allowance is used. Each one is authorized against the wallet before it is sent; nothing is sent when the wallet, budget or a pause does not allow it.`
            : undefined
        }
      >
        {!canAuthorizeCharges && <p className="text-xs text-warning">You need billing management rights to turn on a paid sender. Ask a billing administrator.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
          <Button disabled={!canAuthorizeCharges} loading={busy} onClick={() => void submit(true)}>
            I understand, use it
          </Button>
        </DialogFooter>
      </Dialog>
    </Panel>
  );
}

/** Setup progress from what the server observed, in the order Meta needs it. */
function WhatsAppSteps({ ch, conn }: { ch: Overview['channels']; conn: Connection | null }) {
  const w = ch?.whatsapp.workspace;
  const steps: Array<{ label: string; done: boolean }> = [
    { label: 'Business account and phone number', done: Boolean(conn?.config?.wabaId && conn?.config?.phoneNumberId) },
    { label: 'Access token and app secret', done: Boolean(conn?.hasCredentials) },
    { label: 'Credentials accepted by Meta', done: w?.status === 'CONNECTED' },
    { label: 'Webhook verified', done: Boolean(w && ['VERIFIED', 'RECENT_ACTIVITY', 'NO_RECENT_ACTIVITY'].includes(w.webhook.state)) },
    { label: 'Templates synced', done: Boolean(w && w.templates.total > 0) },
    { label: 'Notifications mapped', done: Boolean(w && w.mappedEvents > 0) },
    { label: 'Sender chosen', done: ch?.whatsapp.route?.modeSource === 'EXPLICIT' },
  ];
  return (
    <ol className="mb-4 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4" aria-label="WhatsApp setup progress">
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center gap-2 text-xs">
          {s.done ? <Check className="h-3.5 w-3.5 text-success" aria-label="Done" /> : <Circle className="h-3.5 w-3.5 text-muted-foreground" aria-label="Not done" />}
          <span className={s.done ? 'text-foreground' : 'text-muted-foreground'}>
            {i + 1}. {s.label}
          </span>
        </li>
      ))}
    </ol>
  );
}
