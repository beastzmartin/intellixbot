'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { IntegrationDrawer, useHub, type DrawerTarget } from '@/components/integrations/IntegrationDrawer';
import { BrandMark, InlineNotice, StatusLamp, errorText, statusText, whenLower } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { integrationsApi, type Connection } from '@/lib/api/integrations.api';
import { Activity, Cable, CircleCheck, Pause, Play, Plug, Settings2, TriangleAlert, Zap } from 'lucide-react';
import { EmptyState, PageHero, PremiumPage, Ring, StatCard, gradientCta, premiumCard } from '@/components/premium/kit';
import { cn } from '@/lib/utils';

const OAUTH_REASON: Record<string, string> = {
  denied: 'You declined the request in Google, so nothing was connected.',
  expired: 'The connection request expired or was already used. Start again.',
  scope: 'Google did not grant calendar access. Allow it on the consent screen.',
  no_refresh_token: 'Google did not return long-lived access. Remove Intellix.Bot from your Google account permissions and connect again.',
  forbidden: 'You no longer have permission to manage integrations here.',
  failed: 'The connection could not be completed. Try again.',
  missing_state: 'The connection request was incomplete. Start again.',
};

function OAuthResult() {
  const params = useSearchParams();
  const router = useRouter();
  const result = params.get('result');
  const provider = params.get('provider');
  if (!result || !provider) return null;
  const name = provider === 'google-calendar' ? 'Google Calendar' : 'The MCP server';
  return (
    <InlineNotice tone={result === 'connected' ? 'success' : 'error'}>
      <div className="flex items-start justify-between gap-3">
        <span>
          {result === 'connected'
            ? provider === 'google-calendar'
              ? 'Google Calendar is connected. Your tasks appear on the Intellix.Bot calendar within a minute.'
              : 'Access to the MCP server was authorized. Open it to test and discover its tools.'
            : `${name} was not connected. ${OAUTH_REASON[params.get('reason') || 'failed'] || OAUTH_REASON.failed}`}
        </span>
        <button type="button" className="shrink-0 text-xs underline" onClick={() => router.replace('/integrations/connected')}>
          Dismiss
        </button>
      </div>
    </InlineNotice>
  );
}

