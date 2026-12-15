'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { IntegrationDrawer, useHub, type DrawerTarget } from '@/components/integrations/IntegrationDrawer';
import { ExecutionList } from '@/components/integrations/McpPanels';
import { BrandMark, InlineNotice, StatusLamp } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { integrationsApi, type CatalogItem, type Connection } from '@/lib/api/integrations.api';
import { BarChart3, Lock, Route, Settings2, ShieldCheck, Wrench } from 'lucide-react';
import { CardHeading, EmptyState, PageHero, PremiumPage, ProgressTrack, premiumCard } from '@/components/premium/kit';
import { cn } from '@/lib/utils';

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
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-muted/30">
      <div className="flex min-w-0 items-center gap-3">
        <BrandMark provider={item.key} size={36} />
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
            {channel}
            <span className={cn('rounded-full px-2 py-px text-[11px] font-medium ring-1 ring-inset', own ? 'bg-success/10 text-success-ink ring-success/15' : 'bg-muted text-muted-foreground ring-border')}>{own ? 'Own sender' : 'Platform'}</span>
          </div>
          <div className="text-xs text-muted-foreground">{route}</div>
          {own && <div className="text-xs text-muted-foreground">{fallback}</div>}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {conn && <StatusLamp health={conn.health} />}
        <Button size="sm" variant="outline" onClick={onOpen} disabled={!item.availability.available}>
          <Settings2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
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

  const maxCalls = Math.max(0, ...Array.from(totals.values()).map((t) => t.calls));

  const canManage = Boolean(catalog?.find((c) => c.key === 'SMTP')?.canConfigure);

  if (catalog && !canManage) {
    return (
      <PremiumPage width="max-w-4xl">
        <EmptyState icon={Lock} tone="neutral" title="Restricted settings" description="Only people who manage integrations can see these settings." />
      </PremiumPage>
    );
  }

  return (
    <PremiumPage width="max-w-4xl">
      <PageHero
        icon={Settings2}
        crumbs={[{ label: 'Integrations', href: '/integrations' }, { label: 'Settings' }]}
        title="Integration settings"
        description="How this workspace sends messages, what it used in the last 30 days, and tool calls waiting for you."
      />

      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {!catalog || !connections ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : (
        <>
          <section className="space-y-3">
            <CardHeading icon={Route} title="Message routing" hint="Notifications, invitations, reminders, approvals and reports use these senders" />
            <ul className={cn(premiumCard, 'divide-y divide-border/60 overflow-hidden')}>
              {(['SMTP', 'WHATSAPP_CLOUD'] as const).map((k) => {
                const item = catalog.find((c) => c.key === k)!;
                return <Routing key={k} item={item} conn={connections.find((c) => c.providerKey === k)} onOpen={() => setOpen({ provider: k })} />;
              })}
            </ul>
          </section>

          <section className="space-y-3">
            <CardHeading icon={BarChart3} tone="info" title="Usage, last 30 days" hint="API calls, messages, synced events and tool calls counted per integration" />
            <div className={cn(premiumCard, 'overflow-x-auto')}>
              <table className="w-full min-w-[480px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border/70 bg-muted/30 text-xs text-muted-foreground">
                    <th className="px-5 py-2.5 font-medium">Integration</th>
                    <th className="hidden w-[34%] px-5 py-2.5 font-medium sm:table-cell">Share of calls</th>
                    <th className="px-5 py-2.5 text-right font-medium">Calls</th>
                    <th className="px-5 py-2.5 text-right font-medium">Errors</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {catalog
                    .filter((c) => c.scope === 'WORKSPACE')
                    .map((c) => {
                      const t = totals.get(c.key) || { calls: 0, errors: 0 };
                      return (
                        <tr key={c.key} className="transition-colors hover:bg-muted/30">
                          <td className="px-5 py-3.5">
                            <span className="flex items-center gap-2.5 font-medium text-foreground">
                              <BrandMark provider={c.key} size={26} />
                              {c.name}
                            </span>
                          </td>
                          <td className="hidden px-5 py-3.5 sm:table-cell">
                            <ProgressTrack value={usage && maxCalls ? t.calls / maxCalls : 0} tone={t.errors ? 'warning' : 'primary'} label={`${c.name} share of calls`} />
                          </td>
                          <td className="px-5 py-3.5 text-right font-mono tabular-nums text-foreground">{usage ? t.calls.toLocaleString() : '…'}</td>
                          <td className="px-5 py-3.5 text-right">
                            {usage ? (
                              <span className={cn('inline-flex min-w-[2rem] justify-end font-mono tabular-nums', t.errors ? 'rounded-full bg-destructive/10 px-2 text-destructive-ink' : 'text-muted-foreground')}>{t.errors.toLocaleString()}</span>
                            ) : (
                              '…'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </section>

          <section className={cn(premiumCard, 'space-y-4 p-5')}>
            <CardHeading icon={Wrench} tone="warning" title="MCP tool calls" hint="Calls that need approval wait here. Approve only what you expect; tool output is shown as data and never acted on automatically." />
            {ws && <ExecutionList ws={ws} direction="OUTBOUND" canDecide />}
          </section>

          <p className="flex items-start gap-2 rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
            <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
            <span>
              Workspace modules and plan limits decide which integrations are available. See <Link href="/billing" className="font-medium text-primary-ink underline-offset-2 hover:underline">billing</Link> or ask a platform administrator.
            </span>
          </p>
        </>
      )}

      {open && catalog && connections && ws && <IntegrationDrawer target={open} catalog={catalog} connections={connections} onClose={() => setOpen(null)} onChanged={() => void reload()} />}
    </PremiumPage>
  );
}
