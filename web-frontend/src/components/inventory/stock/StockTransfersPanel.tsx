'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react';
import { EmptyState, StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  StockCommandKeyManager,
  formatQty,
  inventoryOpsApi,
  type PlaceableStockState,
  type StockTransferDetail,
  type StockTransferSummary,
} from '@/lib/api/inventory-ops.api';
import {
  resourcesApi,
  type InventoryItem,
  type ResourceLocation,
  type UnitOfMeasure,
} from '@/lib/api/resources.api';
import {
  PLACEABLE_STATE_OPTIONS,
  TRANSFER_STATUS_META,
  extractStockError,
  filterValidTransferLocations,
  validatePositiveDecimalInput,
} from './stock-constants';
import { cn } from '@/lib/utils';

const transferMeta = (status: string) =>
  TRANSFER_STATUS_META[status] || { label: status.replace(/_/g, ' ').toLowerCase(), tone: 'neutral' as const };

export interface StockTransfersPanelProps {
  workspaceId: string;
  locations: ResourceLocation[];
  can: (perm: string) => boolean;
  initialTransferId?: string | null;
  openNew?: boolean;
  initialItemId?: string;
  initialSourceLocationId?: string;
  onChanged: () => void;
  onOpenTransaction: (txId: string) => void;
}

export function StockTransfersPanel({
  workspaceId,
  locations,
  can,
  initialTransferId,
  openNew,
  initialItemId,
  initialSourceLocationId,
  onChanged,
  onOpenTransaction,
}: StockTransfersPanelProps) {
  const [transfers, setTransfers] = useState<StockTransferSummary[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('OPEN');
  const [locationFilter, setLocationFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(initialTransferId || null);
  const [creating, setCreating] = useState(Boolean(openNew));
  const seqRef = useRef(0);

  useEffect(() => {
    if (initialTransferId) setActiveId(initialTransferId);
  }, [initialTransferId]);

  useEffect(() => {
    if (openNew) setCreating(true);
  }, [openNew]);

  const load = useCallback(() => {
    const seq = ++seqRef.current;
    setError(null);
    inventoryOpsApi
      .listTransfers(workspaceId, {
        status: statusFilter || undefined,
        locationId: locationFilter || undefined,
      })
      .then((res) => seq === seqRef.current && setTransfers(res.items))
      .catch((e) => seq === seqRef.current && setError(extractStockError(e, 'Transfers could not be loaded.').message));
  }, [workspaceId, statusFilter, locationFilter]);

  useEffect(() => {
    setTransfers(null);
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Transfer status filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="OPEN">Open transfers</option>
            <option value="">All statuses</option>
            <option value="READY">Ready to dispatch</option>
            <option value="DISPATCHED">Dispatched</option>
            <option value="PARTIALLY_RECEIVED">Partly received</option>
            <option value="RECEIVED">Received</option>
            <option value="CLOSED">Closed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
          <select
            aria-label="Transfer location filter"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">All stock locations</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        </div>
        {can('inventory.transfers.create') && (
          <Button onClick={() => setCreating(true)} disabled={locations.length < 2}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden /> New transfer
          </Button>
        )}
      </div>

      {locations.length < 2 && (
        <p className="rounded-xl border border-warning/25 bg-warning/10 p-3 text-xs text-warning-ink">
          At least two active stock-holding locations are needed to create an inter-location transfer.
        </p>
      )}

      <section className={cn(premiumCard, 'overflow-hidden p-0')}>
        {error ? (
          <p role="alert" className="p-6 text-sm text-destructive-ink">{error}</p>
        ) : transfers === null ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
          </div>
        ) : transfers.length === 0 ? (
          <EmptyState
            icon={ArrowLeftRight}
            title="No inter-location transfers"
            description={statusFilter === 'OPEN' ? 'No active or in-transit transfers found.' : 'Create a transfer to move stock safely via IN_TRANSIT balances.'}
            className="m-4"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="p-3 font-medium">Reference</th>
                  <th className="p-3 font-medium">Route</th>
                  <th className="p-3 text-right font-medium">Requested</th>
                  <th className="p-3 text-right font-medium">Dispatched</th>
                  <th className="p-3 text-right font-medium">In transit</th>
                  <th className="p-3 text-right font-medium">Received</th>
                  <th className="p-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {transfers.map((t) => {
                  const meta = transferMeta(t.status);
                  return (
                    <tr
                      key={t.id}
                      className="cursor-pointer transition-colors hover:bg-muted/40"
                      onClick={() => setActiveId(t.id)}
                    >
                      <td className="p-3">
                        <span className="font-mono font-medium text-foreground">{t.reference}</span>
                        <div className="text-xs text-muted-foreground">
                          {t.lineCount} {t.lineCount === 1 ? 'line' : 'lines'} · {new Date(t.createdAt).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="p-3 text-foreground">
                        {t.source.name} → {t.destination.name}
                      </td>
                      <td className="p-3 text-right tabular-nums">{formatQty(t.requested)}</td>
                      <td className="p-3 text-right tabular-nums">{formatQty(t.dispatched)}</td>
                      <td className="p-3 text-right tabular-nums text-info-ink">{formatQty(t.inTransit)}</td>
                      <td className="p-3 text-right tabular-nums text-success-ink">{formatQty(t.received)}</td>
                      <td className="p-3">
                        <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {creating && (
        <CreateTransferDialog
          workspaceId={workspaceId}
          locations={locations}
          initialItemId={initialItemId}
          initialSourceLocationId={initialSourceLocationId}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            load();
            onChanged();
            setActiveId(created.id);
          }}
        />
      )}

      {activeId && (
        <TransferDetailDrawer
          workspaceId={workspaceId}
          transferId={activeId}
          can={can}
          onClose={() => setActiveId(null)}
          onChanged={() => {
            load();
            onChanged();
          }}
          onOpenTransaction={onOpenTransaction}
        />
      )}
    </div>
  );
}

function CreateTransferDialog({
  workspaceId,
  locations,
  initialItemId,
  initialSourceLocationId,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  locations: ResourceLocation[];
  initialItemId?: string;
  initialSourceLocationId?: string;
  onClose: () => void;
  onCreated: (t: StockTransferDetail) => void;
}) {
  const validSources = useMemo(() => filterValidTransferLocations(locations), [locations]);
  const [sourceLocationId, setSourceLocationId] = useState(
    initialSourceLocationId || validSources[0]?.id || '',
  );
  const validDestinations = useMemo(
    () => filterValidTransferLocations(locations, sourceLocationId),
    [locations, sourceLocationId],
  );
  const [destinationLocationId, setDestinationLocationId] = useState('');

  useEffect(() => {
    if (!validDestinations.some((l) => l.id === destinationLocationId)) {
      setDestinationLocationId(validDestinations[0]?.id || '');
    }
  }, [validDestinations, destinationLocationId]);

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [uoms, setUoms] = useState<UnitOfMeasure[]>([]);
  const [requestedDate, setRequestedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expectedArrivalDate, setExpectedArrivalDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ key: string; itemId: string; quantity: string; uomId: string }>>([
    { key: '1', itemId: initialItemId || '', quantity: '', uomId: '' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(new StockCommandKeyManager('trf-create'));
  const inFlightRef = useRef(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      resourcesApi.listItems(workspaceId, { status: 'ACTIVE', limit: 200 }),
      resourcesApi.listUoms(workspaceId),
    ])
      .then(([itRes, uRes]) => {
        if (!alive) return;
        setItems(
          (itRes.items || []).filter(
            (i) => i.classification === 'STOCKABLE' || i.classification === 'CONSUMABLE' || i.classification === 'ASSET_TYPE',
          ),
        );
        setUoms(uRes.uoms || []);
      })
      .catch(() => alive && setError('Unable to load inventory catalog.'));
    return () => {
      alive = false;
    };
  }, [workspaceId]);

  const uomMap = useMemo(() => new Map(uoms.map((u) => [u.id, u])), [uoms]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setError(null);
    if (!sourceLocationId || !destinationLocationId) {
      setError('Select both source and destination locations.');
      return;
    }
    if (sourceLocationId === destinationLocationId) {
      setError('Source and destination locations must be different.');
      return;
    }
    if (expectedArrivalDate && requestedDate && expectedArrivalDate < requestedDate) {
      setError('Expected arrival date cannot be earlier than the requested date.');
      return;
    }
    const seen = new Set<string>();
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.itemId) {
        setError(`Select an item on line ${i + 1}.`);
        return;
      }
      if (seen.has(l.itemId)) {
        setError('Each item can appear only once per transfer.');
        return;
      }
      seen.add(l.itemId);
      const it = itemMap.get(l.itemId);
      const uom = uomMap.get(l.uomId || it?.baseUomId || '');
      const qtyErr = validatePositiveDecimalInput(l.quantity, {
        maxDecimals: uom?.decimalPrecision,
        label: `Line ${i + 1} quantity`,
      });
      if (qtyErr) {
        setError(qtyErr);
        return;
      }
    }

    const body = {
      sourceLocationId,
      destinationLocationId,
      requestedDate: requestedDate || undefined,
      expectedArrivalDate: expectedArrivalDate || undefined,
      notes: notes.trim() || undefined,
      lines: lines.map((l) => ({
        itemId: l.itemId,
        quantity: l.quantity.trim(),
        uomId: l.uomId || undefined,
      })),
    };
    const idempotencyKey = keyRef.current.keyFor(body);
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const created = await inventoryOpsApi.createTransfer(workspaceId, { idempotencyKey, ...body });
      keyRef.current.onSuccess();
      onCreated(created);
    } catch (err) {
      keyRef.current.onError(err);
      setError(extractStockError(err, 'Transfer could not be created.').message);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="center"
      title="New inter-location transfer"
      description="Transfers conserve quantities and carrying cost while stock is in transit between locations."
      className="max-w-2xl"
    >
      <form onSubmit={submit} className="space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="trf-src" className="mb-1 block text-xs font-medium text-muted-foreground">
              Source location *
            </label>
            <select
              id="trf-src"
              value={sourceLocationId}
              onChange={(e) => setSourceLocationId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
            >
              {validSources.map((l) => (
                <option key={l.id} value={l.id}>{l.name} ({l.code})</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="trf-dest" className="mb-1 block text-xs font-medium text-muted-foreground">
              Destination location *
            </label>
            <select
              id="trf-dest"
              value={destinationLocationId}
              onChange={(e) => setDestinationLocationId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
            >
              {validDestinations.map((l) => (
                <option key={l.id} value={l.id}>{l.name} ({l.code})</option>
              ))}
            </select>
          </div>
          <Input label="Requested date" type="date" value={requestedDate} onChange={(e) => setRequestedDate(e.target.value)} />
          <Input label="Expected arrival date" type="date" value={expectedArrivalDate} onChange={(e) => setExpectedArrivalDate(e.target.value)} />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Items to transfer</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLines((prev) => [...prev, { key: String(Date.now()), itemId: '', quantity: '', uomId: '' }])}
            >
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Add item
            </Button>
          </div>
          {lines.map((l, idx) => {
            const it = itemMap.get(l.itemId);
            return (
              <div key={l.key} className="grid gap-2 rounded-xl border border-border p-2.5 sm:grid-cols-[1.6fr_0.9fr_0.8fr_auto]">
                <select
                  aria-label={`Transfer line ${idx + 1} item`}
                  value={l.itemId}
                  onChange={(e) => {
                    const nextIt = itemMap.get(e.target.value);
                    setLines((prev) =>
                      prev.map((row, j) => (j === idx ? { ...row, itemId: e.target.value, uomId: nextIt?.baseUomId || '' } : row)),
                    );
                  }}
                  className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm"
                >
                  <option value="">Select item…</option>
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>{item.name} ({item.itemCode})</option>
                  ))}
                </select>
                <input
                  aria-label={`Transfer line ${idx + 1} quantity`}
                  type="text"
                  inputMode="decimal"
                  placeholder="Qty"
                  value={l.quantity}
                  onChange={(e) =>
                    setLines((prev) => prev.map((row, j) => (j === idx ? { ...row, quantity: e.target.value } : row)))
                  }
                  className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm tabular-nums"
                />
                <select
                  aria-label={`Transfer line ${idx + 1} unit`}
                  value={l.uomId || it?.baseUomId || ''}
                  onChange={(e) =>
                    setLines((prev) => prev.map((row, j) => (j === idx ? { ...row, uomId: e.target.value } : row)))
                  }
                  className="h-9 rounded-lg border border-border bg-background px-2 text-sm"
                >
                  {uoms.map((u) => (
                    <option key={u.id} value={u.id}>{u.code}</option>
                  ))}
                </select>
                {lines.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setLines((prev) => prev.filter((_, j) => j !== idx))}
                    aria-label={`Remove line ${idx + 1}`}
                  >
                    <Trash2 className="h-4 w-4 text-destructive-ink" aria-hidden />
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        <Input label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional transfer notes" />

        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive-ink">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting} disabled={submitting}>Create transfer</Button>
        </div>
      </form>
    </Dialog>
  );
}

function TransferDetailDrawer({
  workspaceId,
  transferId,
  can,
  onClose,
  onChanged,
  onOpenTransaction,
}: {
  workspaceId: string;
  transferId: string;
  can: (perm: string) => boolean;
  onClose: () => void;
  onChanged: () => void;
  onOpenTransaction: (txId: string) => void;
}) {
  const [tr, setTr] = useState<StockTransferDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [leg, setLeg] = useState<'none' | 'DISPATCH' | 'RECEIVE' | 'RETURN' | 'CANCEL'>('none');
  const [lineQty, setLineQty] = useState<Record<string, string>>({});
  const [targetState, setTargetState] = useState<PlaceableStockState>('AVAILABLE');
  const [actionNotes, setActionNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const keyRef = useRef(new StockCommandKeyManager('trf-leg'));
  const inFlightRef = useRef(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    inventoryOpsApi
      .getTransfer(workspaceId, transferId)
      .then((res) => setTr(res))
      .catch((e) => setError(extractStockError(e, 'Transfer could not be loaded.').message))
      .finally(() => setLoading(false));
  }, [workspaceId, transferId]);

  useEffect(load, [load]);

  const openLeg = (next: 'DISPATCH' | 'RECEIVE' | 'RETURN' | 'CANCEL') => {
    if (!tr) return;
    setActionError(null);
    setActionNotes('');
    const prefill: Record<string, string> = {};
    for (const l of tr.lines) {
      prefill[l.id] = next === 'DISPATCH' ? l.undispatched : l.inTransit;
    }
    setLineQty(prefill);
    keyRef.current = new StockCommandKeyManager(`trf-${next.toLowerCase()}`);
    setLeg(next);
  };

  const executeLeg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || !tr || leg === 'none') return;
    setActionError(null);

    if (leg === 'CANCEL') {
      inFlightRef.current = true;
      setSubmitting(true);
      try {
        const updated = await inventoryOpsApi.cancelTransfer(workspaceId, tr.id, {
          expectedVersion: tr.version,
          reason: actionNotes.trim() || undefined,
        });
        setTr(updated);
        setLeg('none');
        onChanged();
      } catch (err) {
        setActionError(extractStockError(err, 'Unable to cancel transfer.').message);
      } finally {
        inFlightRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    const planned: Array<{ lineId: string; quantity: string }> = [];
    for (const l of tr.lines) {
      const raw = (lineQty[l.id] || '').trim();
      if (!raw || raw === '0') continue;
      const errMsg = validatePositiveDecimalInput(raw, { label: `Qty for ${l.item.name}` });
      if (errMsg) {
        setActionError(errMsg);
        return;
      }
      const cap = Number(leg === 'DISPATCH' ? l.undispatched : l.inTransit);
      if (Number(raw) > cap) {
        setActionError(
          `Quantity for ${l.item.name} exceeds ${leg === 'DISPATCH' ? 'remaining to dispatch' : 'in-transit balance'} (${cap}).`,
        );
        return;
      }
      planned.push({ lineId: l.id, quantity: raw });
    }
    if (planned.length === 0) {
      setActionError('Enter a positive quantity for at least one line.');
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    const bodyBase = {
      lines: planned,
      notes: actionNotes.trim() || undefined,
      ...(leg === 'RECEIVE' ? { targetState } : {}),
    };
    const idempotencyKey = keyRef.current.keyFor({ id: tr.id, leg, ...bodyBase });
    try {
      const res =
        leg === 'DISPATCH'
          ? await inventoryOpsApi.dispatchTransfer(workspaceId, tr.id, { idempotencyKey, ...bodyBase })
          : leg === 'RECEIVE'
            ? await inventoryOpsApi.receiveTransfer(workspaceId, tr.id, { idempotencyKey, ...bodyBase })
            : await inventoryOpsApi.returnTransferToSource(workspaceId, tr.id, { idempotencyKey, ...bodyBase });
      keyRef.current.onSuccess();
      setTr(res.transfer);
      setLeg('none');
      onChanged();
    } catch (err) {
      keyRef.current.onError(err);
      setActionError(extractStockError(err, 'Transfer step failed.').message);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const canDispatch = Boolean(tr && tr.status !== 'CANCELLED' && tr.status !== 'CLOSED' && tr.lines.some((l) => Number(l.undispatched) > 0) && can('inventory.transfers.dispatch'));
  const hasInTransit = Boolean(tr && tr.lines.some((l) => Number(l.inTransit) > 0));
  const canReceive = Boolean(tr && tr.status !== 'CANCELLED' && tr.status !== 'CLOSED' && hasInTransit && can('inventory.transfers.receive'));
  const canReturn = Boolean(tr && tr.status !== 'CANCELLED' && tr.status !== 'CLOSED' && hasInTransit && can('inventory.transfers.dispatch'));
  const canCancel = Boolean(tr && !['CANCELLED', 'CLOSED', 'RECEIVED'].includes(tr.status) && !hasInTransit && can('inventory.transfers.create'));

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="side"
      title={tr ? `Transfer ${tr.reference}` : 'Transfer detail'}
      description={tr ? `${tr.source.name} → ${tr.destination.name}` : undefined}
    >
      <div className="space-y-5 p-5">
        {loading ? (
          <Skeleton className="h-44 rounded-xl" />
        ) : error || !tr ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive-ink">{error || 'Transfer not found.'}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone={transferMeta(tr.status).tone}>{transferMeta(tr.status).label}</StatusPill>
              <span className="text-xs text-muted-foreground">v{tr.version}</span>
            </div>

            {tr.notes && <p className="rounded-xl border border-border bg-background/60 p-3 text-xs text-muted-foreground">{tr.notes}</p>}

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Lines</h3>
              <ul className="divide-y divide-border rounded-xl border border-border text-xs">
                {tr.lines.map((l) => (
                  <li key={l.id} className="space-y-1 p-3">
                    <div className="flex items-center justify-between font-medium text-foreground">
                      <span>{l.item.name} ({l.item.itemCode})</span>
                      <span className="tabular-nums">Req: {formatQty(l.requestedQuantity)} {l.item.baseUom}</span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-muted-foreground tabular-nums">
                      <span>Dispatched: {formatQty(l.dispatchedQuantity)}</span>
                      <span className="text-info-ink">In transit: {formatQty(l.inTransit)}</span>
                      <span className="text-success-ink">Received: {formatQty(l.receivedQuantity)}</span>
                      <span>Returned: {formatQty(l.returnedQuantity)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {leg === 'none' && (canDispatch || canReceive || canReturn || canCancel) && (
              <div className="flex flex-wrap gap-2">
                {canDispatch && <Button size="sm" onClick={() => openLeg('DISPATCH')}>Dispatch</Button>}
                {canReceive && <Button size="sm" onClick={() => openLeg('RECEIVE')}>Receive</Button>}
                {canReturn && <Button size="sm" variant="outline" onClick={() => openLeg('RETURN')}>Return to source</Button>}
                {canCancel && <Button size="sm" variant="destructive" onClick={() => openLeg('CANCEL')}>Cancel transfer</Button>}
              </div>
            )}

            {leg !== 'none' && (
              <form onSubmit={executeLeg} className={cn(premiumCard, 'space-y-3 p-4')}>
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-foreground">
                    {leg === 'DISPATCH' ? 'Dispatch stock' : leg === 'RECEIVE' ? 'Receive stock' : leg === 'RETURN' ? 'Return in-transit stock' : 'Cancel / close transfer'}
                  </h4>
                  <button type="button" onClick={() => setLeg('none')} className="text-xs text-muted-foreground hover:text-foreground">Cancel</button>
                </div>
                {leg !== 'CANCEL' && (
                  <div className="space-y-2">
                    {tr.lines.map((l) => {
                      const max = leg === 'DISPATCH' ? l.undispatched : l.inTransit;
                      if (Number(max) <= 0) return null;
                      return (
                        <div key={l.id} className="grid grid-cols-[1fr_110px] items-center gap-2 rounded-lg border border-border p-2">
                          <div className="text-xs">
                            <p className="font-medium text-foreground">{l.item.name}</p>
                            <p className="text-muted-foreground">Max: {formatQty(max)} {l.item.baseUom}</p>
                          </div>
                          <Input
                            aria-label={`${leg} qty for ${l.item.name}`}
                            value={lineQty[l.id] || ''}
                            onChange={(e) => setLineQty((prev) => ({ ...prev, [l.id]: e.target.value }))}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                {leg === 'RECEIVE' && (
                  <div>
                    <label htmlFor="trf-rx-state" className="mb-1 block text-xs font-medium text-muted-foreground">Destination condition state</label>
                    <select
                      id="trf-rx-state"
                      value={targetState}
                      onChange={(e) => setTargetState(e.target.value as PlaceableStockState)}
                      className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                    >
                      {PLACEABLE_STATE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                )}
                <Input label="Notes" value={actionNotes} onChange={(e) => setActionNotes(e.target.value)} placeholder="Optional note" />
                {actionError && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive-ink">{actionError}</p>}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setLeg('none')}>Cancel</Button>
                  <Button type="submit" size="sm" variant={leg === 'CANCEL' ? 'destructive' : 'primary'} loading={submitting} disabled={submitting}>
                    Confirm
                  </Button>
                </div>
              </form>
            )}

            {tr.timeline.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Transfer transactions</h3>
                <ul className="divide-y divide-border rounded-xl border border-border text-xs">
                  {tr.timeline.map((ev) => (
                    <li key={ev.id}>
                      <button
                        type="button"
                        onClick={() => onOpenTransaction(ev.id)}
                        className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-muted/40"
                      >
                        <span className="font-mono font-medium text-primary-ink">{ev.reference}</span>
                        <span className="text-muted-foreground">{ev.transactionType.replace(/_/g, ' ')} · {new Date(ev.postedAt).toLocaleString()}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