function Row({
  c,
  canConfigure,
  onOpen,
  onAction,
  busy,
}: {
  c: Connection;
  canConfigure: boolean;
  onOpen: () => void;
  onAction: (kind: 'test' | 'toggle') => void;
  busy: string | null;
}) {
  return (
    <tr className={cn('group transition-colors hover:bg-muted/40', !c.isEnabled && 'opacity-80')}>
      <td className="py-3.5 pl-5 pr-3">
        <button type="button" onClick={onOpen} className="flex items-center gap-3 rounded-lg text-left">
          <BrandMark provider={c.providerKey} size={32} />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold text-foreground group-hover:text-primary-ink">{c.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{c.externalAccount || c.providerName}</span>
          </span>
        </button>
      </td>
      <td className="hidden px-3 py-3.5 md:table-cell">
        <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', c.scope === 'PERSONAL' ? 'bg-info/10 text-info-ink ring-info/15' : 'bg-primary/10 text-primary-ink ring-primary/15')}>
          {c.scope === 'PERSONAL' ? 'Only you' : 'Workspace'}
        </span>
      </td>
      <td className="px-3 py-3.5">
        <StatusLamp health={c.health} />
        <div className="mt-1 text-xs text-muted-foreground">{statusText(c.status)}</div>
      </td>
      <td className="hidden whitespace-nowrap px-3 py-3.5 text-xs tabular-nums text-muted-foreground lg:table-cell">
        <div>Checked {whenLower(c.lastCheckedAt)}</div>
        <div>Synced {whenLower(c.lastSyncAt)}</div>
      </td>
      <td className="hidden max-w-[260px] px-3 py-3.5 text-xs lg:table-cell">
        {c.lastError && c.health !== 'HEALTHY' ? <span className="line-clamp-2 rounded-lg bg-destructive/[0.05] px-2 py-1 text-destructive-ink">{c.lastError}</span> : <span className="text-muted-foreground">—</span>}
      </td>
      <td className="py-3.5 pl-3 pr-5 text-right">
        <div className="flex justify-end gap-1">
          {canConfigure && (
            <>
              <Button size="sm" variant="ghost" loading={busy === `test:${c.id}`} onClick={() => onAction('test')}>
                {busy !== `test:${c.id}` && <Zap className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />}
                Test
              </Button>
              <Button size="sm" variant="ghost" loading={busy === `toggle:${c.id}`} onClick={() => onAction('toggle')}>
                {busy !== `toggle:${c.id}` && (c.isEnabled ? <Pause className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden /> : <Play className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />)}
                {c.isEnabled ? 'Pause' : 'Resume'}
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={onOpen}>
            <Settings2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            {canConfigure ? 'Manage' : 'Details'}
          </Button>
        </div>
      </td>
    </tr>
  );
}

function ConnectedList() {
  const { ws, catalog, connections, error, reload } = useHub();
  const [open, setOpen] = useState<DrawerTarget | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(null), 6000);
      return () => clearTimeout(t);
    }
  }, [notice]);

  const act = async (c: Connection, kind: 'test' | 'toggle') => {
    if (!ws) return;
    setBusy(`${kind}:${c.id}`);
    try {
      const personal = c.scope === 'PERSONAL';
      if (kind === 'test') {
        const r = personal ? await integrationsApi.personalTest(c.id) : await integrationsApi.test(ws, c.id);
        setNotice({ tone: r.ok ? 'success' : 'error', text: `${c.name}: ${r.message}` });
      } else {
        await (personal ? integrationsApi.personalEnabled(c.id, !c.isEnabled) : integrationsApi.setEnabled(ws, c.id, !c.isEnabled));
        setNotice({ tone: 'success', text: `${c.name} ${c.isEnabled ? 'paused' : 'resumed'}.` });
      }
      await reload();
    } catch (e) {
      setNotice({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const healthy = (connections || []).filter((c) => c.health === 'HEALTHY').length;
  const attention = (connections || []).filter((c) => c.health === 'FAILING' || c.health === 'NEEDS_ATTENTION' || c.health === 'DEGRADED').length;

  return (
    <PremiumPage>
      <PageHero
        icon={Cable}
        tone="success"
        crumbs={[{ label: 'Integrations', href: '/integrations' }, { label: 'Connected' }]}
        title="Connected"
        description="Your personal connections and this workspace's connections, with their health."
        actions={
          <Link href="/integrations" className={cn('inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-medium', gradientCta)}>
            <Plug className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            Add integration
          </Link>
        }
      />
      <OAuthResult />
      {notice && <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice>}

      {connections && connections.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Connections" value={connections.length} icon={Activity} tone="primary" hint={`${connections.filter((c) => c.isEnabled).length} running · ${connections.filter((c) => !c.isEnabled).length} paused`} />
          <StatCard
            label="Healthy"
            value={healthy}
            icon={CircleCheck}
            tone="success"
            badge={<Ring value={healthy / connections.length} tone="success" size={34} stroke={4} />}
            hint={`${Math.round((healthy / connections.length) * 100)}% of connections`}
          />
          <StatCard label="Need attention" value={attention} icon={TriangleAlert} tone={attention > 0 ? 'danger' : 'neutral'} hint={attention > 0 ? 'Failing, degraded or needs action' : 'All clear'} />
        </div>
      )}

      {error && !connections ? (
        <InlineNotice tone="error">
          {error}{' '}
          <button type="button" className="font-medium underline" onClick={() => void reload()}>
            Try again
          </button>
        </InlineNotice>
      ) : !connections ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : connections.length === 0 ? (
        <EmptyState
          icon={Cable}
          title="Nothing connected yet"
          description={<>Connect Google Calendar to see your deadlines next to your meetings, or set up your workspace&apos;s own email and WhatsApp senders.</>}
          action={
            <Link href="/integrations" className={cn('inline-flex h-9 items-center rounded-lg px-3.5 text-[13px] font-medium', gradientCta)}>
              Browse integrations
            </Link>
          }
        />
      ) : (
        <div className={cn(premiumCard, 'overflow-x-auto')}>
          <table className="w-full min-w-[560px] text-left">
            <thead>
              <tr className="whitespace-nowrap border-b border-border/70 bg-muted/30 text-xs text-muted-foreground">
                <th className="py-2.5 pl-5 pr-3 font-medium">Connection</th>
                <th className="hidden px-3 py-2.5 font-medium md:table-cell">Used by</th>
                <th className="px-3 py-2.5 font-medium">Health</th>
                <th className="hidden px-3 py-2.5 font-medium lg:table-cell">Activity</th>
                <th className="hidden px-3 py-2.5 font-medium lg:table-cell">Last error</th>
                <th className="py-2.5 pl-3 pr-5 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {connections.map((c) => {
                const catalogItem = catalog?.find((item) => item.key === c.providerKey);
                const canConfigure = c.scope === 'PERSONAL' ? true : Boolean(catalogItem?.canConfigure);
                return (
                  <Row
                    key={c.id}
                    c={c}
                    canConfigure={canConfigure}
                    busy={busy}
                    onAction={(k) => void act(c, k)}
                    onOpen={() => setOpen({ provider: c.providerKey, connectionId: c.id })}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {open && catalog && connections && ws && <IntegrationDrawer target={open} catalog={catalog} connections={connections} onClose={() => setOpen(null)} onChanged={() => void reload()} />}
    </PremiumPage>
  );
}

export default function ConnectedPage() {
  return (
    <Suspense fallback={null}>
      <ConnectedList />
    </Suspense>
  );
}
