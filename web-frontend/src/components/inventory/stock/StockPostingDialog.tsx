'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import {
  ADJUSTMENT_REASONS,
  ISSUE_REASONS,
  RECEIPT_REASONS,
  StockCommandKeyManager,
  formatQty,
  inventoryOpsApi,
  type AdjustmentReasonCode,
  type IssueReasonCode,
  type PlaceableStockState,
  type ReceiptReasonCode,
  type StockReservation,
  type StockTransactionDetail,
} from '@/lib/api/inventory-ops.api';
import {
  resourcesApi,
  type InventoryItem,
  type ResourceLocation,
  type UnitOfMeasure,
} from '@/lib/api/resources.api';
import {
  ADJUSTMENT_REASON_LABELS,
  ISSUE_REASON_LABELS,
  PLACEABLE_STATE_OPTIONS,
  RECEIPT_REASON_LABELS,
  extractStockError,
  validatePositiveDecimalInput,
} from './stock-constants';

export type StockOperationKind = 'opening' | 'receipt' | 'issue' | 'adjustment' | 'condition';

interface DraftLine {
  key: string;
  itemId: string;
  variantId: string;
  uomId: string;
  quantity: string;
  unitCost: string;
  zeroCostConfirmed: boolean;
}

const makeLine = (itemId = '', uomId = ''): DraftLine => ({
  key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  itemId,
  variantId: '',
  uomId,
  quantity: '',
  unitCost: '',
  zeroCostConfirmed: false,
});

export interface StockPostingDialogProps {
  workspaceId: string;
  kind: StockOperationKind;
  locations: ResourceLocation[];
  canReleaseRestricted?: boolean;
  canSeeCosts?: boolean;
  initialItemId?: string;
  initialLocationId?: string;
  reservation?: StockReservation | null;
  onClose: () => void;
  onPosted: (tx: StockTransactionDetail) => void;
}

