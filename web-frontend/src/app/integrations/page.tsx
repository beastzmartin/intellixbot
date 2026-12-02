'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, Search } from 'lucide-react';
import { IntegrationDrawer, useHub, type DrawerTarget } from '@/components/integrations/IntegrationDrawer';
import { BrandMark, InlineNotice, StatusLamp, control } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import type { CatalogItem, ProviderKey } from '@/lib/api/integrations.api';
import { cn } from '@/lib/utils';

const CATEGORIES: Array<[string, string]> = [
  ['ALL', 'All'],
  ['CALENDAR', 'Calendar'],
  ['MESSAGING', 'Messaging'],
  ['EMAIL', 'Email'],
  ['AI', 'AI and MCP'],
];

function CardAction({ item }: { item: CatalogItem }) {
  if (!item.availability.available) return null;
  if (item.key === 'MCP_SERVER') return <span className="text-xs text-muted-foreground">{item.canView ? 'Tokens and endpoint' : 'Ask an administrator'}</span>;
  if (item.connectionCount > 0) return <span className="text-xs font-medium text-foreground">Manage</span>;
  if (!item.canConfigure) return <span className="text-xs text-muted-foreground">Managed by administrators</span>;
  return <span className="text-xs font-medium text-primary">Connect</span>;
}

function IntegrationCard({ item, onOpen }: { item: CatalogItem; onOpen: () => void }) {
  const connected = item.connectedCount > 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${item.name}: ${item.connectedCount > 0 ? 'manage' : item.availability.available ? 'set up' : 'not available here'}`}
      className={cn(
        'group flex h-full flex-col rounded-xl border border-border bg-surface p-5 text-left transition-colors hover:border-border-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        !item.availability.available && 'opacity-70',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <BrandMark provider={item.key} size={40} />
        {item.health ? (
          <StatusLamp health={item.health} />
        ) : (
          <span className="text-xs text-muted-foreground">{item.scope === 'PERSONAL' ? 'Personal' : 'Workspace'}</span>
        )}
      </div>
      <div className="mt-4">
        <h2 className="text-sm font-medium text-foreground">{item.name}</h2>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{item.summary}</p>
      </div>
      <ul className="mt-4 space-y-1.5">
        {item.capabilities.slice(0, 3).map((c) => (
          <li key={c} className="flex gap-2 text-xs text-muted-foreground">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
            <span>{c}</span>
          </li>
        ))}
      </ul>
      <div className="min-h-4 flex-1" />
      {!item.availability.available && <p className="mb-3 text-xs text-muted-foreground">{item.availability.reason}</p>}
      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <span className="text-xs text-muted-foreground">
          {!item.availability.available
            ? 'Not available here'
            : connected
              ? item.single
                ? 'Connected'
                : `${item.connectedCount} connected`
              : item.connectionCount > 0
                ? 'Set up, not active'
                : 'Not connected'}
        </span>
        <CardAction item={item} />
      </div>
    </button>
  );
}

function IntegrationsCatalog() {
  const { ws, catalog, connections, error, reload } = useHub();
  const params = useSearchParams();
  const [category, setCategory] = useState('ALL');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<DrawerTarget | null>(null);

  useEffect(() => {
    const p = params.get('open') as ProviderKey | null;
    if (p) setOpen({ provider: p, connectionId: params.get('connectionId') });
  }, [params]);

  const shown = useMemo(
    () =>
      (catalog || []).filter(
        (c) =>
          (category === 'ALL' || c.category === category) &&
          (!query.trim() || `${c.name} ${c.vendor} ${c.summary}`.toLowerCase().includes(query.trim().toLowerCase())),
      ),
    [catalog, category, query],
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-foreground">Integrations</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">Connect your calendar, your own messaging and mail senders, and the AI tools your team uses. Credentials are stored encrypted and never shown again.</p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
          <input aria-label="Search integrations" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className={cn(control, 'h-9 pl-9')} />
        </div>
      </header>

      <div className="-mx-4 flex gap-4 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0" role="tablist" aria-label="Categories">
        {CATEGORIES.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={category === k}
            onClick={() => setCategory(k)}
            className={cn('-mb-px shrink-0 whitespace-nowrap border-b-2 px-1 pb-2 text-sm transition-colors', category === k ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {l}
          </button>
        ))}
      </div>

      {error && !catalog ? (
        <InlineNotice tone="error">
          {error}{' '}
          <button type="button" className="font-medium underline" onClick={() => void reload()}>
            Try again
          </button>
        </InlineNotice>
      ) : !catalog ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-64 rounded-xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-border px-6 py-12 text-center">
          <p className="text-sm text-foreground">No integration matches “{query}”</p>
          <Button variant="ghost" className="mt-2" onClick={() => { setQuery(''); setCategory('ALL'); }}>
            Clear search
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((item) => (
            <IntegrationCard key={item.key} item={item} onOpen={() => setOpen({ provider: item.key })} />
          ))}
        </div>
      )}

      {open && catalog && connections && ws && (
        <IntegrationDrawer target={open} catalog={catalog} connections={connections} onClose={() => setOpen(null)} onChanged={() => void reload()} />
      )}
    </div>
  );
}

export default function IntegrationsPage() {
  return (
    <Suspense fallback={null}>
      <IntegrationsCatalog />
    </Suspense>
  );
}
