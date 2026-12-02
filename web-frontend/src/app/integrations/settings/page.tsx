'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { IntegrationDrawer, useHub, type DrawerTarget } from '@/components/integrations/IntegrationDrawer';
import { ExecutionList } from '@/components/integrations/McpPanels';
import { BrandMark, InlineNotice, Section, StatusLamp } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { integrationsApi, type CatalogItem, type Connection } from '@/lib/api/integrations.api';

const FALLBACK_TEXT: Record<string, string> = {
  ALWAYS_FALLBACK: 'If your sender fails, the platform sender always takes over',
  WORKSPACE_CHOICE: 'You choose whether the platform sender takes over when yours fails',
  NEVER_FALLBACK: 'The platform sender never takes over; failed messages stay failed',
};

function Routing({ item, conn, onOpen }: { item: CatalogItem; conn: Connection | undefined; onOpen: () => void }) {
  const own = conn && conn.status === 'CONNECTED' && conn.isEnabled;
  const channel = item.key === 'SMTP' ? 'Email' : 'WhatsApp';
  let route: string;
  if (!item.availability.available) route = `Platform sender. ${item.availability.reason}`;
  else if (own) route = `Your ${item.key === 'SMTP' ? 'mail server' : 'number'}${conn?.externalAccount ? ` (${conn.externalAccount})` : ''}`;
  else if (item.requireOwnCredentials) route = 'Not sent. The platform requires your own sender for this channel';
  else route = 'Platform sender';
  const fallback = item.fallbackPolicy === 'WORKSPACE_CHOICE' && conn ? (conn.config.fallbackToPlatform !== false ? 'Platform takes over if yours fails' : 'No takeover; failures stay failed') : FALLBACK_TEXT[item.fallbackPolicy];
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <BrandMark provider={item.key} size={32} />
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-foreground">{channel}</div>
          <div className="text-xs text-muted-foreground">{route}</div>
          {own && <div className="text-xs text-muted-foreground">{fallback}</div>}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {conn && <StatusLamp health={conn.health} />}
        <Button size="sm" variant="outline" onClick={onOpen} disabled={!item.availability.available}>
          {conn ? 'Configure' : 'Set up'}
        </Button>
      </div>
    </li>
  );
}

export default function IntegrationSettingsPage() {
  const { ws, catalog, connections, error, reload } = useHub();
  const [usage, setUsage] = useState<Array<{ providerKey: string; metric: string; count: number; errorCount: number }> | null>(null);
  const [open, setOpen] = useState<DrawerTarget | null>(null);

  useEffect(() => {
    if (!ws) return;
    integrationsApi.usage(ws).then(setUsage).catch(() => setUsage([]));
  }, [ws]);

  const totals = useMemo(() => {
    const m = new Map<string, { calls: number; errors: number }>();
    for (const u of usage || []) {
      const t = m.get(u.providerKey) || { calls: 0, errors: 0 };
      t.calls += u.count;
      t.errors += u.errorCount;
      m.set(u.providerKey, t);
    }
    return m;
  }, [usage]);

  const canManage = Boolean(catalog?.find((c) => c.key === 'SMTP')?.canConfigure);

  if (catalog && !canManage) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
        <InlineNotice>Only people who manage integrations can see these settings.</InlineNotice>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8 px-4 py-6 sm:px-6">
      <header>
        <h1 className="text-xl font-medium tracking-tight text-foreground">Integration settings</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">How this workspace sends messages, what it used in the last 30 days, and tool calls waiting for you.</p>
      </header>

      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {!catalog || !connections ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <>
          <Section title="Message routing" hint="Notifications, invitations, reminders, approvals and reports use these senders">
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
              {(['SMTP', 'WHATSAPP_CLOUD'] as const).map((k) => {
                const item = catalog.find((c) => c.key === k)!;
                return <Routing key={k} item={item} conn={connections.find((c) => c.providerKey === k)} onOpen={() => setOpen({ provider: k })} />;
              })}
            </ul>
          </Section>

          <Section title="Usage, last 30 days" hint="API calls, messages, synced events and tool calls counted per integration">
            <div className="overflow-hidden rounded-xl border border-border bg-surface">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="px-4 py-2 font-normal">Integration</th>
                    <th className="px-4 py-2 text-right font-normal">Calls</th>
                    <th className="px-4 py-2 text-right font-normal">Errors</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog
                    .filter((c) => c.scope === 'WORKSPACE')
                    .map((c) => {
                      const t = totals.get(c.key) || { calls: 0, errors: 0 };
                      return (
                        <tr key={c.key} className="border-b border-border last:border-0">
                          <td className="px-4 py-2.5 text-foreground">{c.name}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-foreground">{usage ? t.calls.toLocaleString() : '…'}</td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${t.errors ? 'text-destructive' : 'text-muted-foreground'}`}>{usage ? t.errors.toLocaleString() : '…'}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title="MCP tool calls" hint="Calls that need approval wait here. Approve only what you expect; tool output is shown as data and never acted on automatically.">
            {ws && <ExecutionList ws={ws} direction="OUTBOUND" canDecide />}
          </Section>

          <p className="text-xs text-muted-foreground">
            Workspace modules and plan limits decide which integrations are available. See <Link href="/billing" className="underline">billing</Link> or ask a platform administrator.
          </p>
        </>
      )}

      {open && catalog && connections && ws && <IntegrationDrawer target={open} catalog={catalog} connections={connections} onClose={() => setOpen(null)} onChanged={() => void reload()} />}
    </div>
  );
}
