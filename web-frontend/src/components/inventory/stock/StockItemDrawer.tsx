'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, BookmarkCheck, ShieldAlert } from 'lucide-react';
import { StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  formatMoney,
  formatQty,
  inventoryOpsApi,
  type StockItemBreakdown,
} from '@/lib/api/inventory-ops.api';
import { extractStockError, stateMeta, txMeta } from './stock-constants';
import type { StockOperationKind } from './StockPostingDialog';
import { cn } from '@/lib/utils';

export interface StockItemDrawerProps {
  workspaceId: string;
  itemId: string;
  can: (perm: string) => boolean;
  onClose: () => void;
  onOpenOperation: (kind: StockOperationKind, itemId: string, locationId?: string) => void;
  onOpenTransfer: (itemId: string, sourceLocationId?: string) => void;
  onOpenReservation: (itemId: string, locationId?: string) => void;
  onOpenTransaction: (txId: string) => void;
}

export function StockItemDrawer({
  workspaceId,
  itemId,
  can,
  onClose,
  onOpenOperation,
  onOpenTransfer,
  onOpenReservation,
  onOpenTransaction,
}: StockItemDrawerProps) {
  const [data, setData] = useState<StockItemBreakdown | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    inventoryOpsApi
      .getItemStock(workspaceId, itemId)
      .then(setData)
      .catch((e) => setError(extractStockError(e, 'Item stock breakdown could not be loaded.').message))
      .finally(() => setLoading(false));
  }, [workspaceId, itemId]);

  useEffect(load, [load]);

  const item = data?.item;
  const uomCode = item?.baseUom?.code || '';

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="side"
      title={item ? `${item.name} (${item.itemCode})` : 'Item stock breakdown'}
      description={item ? `Base unit: ${uomCode || '—'} · ${item.classification}` : undefined}
    >
      <div className="space-y-5 p-5">
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-44 rounded-xl" />
          </div>
        ) : error || !data ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive-ink">
            {error || 'Stock details unavailable.'}
          </p>
        ) : (
          <>
            <dl className={cn(premiumCard, 'grid grid-cols-2 gap-3 p-4 text-xs sm:grid-cols-4')}>
              <div>
                <dt className="text-muted-foreground">Physical</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatQty(data.totals.physical)} {uomCode}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Reserved</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-warning-ink">
                  {formatQty(data.totals.reserved)} {uomCode}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Available</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-success-ink">
                  {formatQty(data.totals.available)} {uomCode}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">In transit</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-info-ink">
                  {formatQty(data.totals.inTransit)} {uomCode}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap gap-2">
              {can('inventory.stock.receive') && (
                <Button size="sm" variant="outline" onClick={() => onOpenOperation('receipt', itemId)}>
                  <ArrowDownLeft className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Receive
                </Button>
              )}
              {can('inventory.stock.issue') && (
                <Button size="sm" variant="outline" onClick={() => onOpenOperation('issue', itemId)}>
                  <ArrowUpRight className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Issue
                </Button>
              )}
              {can('inventory.stock.adjust') && (
                <Button size="sm" variant="outline" onClick={() => onOpenOperation('adjustment', itemId)}>
                  <ShieldAlert className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Adjust / Wastage
                </Button>
              )}
              {can('inventory.transfers.create') && (
                <Button size="sm" variant="outline" onClick={() => onOpenTransfer(itemId)}>
                  <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Transfer
                </Button>
              )}
              {can('inventory.reservations.manage') && (
                <Button size="sm" variant="outline" onClick={() => onOpenReservation(itemId)}>
                  <BookmarkCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Reserve
                </Button>
              )}
            </div>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Location-wise availability ({data.locations.length})
              </h3>
              {data.locations.length === 0 ? (
                <p className="rounded-xl border border-border p-4 text-xs text-muted-foreground">
                  No stock balances posted at your accessible locations yet.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="p-2.5 font-medium">Location</th>
                        <th className="p-2.5 text-right font-medium">Physical</th>
                        <th className="p-2.5 text-right font-medium">Reserved</th>
                        <th className="p-2.5 text-right font-medium">Available</th>
                        <th className="p-2.5 text-right font-medium">Restricted / Transit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border tabular-nums">
                      {data.locations.map((loc) => {
                        const restrictedCount =
                          Number(loc.pendingInspection || 0) +
                          Number(loc.quarantined || 0) +
                          Number(loc.damaged || 0);
                        return (
                          <tr key={`${loc.location.id}:${loc.variant?.id || ''}`}>
                            <td className="p-2.5">
                              <div className="font-medium text-foreground">{loc.location.name}</div>
                              {loc.variant?.name && <div className="text-[11px] text-muted-foreground">{loc.variant.name}</div>}
                              {can('inventory.costs.read') && loc.averageUnitCost && (
                                <div className="text-[11px] text-muted-foreground">
                                  Avg cost: {formatMoney(loc.averageUnitCost, loc.currency)}
                                </div>
                              )}
                            </td>
                            <td className="p-2.5 text-right font-medium text-foreground">{formatQty(loc.physical)}</td>
                            <td className="p-2.5 text-right text-warning-ink">{formatQty(loc.reserved)}</td>
                            <td className="p-2.5 text-right font-semibold text-success-ink">{formatQty(loc.available)}</td>
                            <td className="p-2.5 text-right text-muted-foreground">
                              {restrictedCount > 0 ? `${formatQty(String(restrictedCount))} held` : '—'}
                              {Number(loc.incomingInTransit) > 0 ? ` · ${formatQty(loc.incomingInTransit)} in transit` : ''}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {data.reservations.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Active reservations ({data.reservations.length})
                </h3>
                <ul className="divide-y divide-border rounded-xl border border-border text-xs">
                  {data.reservations.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div>
                        <span className="font-mono font-semibold text-foreground">{r.reference}</span>
                        <span className="ml-2 text-muted-foreground">{r.location.name}</span>
                        {r.purpose && <p className="text-[11px] text-muted-foreground">{r.purpose}</p>}
                      </div>
                      <span className="font-semibold tabular-nums text-foreground">
                        {formatQty(r.outstandingQuantity)} {uomCode}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Recent ledger movements ({data.recentMovements.length})
              </h3>
              {data.recentMovements.length === 0 ? (
                <p className="rounded-xl border border-border p-4 text-xs text-muted-foreground">
                  No posted movements for this item yet.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border text-xs">
                  {data.recentMovements.map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => onOpenTransaction(m.transactionId)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-muted/40"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-medium text-foreground">{m.reference}</span>
                            <StatusPill tone={txMeta(m.transactionType).tone}>{txMeta(m.transactionType).label}</StatusPill>
                            <StatusPill tone={stateMeta(m.stockState).tone}>{stateMeta(m.stockState).label}</StatusPill>
                          </div>
                          <p className="mt-0.5 text-muted-foreground">
                            {m.location.name} · {new Date(m.postedAt).toLocaleString()}
                          </p>
                        </div>
                        <span className={cn('font-semibold tabular-nums', Number(m.quantity) < 0 ? 'text-destructive-ink' : 'text-success-ink')}>
                          {Number(m.quantity) > 0 ? `+${formatQty(m.quantity)}` : formatQty(m.quantity)} {m.item.baseUom}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </Dialog>
  );
}
