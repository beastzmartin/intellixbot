'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LayoutTemplate, Search } from 'lucide-react';
import { InventoryNav } from '@/components/inventory/InventoryNav';
import { EmptyState, PageHero, PremiumPage, StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { inventoryOpsApi, newIdempotencyKey, type TemplatePlan, type TemplateSummary } from '@/lib/api/inventory-ops.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const ENTRY: Record<string, { label: string; tone: 'success' | 'info' | 'neutral' | 'warning' | 'danger' }> = {
  CREATE: { label: 'Will be created', tone: 'success' },
  REUSE: { label: 'Already exists, reused', tone: 'info' },
  ALREADY_INSTALLED: { label: 'Installed before', tone: 'neutral' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
  NEEDS_DECISION: { label: 'Needs your choice', tone: 'warning' },
  CONFLICT: { label: 'Conflicts with existing', tone: 'danger' },
  UNAVAILABLE: { label: 'Feature switched off', tone: 'neutral' },
  BLOCKED: { label: 'Blocked by another part', tone: 'neutral' },
};

export default function TemplatesRoute() {
  return <TemplatesPage />;
}

function TemplatesPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canInstall = Boolean(activeWorkspace?.isOwner) || hasPermission('resources.templates.install');
  const [items, setItems] = useState<TemplateSummary[] | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<TemplateSummary | null>(null);
  const seq = useRef(0);

  const load = () => {
    if (!activeWorkspaceId) return;
    const n = ++seq.current;
    inventoryOpsApi
      .listTemplates(activeWorkspaceId, search.trim() || undefined)
      .then((r) => n === seq.current && setItems(r.items))
      .catch((e: any) => n === seq.current && setError(e?.detail || e?.message || 'Templates could not be loaded.'));
  };
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspaceId, search]);

  return (
    <PremiumPage width="max-w-6xl">
      <PageHero
        icon={LayoutTemplate}
        crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Industry templates' }]}
        title="Industry templates"
        description="Starter units, categories, locations and items for your kind of business. Installing only adds what is missing; it never changes existing data and never adds stock or prices."
      />
      <InventoryNav />
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input aria-label="Search templates" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by industry" className="pl-9" />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive-ink">{error}</p>
      ) : items === null ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
      ) : items.length === 0 ? (
        <EmptyState icon={LayoutTemplate} title="No templates match" />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((t) => (
            <li key={t.key} className={cn(premiumCard, 'flex flex-col p-4')}>
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-medium text-foreground">{t.name}</h2>
                {t.installed && <StatusPill tone={t.updateAvailable ? 'warning' : 'success'}>{t.updateAvailable ? 'Newer version' : 'Installed'}</StatusPill>}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{t.industry}</p>
              <p className="mt-2 line-clamp-3 flex-1 text-sm text-muted-foreground">{t.description}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                {Object.entries(t.componentCounts).map(([g, n]) => `${n} ${g.toLowerCase().replace(/_/g, ' ')}`).join(' · ')}
              </p>
              <Button variant="outline" size="sm" className="mt-3 self-start" onClick={() => setOpen(t)} disabled={!canInstall} title={canInstall ? undefined : 'You need permission to install templates'}>
                Preview
              </Button>
            </li>
          ))}
        </ul>
      )}
      {open && activeWorkspaceId && (
        <PreviewDialog
          ws={activeWorkspaceId}
          t={open}
          onClose={() => setOpen(null)}
          onInstalled={() => {
            setOpen(null);
            load();
          }}
        />
      )}
    </PremiumPage>
  );
}

function PreviewDialog({ ws, t, onClose, onInstalled }: { ws: string; t: TemplateSummary; onClose: () => void; onInstalled: () => void }) {
  const [plan, setPlan] = useState<TemplatePlan | null>(null);
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey('tpl'));

  useEffect(() => {
    setPlan(null);
    inventoryOpsApi.previewTemplate(ws, t.key, { decisions }).then(setPlan).catch((e: any) => setError(e?.detail || e?.message || 'Preview failed.'));
  }, [ws, t.key, decisions]);

  const install = async () => {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      const r = await inventoryOpsApi.installTemplate(ws, t.key, { idempotencyKey: key.current, previewHash: plan.planHash, decisions });
      setDone(`Installed: ${r?.status ? String(r.status).toLowerCase() : 'done'}.`);
      setTimeout(onInstalled, 900);
    } catch (e: any) {
      // A refused install used a key that did nothing; take a fresh one for the next try.
      key.current = newIdempotencyKey('tpl');
      setError(e?.detail || e?.message || 'Install failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} variant="side" title={`${t.name}`} description="What installing would do in this workspace">
      <div className="space-y-4 p-5">
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive-ink">{error}</p>}
        {done && <p role="status" className="rounded-lg bg-success/10 p-3 text-sm text-success-ink">{done}</p>}
        {!plan ? (
          !error && <Skeleton className="h-48 rounded-xl" />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {Object.entries(plan.totals).map(([k, n]) => (
                <StatusPill key={k} tone={ENTRY[k]?.tone || 'neutral'}>{n} {(ENTRY[k]?.label || k).toLowerCase()}</StatusPill>
              ))}
            </div>
            {plan.quota.some((q) => q.exceeded) && (
              <p role="alert" className="text-sm text-destructive-ink">
                This would go over your plan limits: {plan.quota.filter((q) => q.exceeded).map((q) => `${q.limitKey.replace(/_/g, ' ')} (${q.used} used + ${q.adding} of ${q.limit})`).join(', ')}.
              </p>
            )}
            <ul className="max-h-[50vh] divide-y divide-border overflow-auto rounded-xl border border-border text-sm">
              {plan.entries.map((e) => (
                <li key={e.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate">{e.name || e.key}</span>
                    <span className="text-xs text-muted-foreground">{e.type.toLowerCase().replace(/_/g, ' ')}{e.reason ? ` · ${e.reason}` : ''}</span>
                  </span>
                  {e.status === 'NEEDS_DECISION' || e.status === 'CONFLICT' ? (
                    <select
                      aria-label={`Choice for ${e.name || e.key}`}
                      value={decisions[e.key] || ''}
                      onChange={(ev) => setDecisions((d) => ({ ...d, [e.key]: ev.target.value }))}
                      className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                    >
                      <option value="">Choose…</option>
                      {(e.options || ['REUSE', 'CREATE', 'SKIP']).map((o) => <option key={o} value={o}>{o === 'REUSE' ? 'Use the existing one' : o === 'CREATE' ? 'Create a new one' : 'Skip'}</option>)}
                    </select>
                  ) : (
                    <StatusPill tone={ENTRY[e.status]?.tone || 'neutral'}>{ENTRY[e.status]?.label || e.status}</StatusPill>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">{plan.unchanged}</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>Close</Button>
              <Button onClick={install} loading={busy} disabled={!plan.canInstall || Boolean(done)}>
                Install
              </Button>
            </div>
            {!plan.canInstall && plan.unresolved.length > 0 && <p className="text-xs text-warning-ink">Choose what to do for each highlighted part first.</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}
