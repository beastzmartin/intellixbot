'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { History } from 'lucide-react';
import { EmptyState, StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  formatMoney,
  formatQty,
  inventoryOpsApi,
  type StockMovementEntry,
} from '@/lib/api/inventory-ops.api';
import {
  resourcesApi,
  type InventoryItem,
  type ResourceLocation,
} from '@/lib/api/resources.api';
import { MOVEMENT_TYPE_LABEL, extractStockError, stateMeta, txMeta } from './stock-constants';
import { cn } from '@/lib/utils';

export interface StockLedgerAndAuditPanelProps {
  workspaceId: string;
  locations: ResourceLocation[];
  canSeeCosts: boolean;
  onOpenTransaction: (txId: string) => void;
}

export function StockLedgerAndAuditPanel({
  workspaceId,
  locations,
  canSeeCosts,
  onOpenTransaction,
}: StockLedgerAndAuditPanelProps) {
  const [itemsList, setItemsList] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<StockMovementEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [itemId, setItemId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [transactionType, setTransactionType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    resourcesApi
      .listItems(workspaceId, { limit: 200 })
      .then((r) => setItemsList(r.items || []))
      .catch(() => setItemsList([]));
  }, [workspaceId]);

  const fetchMovements = useCallback(
    (cursor?: string) => {
      const seq = ++seqRef.current;
      if (cursor) setLoadingMore(true);
      else setError(null);
      inventoryOpsApi
        .listMovements(workspaceId, {
          itemId: itemId || undefined,
          locationId: locationId || undefined,
          transactionType: transactionType || undefined,
          from: from || undefined,
          to: to || undefined,
          cursor,
          limit: 50,
        })
        .then((res) => {
          if (seq !== seqRef.current) return;
          setMovements((prev) => (cursor && prev ? [...prev, ...res.items] : res.items));
          setNextCursor(res.nextCursor);
        })
        .catch((e) => {
          if (seq !== seqRef.current) return;
          setError(extractStockError(e, 'Ledger could not be loaded.').message);
        })
        .finally(() => seq === seqRef.current && setLoadingMore(false));
    },
    [workspaceId, itemId, locationId, transactionType, from, to],
  );

  useEffect(() => {
    setMovements(null);
    setNextCursor(null);
    fetchMovements();
  }, [fetchMovements]);

  return (
    <div className="space-y-4">
      <section className={cn(premiumCard, 'p-3')}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <select
            aria-label="Filter ledger by item"
            value={itemId}
            onChange={(e) => setItemId(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">All items</option>
            {itemsList.map((i) => (
              <option key={i.id} value={i.id}>{i.name} ({i.itemCode})</option>
            ))}
          </select>

          <select
            aria-label="Filter ledger by location"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">All locations</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>

          <select
            aria-label="Filter ledger by transaction type"
            value={transactionType}
            onChange={(e) => setTransactionType(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">All transaction types</option>
            <option value="OPENING">Opening balance</option>
            <option value="RECEIPT">Receipt</option>
            <option value="ISSUE">Issue</option>
            <option value="ADJUSTMENT">Adjustment / Wastage</option>
            <option value="CONDITION_CHANGE">Condition change</option>
            <option value="RETURN">Return</option>
            <option value="TRANSFER_DISPATCH">Transfer dispatch</option>
            <option value="TRANSFER_RECEIPT">Transfer receipt</option>
            <option value="TRANSFER_RETURN">Transfer return</option>
            <option value="REVERSAL">Reversal</option>
          </select>

          <input
            aria-label="Posted from date"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          />

          <input
            aria-label="Posted to date"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          />
        </div>
      </section>

      <section className={cn(premiumCard, 'overflow-hidden p-0')}>
        {error ? (
          <p role="alert" className="p-6 text-sm text-destructive-ink">{error}</p>
        ) : movements === null ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}
          </div>
        ) : movements.length === 0 ? (
          <EmptyState
            icon={History}
            title="No ledger movements"
            description="Adjust filters or post a stock receipt, issue, or opening balance to begin the immutable ledger."
            className="m-4"
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="p-3 font-medium">Posted / Ref</th>
                    <th className="p-3 font-medium">Item</th>
                    <th className="p-3 font-medium">Location &amp; State</th>
                    <th className="p-3 font-medium">Movement</th>
                    <th className="p-3 text-right font-medium">Quantity</th>
                    {canSeeCosts && <th className="p-3 text-right font-medium">Value</th>}
                    <th className="p-3 font-medium">By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {movements.map((m) => {
                    const neg = Number(m.quantity) < 0;
                    const tMeta = txMeta(m.transactionType);
                    const sMeta = stateMeta(m.stockState);
                    return (
                      <tr
                        key={m.id}
                        className="cursor-pointer transition-colors hover:bg-muted/40"
                        onClick={() => onOpenTransaction(m.transactionId)}
                      >
                        <td className="p-3">
                          <span className="font-mono text-xs font-semibold text-primary-ink">{m.reference}</span>
                          <div className="text-[11px] text-muted-foreground">
                            {new Date(m.postedAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-medium text-foreground">{m.item.name}</div>
                          <div className="text-xs text-muted-foreground">{m.item.itemCode}</div>
                        </td>
                        <td className="p-3">
                          <div className="text-foreground">{m.location.name}</div>
                          <StatusPill tone={sMeta.tone} className="mt-0.5">{sMeta.label}</StatusPill>
                        </td>
                        <td className="p-3">
                          <StatusPill tone={tMeta.tone}>{tMeta.label}</StatusPill>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {MOVEMENT_TYPE_LABEL[m.movementType] || m.movementType}
                            {m.reasonCode ? ` · ${m.reasonCode}` : ''}
                          </div>
                        </td>
                        <td className={cn('p-3 text-right font-semibold tabular-nums', neg ? 'text-destructive-ink' : 'text-success-ink')}>
                          {neg ? formatQty(m.quantity) : `+${formatQty(m.quantity)}`} {m.item.baseUom}
                          {m.enteredQuantity && m.enteredUom && m.enteredUom !== m.item.baseUom && (
                            <div className="text-[11px] font-normal text-muted-foreground">
                              {formatQty(m.enteredQuantity)} {m.enteredUom}
                            </div>
                          )}
                        </td>
                        {canSeeCosts && (
                          <td className="p-3 text-right tabular-nums text-muted-foreground">
                            {m.extendedCost ? formatMoney(m.extendedCost, m.currency) : '—'}
                          </td>
                        )}
                        <td className="p-3 text-xs text-muted-foreground">{m.actor?.name || 'System'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {nextCursor && (
              <div className="flex justify-center border-t border-border p-3">
                <Button
                  variant="outline"
                  size="sm"
                  loading={loadingMore}
                  onClick={() => fetchMovements(nextCursor)}
                >
                  Load older movements
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
