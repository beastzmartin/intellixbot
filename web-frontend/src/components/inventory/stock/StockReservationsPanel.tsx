'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkCheck, Plus } from 'lucide-react';
import { EmptyState, StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  StockCommandKeyManager,
  formatQty,
  inventoryOpsApi,
  type StockReservation,
} from '@/lib/api/inventory-ops.api';
import {
  resourcesApi,
  type InventoryItem,
  type ResourceLocation,
  type UnitOfMeasure,
} from '@/lib/api/resources.api';
import {
  RESERVATION_STATUS_META,
  extractStockError,
  validatePositiveDecimalInput,
} from './stock-constants';
import { cn } from '@/lib/utils';

const rsvMeta = (status: string) =>
  RESERVATION_STATUS_META[status] || { label: status.replace(/_/g, ' ').toLowerCase(), tone: 'neutral' as const };

export interface StockReservationsPanelProps {
  workspaceId: string;
  locations: ResourceLocation[];
  can: (perm: string) => boolean;
  initialReservationId?: string | null;
  openNew?: boolean;
  initialItemId?: string;
  initialLocationId?: string;
  onChanged: () => void;
  onFulfilReservation: (r: StockReservation) => void;
}

export function StockReservationsPanel({
  workspaceId,
  locations,
  can,
  initialReservationId,
  openNew,
  initialItemId,
  initialLocationId,
  onChanged,
  onFulfilReservation,
}: StockReservationsPanelProps) {
  const [items, setItems] = useState<StockReservation[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('OPEN');
  const [locationFilter, setLocationFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(Boolean(openNew));
  const [releasing, setReleasing] = useState<StockReservation | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (openNew) setCreating(true);
  }, [openNew]);

  const load = useCallback(() => {
    const seq = ++seqRef.current;
    setError(null);
    inventoryOpsApi
      .listReservations(workspaceId, {
        status: statusFilter || undefined,
        locationId: locationFilter || undefined,
      })
      .then((res) => {
        if (seq !== seqRef.current) return;
        setItems(res.items);
        if (initialReservationId && !releasing) {
          const found = res.items.find((x) => x.id === initialReservationId);
          if (found) setReleasing(found);
        }
      })
      .catch((e) => seq === seqRef.current && setError(extractStockError(e, 'Reservations could not be loaded.').message));
  }, [workspaceId, statusFilter, locationFilter, initialReservationId, releasing]);

  useEffect(() => {
    setItems(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, statusFilter, locationFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Reservation status filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="OPEN">Active holds</option>
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="PARTIALLY_FULFILLED">Partly fulfilled</option>
            <option value="FULFILLED">Fulfilled</option>
            <option value="RELEASED">Released</option>
            <option value="EXPIRED">Expired</option>
          </select>
          <select
            aria-label="Reservation location filter"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">All locations</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        {can('inventory.reservations.manage') && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden /> New reservation
          </Button>
        )}
      </div>

      <section className={cn(premiumCard, 'overflow-hidden p-0')}>
        {error ? (
          <p role="alert" className="p-6 text-sm text-destructive-ink">{error}</p>
        ) : items === null ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={BookmarkCheck}
            title="No reservations found"
            description="Reservations allocate available stock without moving physical balances."
            className="m-4"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="p-3 font-medium">Reference / Item</th>
                  <th className="p-3 font-medium">Location</th>
                  <th className="p-3 text-right font-medium">Reserved</th>
                  <th className="p-3 text-right font-medium">Fulfilled</th>
                  <th className="p-3 text-right font-medium">Outstanding</th>
                  <th className="p-3 font-medium">Status</th>
                  <th className="p-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((r) => {
                  const open = ['ACTIVE', 'PARTIALLY_FULFILLED'].includes(r.status) && !r.expiredPendingRelease;
                  const meta = rsvMeta(r.expiredPendingRelease ? 'EXPIRED' : r.status);
                  return (
                    <tr key={r.id}>
                      <td className="p-3">
                        <div className="font-mono text-xs font-semibold text-foreground">{r.reference}</div>
                        <div className="font-medium text-foreground">{r.item.name} ({r.item.itemCode})</div>
                        {(r.purpose || r.externalReference) && (
                          <div className="text-xs text-muted-foreground">
                            {[r.purpose, r.externalReference].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="p-3 text-foreground">{r.location.name}</td>
                      <td className="p-3 text-right tabular-nums">{formatQty(r.quantity)} {r.item.baseUom}</td>
                      <td className="p-3 text-right tabular-nums">{formatQty(r.fulfilledQuantity)}</td>
                      <td className="p-3 text-right font-semibold tabular-nums text-warning-ink">{formatQty(r.outstandingQuantity)}</td>
                      <td className="p-3">
                        <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                        {r.expiresAt && (
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            Exp: {new Date(r.expiresAt).toLocaleString()}
                          </div>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        {open && (
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {can('inventory.stock.issue') && (
                              <Button size="sm" variant="outline" onClick={() => onFulfilReservation(r)}>
                                Issue
                              </Button>
                            )}
                            {can('inventory.reservations.manage') && (
                              <Button size="sm" variant="ghost" onClick={() => setReleasing(r)}>
                                Release
                              </Button>
                            )}
                          </div>
                        )}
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
        <CreateReservationDialog
          workspaceId={workspaceId}
          locations={locations}
          initialItemId={initialItemId}
          initialLocationId={initialLocationId}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            load();
            onChanged();
          }}
        />
      )}

      {releasing && (
        <ReleaseReservationDialog
          workspaceId={workspaceId}
          reservation={releasing}
          onClose={() => setReleasing(null)}
          onReleased={() => {
            setReleasing(null);
            load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function CreateReservationDialog({
  workspaceId,
  locations,
  initialItemId,
  initialLocationId,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  locations: ResourceLocation[];
  initialItemId?: string;
  initialLocationId?: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [uoms, setUoms] = useState<UnitOfMeasure[]>([]);
  const [locationId, setLocationId] = useState(initialLocationId || locations[0]?.id || '');
  const [itemId, setItemId] = useState(initialItemId || '');
  const [uomId, setUomId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [purpose, setPurpose] = useState('');
  const [externalReference, setExternalReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(new StockCommandKeyManager('rsv-new'));
  const inFlightRef = useRef(false);

  useEffect(() => {
    Promise.all([
      resourcesApi.listItems(workspaceId, { status: 'ACTIVE', limit: 200 }),
      resourcesApi.listUoms(workspaceId),
    ])
      .then(([iRes, uRes]) => {
        setItems((iRes.items || []).filter((i) => i.classification !== 'SERVICE' && i.classification !== 'NON_STOCKABLE'));
        setUoms(uRes.uoms || []);
      })
      .catch(() => setError('Could not load inventory master data.'));
  }, [workspaceId]);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const uomMap = useMemo(() => new Map(uoms.map((u) => [u.id, u])), [uoms]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setError(null);
    if (!locationId || !itemId) {
      setError('Select a location and item.');
      return;
    }
    const item = itemMap.get(itemId);
    const uom = uomMap.get(uomId || item?.baseUomId || '');
    const qtyErr = validatePositiveDecimalInput(quantity, { maxDecimals: uom?.decimalPrecision });
    if (qtyErr) {
      setError(qtyErr);
      return;
    }
    let isoExpiry: string | undefined;
    if (expiresAt) {
      const parsed = new Date(expiresAt);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setError('Expiry date/time must be in the future.');
        return;
      }
      isoExpiry = parsed.toISOString();
    }

    const body = {
      locationId,
      itemId,
      quantity: quantity.trim(),
      uomId: uomId || undefined,
      expiresAt: isoExpiry,
      purpose: purpose.trim() || undefined,
      externalReference: externalReference.trim() || undefined,
    };
    const idempotencyKey = keyRef.current.keyFor(body);
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      await inventoryOpsApi.createReservation(workspaceId, { idempotencyKey, ...body });
      keyRef.current.onSuccess();
      onCreated();
    } catch (err) {
      keyRef.current.onError(err);
      setError(extractStockError(err, 'Reservation failed.').message);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} variant="center" title="Reserve available stock" className="max-w-lg">
      <form onSubmit={submit} className="space-y-3 p-5">
        <div>
          <label htmlFor="rsv-loc" className="mb-1 block text-xs font-medium text-muted-foreground">Location *</label>
          <select id="rsv-loc" value={locationId} onChange={(e) => setLocationId(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="rsv-item" className="mb-1 block text-xs font-medium text-muted-foreground">Item *</label>
          <select
            id="rsv-item"
            value={itemId}
            onChange={(e) => {
              setItemId(e.target.value);
              setUomId(itemMap.get(e.target.value)?.baseUomId || '');
            }}
            className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">Select item…</option>
            {items.map((it) => <option key={it.id} value={it.id}>{it.name} ({it.itemCode})</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Quantity *" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0" required />
          <div>
            <label htmlFor="rsv-uom" className="mb-1 block text-xs font-medium text-muted-foreground">Unit</label>
            <select id="rsv-uom" value={uomId || itemMap.get(itemId)?.baseUomId || ''} onChange={(e) => setUomId(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
              {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
            </select>
          </div>
        </div>
        <Input label="Expires at (optional)" type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
        <Input label="Purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Work order / project allocation" />
        <Input label="External reference" value={externalReference} onChange={(e) => setExternalReference(e.target.value)} />
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-sm text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting} disabled={submitting}>Reserve stock</Button>
        </div>
      </form>
    </Dialog>
  );
}

function ReleaseReservationDialog({
  workspaceId,
  reservation,
  onClose,
  onReleased,
}: {
  workspaceId: string;
  reservation: StockReservation;
  onClose: () => void;
  onReleased: () => void;
}) {
  const [quantity, setQuantity] = useState(reservation.outstandingQuantity);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(new StockCommandKeyManager('rsv-rel'));
  const inFlightRef = useRef(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setError(null);
    const trimmed = quantity.trim();
    if (trimmed) {
      const errMsg = validatePositiveDecimalInput(trimmed, { label: 'Release quantity' });
      if (errMsg) {
        setError(errMsg);
        return;
      }
      if (Number(trimmed) > Number(reservation.outstandingQuantity)) {
        setError(`Cannot release more than the outstanding ${formatQty(reservation.outstandingQuantity)} ${reservation.item.baseUom}.`);
        return;
      }
    }
    const body = { quantity: trimmed || undefined, reason: reason.trim() || undefined };
    const idempotencyKey = keyRef.current.keyFor({ id: reservation.id, ...body });
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      await inventoryOpsApi.releaseReservation(workspaceId, reservation.id, { idempotencyKey, ...body });
      keyRef.current.onSuccess();
      onReleased();
    } catch (err) {
      keyRef.current.onError(err);
      setError(extractStockError(err, 'Release failed.').message);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} variant="center" title={`Release ${reservation.reference}`} className="max-w-md">
      <form onSubmit={submit} className="space-y-3 p-5">
        <p className="text-xs text-muted-foreground">
          Releasing frees allocated stock back into Available at {reservation.location.name}. Outstanding: {formatQty(reservation.outstandingQuantity)} {reservation.item.baseUom}.
        </p>
        <Input label="Quantity to release (leave full for complete release)" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        <Input label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional release note" />
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting} disabled={submitting}>Confirm release</Button>
        </div>
      </form>
    </Dialog>
  );
}
