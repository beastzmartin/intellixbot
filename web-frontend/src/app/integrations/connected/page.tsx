'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { IntegrationDrawer, useHub, type DrawerTarget } from '@/components/integrations/IntegrationDrawer';
import { BrandMark, InlineNotice, StatusLamp, errorText, statusText, whenLower } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { integrationsApi, type Connection } from '@/lib/api/integrations.api';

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
    <tr className="border-b border-border last:border-0">
      <td className="py-3 pl-4 pr-3">
        <button type="button" onClick={onOpen} className="flex items-center gap-3 text-left">
          <BrandMark provider={c.providerKey} size={32} />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-foreground hover:underline">{c.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{c.externalAccount || c.providerName}</span>
          </span>
        </button>
      </td>
      <td className="hidden px-3 py-3 text-xs text-muted-foreground md:table-cell">{c.scope === 'PERSONAL' ? 'Only you' : 'Workspace'}</td>
      <td className="px-3 py-3">
        <StatusLamp health={c.health} />
        <div className="mt-0.5 text-xs text-muted-foreground">{statusText(c.status)}</div>
      </td>
      <td className="hidden whitespace-nowrap px-3 py-3 text-xs text-muted-foreground lg:table-cell">
        <div>Checked {whenLower(c.lastCheckedAt)}</div>
        <div>Synced {whenLower(c.lastSyncAt)}</div>
      </td>
      <td className="hidden max-w-[260px] px-3 py-3 text-xs lg:table-cell">
        {c.lastError && c.health !== 'HEALTHY' ? <span className="line-clamp-2 text-destructive">{c.lastError}</span> : <span className="text-muted-foreground">—</span>}
      </td>
      <td className="py-3 pl-3 pr-4 text-right">
        <div className="flex justify-end gap-1">
          {canConfigure && (
            <>
              <Button size="sm" variant="ghost" loading={busy === `test:${c.id}`} onClick={() => onAction('test')}>
                Test
              </Button>
              <Button size="sm" variant="ghost" loading={busy === `toggle:${c.id}`} onClick={() => onAction('toggle')}>
                {c.isEnabled ? 'Pause' : 'Resume'}
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={onOpen}>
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
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <header>
        <h1 className="text-xl font-medium tracking-tight text-foreground">Connected</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">Your personal connections and this workspace&apos;s connections, with their health.</p>
      </header>
      <OAuthResult />
      {notice && <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice>}

      {connections && connections.length > 0 && (
        <dl className="grid grid-cols-3 gap-4 sm:max-w-md">
          {[
            ['Connections', connections.length],
            ['Healthy', healthy],
            ['Need attention', attention],
          ].map(([k, v]) => (
            <div key={k as string}>
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="mt-1 font-mono text-xl tabular-nums text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      )}

      {error && !connections ? (
        <InlineNotice tone="error">
          {error}{' '}
          <button type="button" className="font-medium underline" onClick={() => void reload()}>
            Try again
          </button>
        </InlineNotice>
      ) : !connections ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : connections.length === 0 ? (
        <div className="rounded-xl border border-border px-6 py-12 text-center">
          <p className="text-sm text-foreground">Nothing connected yet</p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">Connect Google Calendar to see your deadlines next to your meetings, or set up your workspace&apos;s own email and WhatsApp senders.</p>
          <Link href="/integrations" className="mt-4 inline-flex h-9 items-center rounded-lg bg-primary px-3.5 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover">
            Browse integrations
          </Link>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-surface">
          <table className="w-full min-w-[560px] text-left">
            <thead>
              <tr className="whitespace-nowrap border-b border-border text-xs text-muted-foreground">
                <th className="py-2 pl-4 pr-3 font-normal">Connection</th>
                <th className="hidden px-3 py-2 font-normal md:table-cell">Used by</th>
                <th className="px-3 py-2 font-normal">Health</th>
                <th className="hidden px-3 py-2 font-normal lg:table-cell">Activity</th>
                <th className="hidden px-3 py-2 font-normal lg:table-cell">Last error</th>
                <th className="py-2 pl-3 pr-4 font-normal">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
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
    </div>
  );
}

export default function ConnectedPage() {
  return (
    <Suspense fallback={null}>
      <ConnectedList />
    </Suspense>
  );
}
