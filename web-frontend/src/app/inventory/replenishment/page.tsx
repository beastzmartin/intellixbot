'use client';

import React, { useEffect, useRef, useState } from 'react';
import { TrendingDown } from 'lucide-react';
import { FeatureOffNotice, InventoryNav, useInventoryFeatures } from '@/components/inventory/InventoryNav';
import { EmptyState, PageHero, PremiumPage, StatusPill, premiumCard } from '@/components/premium/kit';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatMoney, formatQty, inventoryOpsApi, type ReplenishmentPlan } from '@/lib/api/inventory-ops.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

export default function ReplenishmentRoute() {
  return <ReplenishmentPage />;
}

function ReplenishmentPage() {
  const { activeWorkspaceId } = useWorkspace();
  const features = useInventoryFeatures();
  const [plan, setPlan] = useState<ReplenishmentPlan | null>(null);
  const [onlyShortages, setOnlyShortages] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const on = features.enabled.has('inventory_stock_ledger');

  useEffect(() => {
    if (!activeWorkspaceId || !on) return;
    const n = ++seq.current;
    setPlan(null);
    setError(null);
    inventoryOpsApi
      .replenishment(activeWorkspaceId, { onlyShortages })
      .then((p) => n === seq.current && setPlan(p))
      .catch((e: any) => n === seq.current && setError(e?.detail || e?.message || 'Suggestions could not be loaded.'));
  }, [activeWorkspaceId, on, onlyShortages]);

  return (
    <PremiumPage width="max-w-7xl">
      <PageHero
        icon={TrendingDown}
        crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Replenishment' }]}
        title="Replenishment"
        description="Where stock will fall below its reorder point, and how much to move or buy. These are suggestions: nothing is reserved, moved or ordered from this page."
      />
      <InventoryNav />
      {!features.loaded ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : !on ? (
        <FeatureOffNotice feature="inventory_stock_ledger" label="Stock tracking" />
      ) : (
        <section className={cn(premiumCard, 'p-0')}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
            <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={onlyShortages} onChange={(e) => setOnlyShortages(e.target.checked)} className="h-4 w-4" /> Only shortages
            </label>
            {plan && <span className="text-xs text-muted-foreground">Worked out {new Date(plan.generatedAt).toLocaleString()} · no forecast used</span>}
          </div>
          {error ? (
            <p role="alert" className="p-6 text-sm text-destructive-ink">{error}</p>
          ) : !plan ? (
            <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
          ) : plan.lines.length === 0 ? (
            <EmptyState icon={TrendingDown} title={onlyShortages ? 'No shortages' : 'No items with stock or reorder points'} description="Items need a reorder point to be checked here." className="m-4" />
          ) : (
            <ul className="divide-y divide-border">
              {plan.lines.map((l) => (
                <li key={`${l.item.id}:${l.variantId || ''}:${l.location.id}`} className="grid gap-3 p-4 md:grid-cols-[1.4fr_1fr_1.4fr]">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{l.item.name}</p>
                    <p className="text-xs text-muted-foreground">{l.location.name}</p>
                    {l.shortage !== '0' ? (
                      <StatusPill tone="warning" className="mt-1.5">Short by {formatQty(l.shortage)} {l.item.baseUom}</StatusPill>
                    ) : (
                      <StatusPill tone="success" className="mt-1.5">Covered</StatusPill>
                    )}
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-xs">
                    <div><dt className="text-muted-foreground">Free now</dt><dd className="tabular-nums text-foreground">{formatQty(l.free)}</dd></div>
                    <div><dt className="text-muted-foreground">Projected</dt><dd className="tabular-nums text-foreground">{formatQty(l.projected)}</dd></div>
                    <div><dt className="text-muted-foreground">Reorder at</dt><dd className="tabular-nums text-foreground">{l.targetSource === 'NONE' ? '—' : formatQty(l.target)}</dd></div>
                  </dl>
                  <div className="space-y-1 text-sm">
                    {l.suggestedTransfers.map((t) => (
                      <p key={t.fromLocationId}>Move <span className="font-medium tabular-nums">{formatQty(t.quantity)} {l.item.baseUom}</span> from {t.fromLocationName}</p>
                    ))}
                    {l.suggestedPurchase && (
                      <p>
                        Buy{' '}
                        <span className="font-medium tabular-nums">
                          {l.suggestedPurchase.purchaseUnits ? `${formatQty(l.suggestedPurchase.purchaseUnits)} ${l.suggestedPurchase.purchaseUnit} (${formatQty(l.suggestedPurchase.baseQuantity)} ${l.item.baseUom})` : `${formatQty(l.suggestedPurchase.baseQuantity)} ${l.item.baseUom}`}
                        </span>
                        {l.estimatedPurchaseValueAtAverageCost && <span className="text-muted-foreground"> · about {formatMoney(l.estimatedPurchaseValueAtAverageCost, l.currency)} at average cost</span>}
                      </p>
                    )}
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer select-none">How this was worked out</summary>
                      <p className="mt-1 break-words">{l.explanation}</p>
                    </details>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {plan && <p className="text-xs text-muted-foreground">{plan.basis} Not counted: {plan.excluded.join('; ').toLowerCase()}.</p>}
    </PremiumPage>
  );
}