export function StockPostingDialog({
  workspaceId,
  kind,
  locations,
  canReleaseRestricted = false,
  canSeeCosts = true,
  initialItemId,
  initialLocationId,
  reservation,
  onClose,
  onPosted,
}: StockPostingDialogProps) {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [itemDetails, setItemDetails] = useState<Record<string, InventoryItem>>({});
  const [uoms, setUoms] = useState<UnitOfMeasure[]>([]);
  const [masterError, setMasterError] = useState<string | null>(null);

  const [locationId, setLocationId] = useState(
    reservation?.location.id || initialLocationId || locations[0]?.id || '',
  );
  const [effectiveDate, setEffectiveDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [receiptReason, setReceiptReason] = useState<ReceiptReasonCode>('MANUAL_RECEIPT');
  const [issueReason, setIssueReason] = useState<IssueReasonCode>('OPERATIONAL_USE');
  const [adjDirection, setAdjDirection] = useState<'INCREASE' | 'DECREASE'>('DECREASE');
  const [adjReason, setAdjReason] = useState<AdjustmentReasonCode>('COUNT_DISCREPANCY');
  const [targetState, setTargetState] = useState<PlaceableStockState>('AVAILABLE');
  const [fromState, setFromState] = useState<PlaceableStockState>('PENDING_INSPECTION');
  const [toState, setToState] = useState<PlaceableStockState>('AVAILABLE');
  const [externalRef, setExternalRef] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    {
      ...makeLine(reservation?.item.id || initialItemId || ''),
      variantId: reservation?.variantId || '',
      quantity: reservation ? reservation.outstandingQuantity : '',
    },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [errorStockDetail, setErrorStockDetail] = useState<Record<string, string> | null>(null);
  const inFlightRef = useRef(false);
  const keyMgrRef = useRef(new StockCommandKeyManager(`stock-${kind}`));

  useEffect(() => {
    keyMgrRef.current = new StockCommandKeyManager(`stock-${kind}`);
  }, [kind]);

  useEffect(() => {
    let alive = true;
    setMasterError(null);
    Promise.all([
      resourcesApi.listItems(workspaceId, { status: 'ACTIVE', limit: 200 }),
      resourcesApi.listUoms(workspaceId),
    ])
      .then(([itemRes, uomRes]) => {
        if (!alive) return;
        const activeItems = (itemRes.items || []).filter(
          (i) => i.classification === 'STOCKABLE' || i.classification === 'CONSUMABLE' || i.classification === 'ASSET_TYPE',
        );
        setItems(activeItems);
        setUoms(uomRes.uoms || []);
        const detailMap: Record<string, InventoryItem> = {};
        for (const it of activeItems) detailMap[it.id] = it;
        setItemDetails((prev) => ({ ...detailMap, ...prev }));
      })
      .catch(() => alive && setMasterError('Could not load inventory items or units of measure.'));
    return () => {
      alive = false;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (!locationId && locations.length > 0) {
      setLocationId(reservation?.location.id || initialLocationId || locations[0].id);
    }
  }, [locationId, locations, initialLocationId, reservation]);

  const fetchVariantsIfNeeded = async (itemId: string) => {
    if (!itemId) return;
    const known = itemDetails[itemId];
    if (known && (!known.hasVariants || (known.variants && known.variants.length > 0))) return;
    try {
      const full = await resourcesApi.getItem(workspaceId, itemId);
      setItemDetails((prev) => ({ ...prev, [itemId]: full }));
    } catch {
      // Keep basic item record if detail lookup fails
    }
  };

  useEffect(() => {
    for (const l of lines) {
      if (l.itemId) void fetchVariantsIfNeeded(l.itemId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.map((l) => l.itemId).join(',')]);

  const title = useMemo(() => {
    switch (kind) {
      case 'opening':
        return 'Post opening stock';
      case 'receipt':
        return 'Post stock receipt';
      case 'issue':
        return reservation ? `Fulfil reservation ${reservation.reference}` : 'Issue stock';
      case 'adjustment':
        return 'Stock adjustment / wastage';
      case 'condition':
        return 'Change stock condition state';
    }
  }, [kind, reservation]);

  const uomMap = useMemo(() => new Map(uoms.map((u) => [u.id, u])), [uoms]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const updateLine = (index: number, patch: Partial<DraftLine>) => {
    setLines((prev) =>
      prev.map((l, idx) => {
        if (idx !== index) return l;
        const next = { ...l, ...patch };
        if (patch.itemId !== undefined && patch.itemId !== l.itemId) {
          const it = itemMap.get(patch.itemId);
          next.variantId = '';
          next.uomId = it?.baseUomId || '';
        }
        return next;
      }),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setSubmitError(null);
    setErrorStockDetail(null);

    if (!locationId) {
      setSubmitError('Select a stock-holding location.');
      return;
    }
    if ((kind === 'adjustment' || kind === 'condition') && !notes.trim()) {
      setSubmitError(kind === 'condition' ? 'Enter a reason for the condition state change.' : 'Notes are required for adjustments and wastage.');
      return;
    }
    if (kind === 'condition') {
      if (fromState === toState) {
        setSubmitError('Source state and target state must be different.');
        return;
      }
      const releasing = ['PENDING_INSPECTION', 'QUARANTINED', 'DAMAGED'].includes(fromState) && toState === 'AVAILABLE';
      if (releasing && !canReleaseRestricted) {
        setSubmitError('You do not have permission (inventory.stock.release) to release restricted stock to Available.');
        return;
      }
    }

    const seenPairs = new Set<string>();
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.itemId) {
        setSubmitError(`Select an item on line ${i + 1}.`);
        return;
      }
      const it = itemDetails[l.itemId] || itemMap.get(l.itemId);
      if (it?.trackingMode && it.trackingMode !== 'NONE') {
        setSubmitError(`${it.name} uses ${it.trackingMode} tracking, which is not enabled for ledger posting yet.`);
        return;
      }
      const uom = uomMap.get(l.uomId || it?.baseUomId || '');
      const qtyErr = validatePositiveDecimalInput(l.quantity, {
        maxDecimals: uom?.decimalPrecision,
        label: `Line ${i + 1} quantity`,
      });
      if (qtyErr) {
        setSubmitError(qtyErr);
        return;
      }
      const pairKey = `${l.itemId}|${l.variantId || ''}`;
      if (kind === 'opening' && seenPairs.has(pairKey)) {
        setSubmitError('Each item/variant can appear only once in an opening stock document.');
        return;
      }
      seenPairs.add(pairKey);

      const requiresCost = kind === 'opening' || kind === 'receipt';
      const hasCost = l.unitCost.trim() !== '';
      if (requiresCost && !hasCost) {
        setSubmitError(`Line ${i + 1} unit cost is required (unknown cost cannot be posted silently as zero).`);
        return;
      }
      if ((requiresCost || (kind === 'adjustment' && adjDirection === 'INCREASE')) && hasCost) {
        const costErr = validatePositiveDecimalInput(l.unitCost, { allowZero: true, label: `Line ${i + 1} unit cost` });
        if (costErr) {
          setSubmitError(costErr);
          return;
        }
        if (Number(l.unitCost.trim()) === 0 && !l.zeroCostConfirmed) {
          setSubmitError(`Confirm zero unit cost on line ${i + 1} before posting.`);
          return;
        }
      }
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      let tx: StockTransactionDetail;
      if (kind === 'opening') {
        const body = {
          locationId,
          effectiveDate: effectiveDate || undefined,
          notes: notes.trim() || undefined,
          lines: lines.map((l) => ({
            itemId: l.itemId,
            variantId: l.variantId || undefined,
            quantity: l.quantity.trim(),
            uomId: l.uomId || undefined,
            unitCost: l.unitCost.trim(),
            zeroCostConfirmed: Number(l.unitCost.trim()) === 0 ? l.zeroCostConfirmed : undefined,
          })),
        };
        const idempotencyKey = keyMgrRef.current.keyFor(body);
        tx = await inventoryOpsApi.postOpening(workspaceId, { idempotencyKey, ...body });
      } else if (kind === 'receipt') {
        const body = {
          locationId,
          reasonCode: receiptReason,
          targetState,
          externalReference: externalRef.trim() || undefined,
          notes: notes.trim() || undefined,
          lines: lines.map((l) => ({
            itemId: l.itemId,
            variantId: l.variantId || undefined,
            quantity: l.quantity.trim(),
            uomId: l.uomId || undefined,
            unitCost: l.unitCost.trim(),
            zeroCostConfirmed: Number(l.unitCost.trim()) === 0 ? l.zeroCostConfirmed : undefined,
          })),
        };
        const idempotencyKey = keyMgrRef.current.keyFor(body);
        tx = await inventoryOpsApi.postReceipt(workspaceId, { idempotencyKey, ...body });
      } else if (kind === 'issue') {
        const body = {
          locationId,
          reasonCode: issueReason,
          recipientReference: externalRef.trim() || undefined,
          reservationId: reservation?.id,
          notes: notes.trim() || undefined,
          lines: lines.map((l) => ({
            itemId: l.itemId,
            variantId: l.variantId || undefined,
            quantity: l.quantity.trim(),
            uomId: l.uomId || undefined,
          })),
        };
        const idempotencyKey = keyMgrRef.current.keyFor(body);
        tx = await inventoryOpsApi.postIssue(workspaceId, { idempotencyKey, ...body });
      } else if (kind === 'adjustment') {
        const body = {
          locationId,
          direction: adjDirection,
          reasonCode: adjReason,
          stockState: targetState,
          notes: notes.trim(),
          lines: lines.map((l) => {
            const hasCost = adjDirection === 'INCREASE' && l.unitCost.trim() !== '';
            return {
              itemId: l.itemId,
              variantId: l.variantId || undefined,
              quantity: l.quantity.trim(),
              uomId: l.uomId || undefined,
              ...(hasCost
                ? {
                    unitCost: l.unitCost.trim(),
                    zeroCostConfirmed: Number(l.unitCost.trim()) === 0 ? l.zeroCostConfirmed : undefined,
                  }
                : {}),
            };
          }),
        };
        const idempotencyKey = keyMgrRef.current.keyFor(body);
        tx = await inventoryOpsApi.postAdjustment(workspaceId, { idempotencyKey, ...body });
      } else {
        const body = {
          locationId,
          fromState,
          toState,
          reason: notes.trim(),
          lines: lines.map((l) => ({
            itemId: l.itemId,
            variantId: l.variantId || undefined,
            quantity: l.quantity.trim(),
            uomId: l.uomId || undefined,
          })),
        };
        const idempotencyKey = keyMgrRef.current.keyFor(body);
        tx = await inventoryOpsApi.postConditionChange(workspaceId, { idempotencyKey, ...body });
      }
      keyMgrRef.current.onSuccess();
      onPosted(tx);
    } catch (err) {
      keyMgrRef.current.onError(err);
      const parsed = extractStockError(err);
      setSubmitError(parsed.message);
      if (parsed.stock) setErrorStockDetail(parsed.stock);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const lockSingleLine = Boolean(reservation);
  const showCostColumn = kind === 'opening' || kind === 'receipt' || (kind === 'adjustment' && adjDirection === 'INCREASE');

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="center"
      title={title}
      description="All quantities, unit conversions, location rules, and available stock are enforced atomically on the server ledger."
      className="max-w-3xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {masterError && (
          <p role="alert" className="rounded-lg bg-warning/10 p-3 text-xs text-warning-ink">
            {masterError}
          </p>
        )}

        {reservation && (
          <div className="rounded-xl border border-info/25 bg-info/10 p-3 text-xs text-info-ink">
            Fulfilling reservation <strong>{reservation.reference}</strong> · Outstanding: {formatQty(reservation.outstandingQuantity)} {reservation.item.baseUom} at {reservation.location.name}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="stock-op-loc" className="mb-1 block text-xs font-medium text-muted-foreground">
              Location *
            </label>
            <select
              id="stock-op-loc"
              value={locationId}
              disabled={lockSingleLine}
              onChange={(e) => setLocationId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm disabled:opacity-60"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.code})
                </option>
              ))}
            </select>
          </div>

          {kind === 'opening' && (
            <Input
              label="Effective date"
              type="date"
              value={effectiveDate}
              onChange={(e) => setEffectiveDate(e.target.value)}
            />
          )}

          {kind === 'receipt' && (
            <div>
              <label htmlFor="receipt-reason" className="mb-1 block text-xs font-medium text-muted-foreground">
                Receipt reason *
              </label>
              <select
                id="receipt-reason"
                value={receiptReason}
                onChange={(e) => setReceiptReason(e.target.value as ReceiptReasonCode)}
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              >
                {RECEIPT_REASONS.map((r) => (
                  <option key={r} value={r}>{RECEIPT_REASON_LABELS[r]}</option>
                ))}
              </select>
            </div>
          )}

          {kind === 'issue' && (
            <div>
              <label htmlFor="issue-reason" className="mb-1 block text-xs font-medium text-muted-foreground">
                Issue reason *
              </label>
              <select
                id="issue-reason"
                value={issueReason}
                onChange={(e) => setIssueReason(e.target.value as IssueReasonCode)}
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              >
                {ISSUE_REASONS.map((r) => (
                  <option key={r} value={r}>{ISSUE_REASON_LABELS[r]}</option>
                ))}
              </select>
            </div>
          )}

          {(kind === 'receipt' || kind === 'adjustment') && (
            <div>
              <label htmlFor="stock-state-select" className="mb-1 block text-xs font-medium text-muted-foreground">
                {kind === 'receipt' ? 'Target stock state' : 'Affected stock state'}
              </label>
              <select
                id="stock-state-select"
                value={targetState}
                onChange={(e) => setTargetState(e.target.value as PlaceableStockState)}
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              >
                {PLACEABLE_STATE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
          )}

          {kind === 'adjustment' && (
            <>
              <div>
                <label htmlFor="adj-dir" className="mb-1 block text-xs font-medium text-muted-foreground">
                  Direction *
                </label>
                <select
                  id="adj-dir"
                  value={adjDirection}
                  onChange={(e) => setAdjDirection(e.target.value as 'INCREASE' | 'DECREASE')}
                  className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                >
                  <option value="DECREASE">Decrease (wastage, damage, loss, count variance −)</option>
                  <option value="INCREASE">Increase (found stock, count variance +)</option>
                </select>
              </div>
              <div>
                <label htmlFor="adj-reason" className="mb-1 block text-xs font-medium text-muted-foreground">
                  Adjustment / wastage reason *
                </label>
                <select
                  id="adj-reason"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value as AdjustmentReasonCode)}
                  className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                >
                  {ADJUSTMENT_REASONS.map((r) => (
                    <option key={r} value={r}>{ADJUSTMENT_REASON_LABELS[r]}</option>
                  ))}
                </select>
              </div>
            </>
          )}

          {kind === 'condition' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="cond-from" className="mb-1 block text-xs font-medium text-muted-foreground">From state</label>
                <select
                  id="cond-from"
                  value={fromState}
                  onChange={(e) => setFromState(e.target.value as PlaceableStockState)}
                  className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                >
                  {PLACEABLE_STATE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="cond-to" className="mb-1 block text-xs font-medium text-muted-foreground">To state</label>
                <select
                  id="cond-to"
                  value={toState}
                  onChange={(e) => setToState(e.target.value as PlaceableStockState)}
                  className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                >
                  {PLACEABLE_STATE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {(kind === 'receipt' || kind === 'issue') && (
            <Input
              label={kind === 'receipt' ? 'External / supplier reference' : 'Recipient / work order reference'}
              value={externalRef}
              onChange={(e) => setExternalRef(e.target.value)}
              placeholder="Optional reference code"
            />
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Line items
            </span>
            {!lockSingleLine && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((prev) => [...prev, makeLine()])}
              >
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Add line
              </Button>
            )}
          </div>

          <div className="space-y-2.5">
            {lines.map((line, idx) => {
              const selectedItem = itemDetails[line.itemId] || itemMap.get(line.itemId);
              const variants = selectedItem?.variants?.filter((v) => v.status !== 'ARCHIVED') || [];
              const unitCostNum = line.unitCost.trim() ? Number(line.unitCost.trim()) : null;
              return (
                <div key={line.key} className="space-y-2 rounded-xl border border-border bg-background/60 p-3">
                  <div className="grid gap-2 sm:grid-cols-[1.6fr_1fr_0.9fr_auto]">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Item *</label>
                      <select
                        value={line.itemId}
                        disabled={lockSingleLine}
                        onChange={(e) => updateLine(idx, { itemId: e.target.value })}
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm disabled:opacity-60"
                      >
                        <option value="">Select item…</option>
                        {items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} ({it.itemCode})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Quantity *</label>
                      <input
                        aria-label={`Line ${idx + 1} quantity`}
                        type="text"
                        inputMode="decimal"
                        value={line.quantity}
                        onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                        placeholder="0"
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Unit</label>
                      <select
                        aria-label={`Line ${idx + 1} unit`}
                        value={line.uomId || selectedItem?.baseUomId || ''}
                        onChange={(e) => updateLine(idx, { uomId: e.target.value })}
                        className="h-9 w-full rounded-lg border border-border bg-background px-2 text-sm"
                      >
                        {selectedItem?.baseUom && !uoms.some((u) => u.id === selectedItem.baseUomId) && (
                          <option value={selectedItem.baseUomId}>{selectedItem.baseUom.code}</option>
                        )}
                        {uoms.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.code}{u.id === selectedItem?.baseUomId ? ' (base)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    {!lockSingleLine && lines.length > 1 && (
                      <div className="flex items-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove line ${idx + 1}`}
                          onClick={() => setLines((prev) => prev.filter((_, j) => j !== idx))}
                        >
                          <Trash2 className="h-4 w-4 text-destructive-ink" aria-hidden />
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    {selectedItem?.hasVariants && (
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Variant</label>
                        <select
                          value={line.variantId}
                          disabled={lockSingleLine}
                          onChange={(e) => updateLine(idx, { variantId: e.target.value })}
                          className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm disabled:opacity-60"
                        >
                          <option value="">Base item / choose variant…</option>
                          {variants.map((v) => (
                            <option key={v.id} value={v.id}>{v.name} ({v.variantCode})</option>
                          ))}
                        </select>
                      </div>
                    )}

                    {showCostColumn && (
                      <div className="space-y-1">
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                          Unit cost per entered unit {kind === 'adjustment' ? '(blank uses moving average)' : '*'}
                        </label>
                        <input
                          aria-label={`Line ${idx + 1} unit cost`}
                          type="text"
                          inputMode="decimal"
                          value={line.unitCost}
                          onChange={(e) => updateLine(idx, { unitCost: e.target.value })}
                          placeholder={canSeeCosts && selectedItem?.defaultUnitCost ? selectedItem.defaultUnitCost : '0.00'}
                          className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm tabular-nums"
                        />
                        {unitCostNum === 0 && (
                          <label className="inline-flex items-center gap-1.5 text-xs text-warning-ink">
                            <input
                              type="checkbox"
                              checked={line.zeroCostConfirmed}
                              onChange={(e) => updateLine(idx, { zeroCostConfirmed: e.target.checked })}
                            />
                            Confirm genuinely zero unit cost
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <Input
          label={kind === 'adjustment' || kind === 'condition' ? 'Reason / notes *' : 'Notes'}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={
            kind === 'condition'
              ? 'e.g. Inspection passed or seal damaged during transit'
              : kind === 'adjustment'
                ? 'Mandatory explanation recorded in audit ledger'
                : 'Optional posting note'
          }
          required={kind === 'adjustment' || kind === 'condition'}
        />

        {submitError && (
          <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive-ink">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <div>
                <p>{submitError}</p>
                {errorStockDetail && (
                  <p className="mt-1 text-xs">
                    Requested: {formatQty(errorStockDetail.requested)} · Physical: {formatQty(errorStockDetail.physical)} · Available: {formatQty(errorStockDetail.available)}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting} disabled={submitting || !locationId}>
            Confirm & post to ledger
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
