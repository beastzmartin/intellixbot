'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowUpRight, Blocks, Check, CircleCheck, PlugZap, Search, SearchX, TriangleAlert } from 'lucide-react';
import { IntegrationDrawer, useHub, type DrawerTarget } from '@/components/integrations/IntegrationDrawer';
import { BrandMark, InlineNotice, StatusLamp, control } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import type { CatalogItem, ProviderKey } from '@/lib/api/integrations.api';
import { cn } from '@/lib/utils';
import { EmptyState, PageHero, PremiumPage, SegmentedTabs, StatCard, premiumCard, premiumLift } from '@/components/premium/kit';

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
  if (item.connectionCount > 0)
    return (
      <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground transition-colors group-hover:border-border-strong">
        Manage <ArrowUpRight className="h-3 w-3" strokeWidth={1.75} aria-hidden />
      </span>
    );
  if (!item.canConfigure) return <span className="text-xs text-muted-foreground">Managed by administrators</span>;
  return (
    <span className="inline-flex items-center gap-1 rounded-lg bg-brand-gradient px-2.5 py-1 text-xs font-medium text-white shadow-sm shadow-indigo-500/25 transition group-hover:brightness-105">
      <PlugZap className="h-3 w-3" strokeWidth={1.75} aria-hidden /> Connect
    </span>
  );
}

function IntegrationCard({ item, onOpen }: { item: CatalogItem; onOpen: () => void }) {
  const connected = item.connectedCount > 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${item.name}: ${item.connectedCount > 0 ? 'manage' : item.availability.available ? 'set up' : 'not available here'}`}
      className={cn(
        premiumCard,
        premiumLift,
        'group relative flex h-full flex-col overflow-hidden p-5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        connected && 'border-success/25',
        !item.availability.available && 'opacity-70 hover:translate-y-0',
      )}
    >
      {connected && <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-emerald-400/70 via-teal-400/60 to-transparent" />}
      <div className="flex items-start justify-between gap-3">
        <BrandMark provider={item.key} size={40} />
        {item.health ? (
          <StatusLamp health={item.health} />
        ) : (
          <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">{item.scope === 'PERSONAL' ? 'Personal' : 'Workspace'}</span>
        )}
      </div>
      <div className="mt-4">
        <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{item.name}</h2>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{item.summary}</p>
      </div>
      <ul className="mt-4 space-y-1.5">
        {item.capabilities.slice(0, 3).map((c) => (
          <li key={c} className="flex gap-2 text-xs text-muted-foreground">
            <span aria-hidden className="mt-px inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-success/10 text-success-ink">
              <Check className="h-2.5 w-2.5" strokeWidth={2.25} />
            </span>
            <span>{c}</span>
          </li>
        ))}
      </ul>
      <div className="min-h-4 flex-1" />
      {!item.availability.available && <p className="mb-3 text-xs text-muted-foreground">{item.availability.reason}</p>}
      <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3.5">
        <span className={cn('text-xs', connected ? 'font-medium text-success-ink' : 'text-muted-foreground')}>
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

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const counts = useMemo(() => {
    const out: Record<string, number> = { ALL: (catalog || []).length };
    for (const c of catalog || []) out[c.category] = (out[c.category] || 0) + 1;
    return out;
  }, [catalog]);
  const available = (catalog || []).filter((c) => c.availability.available).length;
  const connectedApps = (catalog || []).filter((c) => c.connectedCount > 0).length;
  const healthy = (connections || []).filter((c) => c.health === 'HEALTHY').length;
  const attention = (connections || []).filter((c) => c.health === 'FAILING' || c.health === 'NEEDS_ATTENTION' || c.health === 'DEGRADED').length;
  const statsLoading = !catalog || !connections;

  return (
    <PremiumPage>
      <PageHero
        icon={Blocks}
        crumbs={[{ label: 'Integrations', href: '/integrations' }, { label: 'All integrations' }]}
        title="Integrations"
        description="Connect your calendar, your own messaging and mail senders, and the AI tools your team uses. Credentials are stored encrypted and never shown again."
        actions={
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} />
            <input ref={searchRef} aria-label="Search integrations" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search integrations" className={cn(control, 'h-10 bg-surface pl-9 pr-10')} />
            <kbd aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md border border-border bg-muted px-1.5 font-sans text-[11px] text-muted-foreground">/</kbd>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Available here" value={available} icon={Blocks} tone="primary" loading={statsLoading} hint={`of ${(catalog || []).length} in the catalog`} />
        <StatCard label="Connected apps" value={connectedApps} icon={PlugZap} tone="info" loading={statsLoading} hint="With an active connection" />
        <StatCard label="Healthy" value={healthy} icon={CircleCheck} tone="success" loading={statsLoading} hint={`of ${(connections || []).length} connections`} />
        <StatCard label="Need attention" value={attention} icon={TriangleAlert} tone={attention > 0 ? 'warning' : 'neutral'} loading={statsLoading} hint={attention > 0 ? 'Open Connected to fix' : 'Nothing to fix'} />
      </div>

      <SegmentedTabs label="Categories" value={category} onChange={setCategory} items={CATEGORIES.map(([k, l]) => ({ id: k, label: l, count: catalog ? counts[k] || 0 : undefined }))} />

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
            <Skeleton key={i} className="h-64 rounded-2xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={SearchX}
          tone="neutral"
          title={query.trim() ? `No integration matches “${query}”` : 'Nothing in this category yet'}
          description="Try another word or category."
          action={
            <Button variant="outline" onClick={() => { setQuery(''); setCategory('ALL'); }}>
              Clear filters
            </Button>
          }
        />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((item) => (
            <IntegrationCard key={item.key} item={item} onOpen={() => setOpen({ provider: item.key })} />
          ))}
        </div>
      )}

      {open && catalog && connections && ws && (
        <IntegrationDrawer target={open} catalog={catalog} connections={connections} onClose={() => setOpen(null)} onChanged={() => void reload()} />
      )}
    </PremiumPage>
  );
}

export default function IntegrationsPage() {
  return (
    <Suspense fallback={null}>
      <IntegrationsCatalog />
    </Suspense>
  );
}
