'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RotateCcw, Undo2 } from 'lucide-react';
import { StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  StockCommandKeyManager,
  formatMoney,
  formatQty,
  inventoryOpsApi,
  type PlaceableStockState,
  type StockTransactionDetail,
} from '@/lib/api/inventory-ops.api';
import {
  MOVEMENT_TYPE_LABEL,
  PLACEABLE_STATE_OPTIONS,
  REVERSIBLE_TRANSACTION_TYPES,
  extractStockError,
  stateMeta,
  txMeta,
  validatePositiveDecimalInput,
} from './stock-constants';
import { cn } from '@/lib/utils';

export interface TransactionDetailDialogProps {
  workspaceId: string;
  transactionId: string;
  canSeeCosts: boolean;
  canReturn: boolean;
  canReverse: boolean;
  onClose: () => void;
  onChanged: () => void;
  onOpenTransaction?: (transactionId: string) => void;
}

export function TransactionDetailDialog({
  workspaceId,
  transactionId,
  canSeeCosts,
  canReturn,
  canReverse,
  onClose,
  onChanged,
  onOpenTransaction,
}: TransactionDetailDialogProps) {
  const [tx, setTx] = useState<StockTransactionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mode, setMode] = useState<'none' | 'reverse' | 'return'>('none');
  const [reverseReason, setReverseReason] = useState('');
  const [returnReason, setReturnReason] = useState('');
  const [returnTargetState, setReturnTargetState] = useState<PlaceableStockState>('AVAILABLE');
  const [returnQtyByMovement, setReturnQtyByMovement] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const reverseKeyRef = useRef(new StockCommandKeyManager('rev'));
  const returnKeyRef = useRef(new StockCommandKeyManager('ret'));
  const inFlightRef = useRef(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    inventoryOpsApi
      .getTransaction(workspaceId, transactionId)
      .then((res) => {
        setTx(res);
        const initQtys: Record<string, string> = {};
        for (const m of res.movements) {
          initQtys[m.id] = '';
        }
        setReturnQtyByMovement(initQtys);
      })
      .catch((e) => setError(extractStockError(e, 'Transaction could not be loaded.').message))
      .finally(() => setLoading(false));
  }, [workspaceId, transactionId]);

  useEffect(() => {
    setMode('none');
    setActionError(null);
    load();
  }, [load]);

  const submitReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || !tx) return;
    const trimmed = reverseReason.trim();
    if (trimmed.length < 3) {
      setActionError('Enter a clear reason (at least 3 characters) for reversing this transaction.');
      return;
    }
    inFlightRef.current = true;
    setSubmitting(true);
    setActionError(null);
    const payload = { reason: trimmed };
    const idempotencyKey = reverseKeyRef.current.keyFor({ txId: tx.id, ...payload });
    try {
      await inventoryOpsApi.reverseTransaction(workspaceId, tx.id, {
        idempotencyKey,
        reason: trimmed,
      });
      reverseKeyRef.current.onSuccess();
      setMode('none');
      setReverseReason('');
      onChanged();
      load();
    } catch (err) {
      reverseKeyRef.current.onError(err);
      setActionError(extractStockError(err, 'Reversal failed.').message);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || !tx) return;
    const reason = returnReason.trim();
    if (reason.length < 2) {
      setActionError('Enter a reason for this return.');
      return;
    }
    const lines: Array<{ sourceMovementId: string; quantity: string }> = [];
    for (const m of tx.movements) {
      const raw = (returnQtyByMovement[m.id] || '').trim();
      if (!raw) continue;
      const errMsg = validatePositiveDecimalInput(raw, { label: `Return qty for ${m.item.name}` });
      if (errMsg) {
        setActionError(errMsg);
        return;
      }
      const maxQty = Math.abs(Number(m.quantity));
      if (Number(raw) > maxQty) {
        setActionError(`Return quantity for ${m.item.name} cannot exceed issued quantity (${formatQty(String(maxQty))}).`);
        return;
      }
      lines.push({ sourceMovementId: m.id, quantity: raw });
    }
    if (lines.length === 0) {
      setActionError('Enter a return quantity on at least one issued line.');
      return;
    }
    inFlightRef.current = true;
    setSubmitting(true);
    setActionError(null);
    const bodyWithoutKey = {
      sourceTransactionId: tx.id,
      targetState: returnTargetState,
      reason,
      lines,
    };
    const idempotencyKey = returnKeyRef.current.keyFor(bodyWithoutKey);
    try {
      const created = await inventoryOpsApi.postReturn(workspaceId, {
        idempotencyKey,
        ...bodyWithoutKey,
      });
      returnKeyRef.current.onSuccess();
      setMode('none');
      setReturnReason('');
      onChanged();
      if (onOpenTransaction && created?.id) {
        onOpenTransaction(created.id);
      } else {
        load();
      }
    } catch (err) {
      returnKeyRef.current.onError(err);
      const parsed = extractStockError(err, 'Return could not be posted.');
      const extra = parsed.stock?.returnable ? ` Remaining returnable: ${formatQty(parsed.stock.returnable)}.` : '';
      setActionError(`${parsed.message}${extra}`);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const eligibleReverse = Boolean(tx && REVERSIBLE_TRANSACTION_TYPES.has(tx.transactionType) && !tx.reversedBy);
  const eligibleReturn = Boolean(tx && tx.transactionType === 'ISSUE' && !tx.reversedBy);

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="side"
      title={tx ? `Transaction ${tx.reference}` : 'Stock transaction'}
      description={tx ? `${txMeta(tx.transactionType).label} · ${new Date(tx.postedAt).toLocaleString()}` : undefined}
    >
      <div className="space-y-5 p-5">
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-40 rounded-xl" />
          </div>
        ) : error || !tx ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive-ink">
            {error || 'Transaction not found.'}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone={txMeta(tx.transactionType).tone}>{txMeta(tx.transactionType).label}</StatusPill>
              <StatusPill tone="neutral">Seq #{tx.postingSeq}</StatusPill>
              {tx.reversedBy && <StatusPill tone="danger">Reversed by {tx.reversedBy.reference}</StatusPill>}
              {tx.reversalOf && (
                <button
                  type="button"
                  onClick={() => onOpenTransaction?.(tx.reversalOf!)}
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs text-primary-ink hover:bg-muted"
                >
                  Reversal entry <ArrowUpRight className="h-3 w-3" aria-hidden />
                </button>
              )}
              {tx.sourceTransaction && (
                <button
                  type="button"
                  onClick={() => onOpenTransaction?.(tx.sourceTransaction!.id)}
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs text-primary-ink hover:bg-muted"
                >
                  Source: {tx.sourceTransaction.reference} <ArrowUpRight className="h-3 w-3" aria-hidden />
                </button>
              )}
            </div>

            <dl className={cn(premiumCard, 'grid grid-cols-2 gap-3 p-4 text-xs')}>
              <div>
                <dt className="text-muted-foreground">Effective date</dt>
                <dd className="mt-0.5 font-medium text-foreground">{tx.effectiveDate}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Posted by</dt>
                <dd className="mt-0.5 font-medium text-foreground">{tx.actor?.name || 'System'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Reason code</dt>
                <dd className="mt-0.5 font-mono text-foreground">{tx.reasonCode || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">External reference</dt>
                <dd className="mt-0.5 font-mono text-foreground">{tx.externalReference || '—'}</dd>
              </div>
              {canSeeCosts && tx.totalValue !== undefined && (
                <div className="col-span-2 border-t border-border pt-2">
                  <dt className="text-muted-foreground">Absolute ledger value</dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
                    {formatMoney(tx.totalValue, tx.movements[0]?.currency)}
                  </dd>
                </div>
              )}
              {(tx.reason || tx.notes) && (
                <div className="col-span-2 border-t border-border pt-2">
                  <dt className="text-muted-foreground">Reason / Notes</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap text-foreground">{tx.reason || tx.notes}</dd>
                </div>
              )}
            </dl>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Ledger movements ({tx.movements.length})
              </h3>
              <ul className="divide-y divide-border rounded-xl border border-border bg-background/60">
                {tx.movements.map((m) => (
                  <li key={m.id} className="space-y-1 p-3 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">
                          {m.item.name}
                          {m.variant ? <span className="text-xs text-muted-foreground"> · {m.variant.name}</span> : null}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {m.item.itemCode} · {m.location.name} · {MOVEMENT_TYPE_LABEL[m.movementType] || m.movementType}
                        </p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className={cn('font-semibold', Number(m.quantity) < 0 ? 'text-destructive-ink' : 'text-success-ink')}>
                          {Number(m.quantity) > 0 ? `+${formatQty(m.quantity)}` : formatQty(m.quantity)} {m.item.baseUom}
                        </p>
                        {m.enteredQuantity && m.enteredUom && m.enteredUom !== m.item.baseUom && (
                          <p className="text-[11px] text-muted-foreground">
                            Entered: {formatQty(m.enteredQuantity)} {m.enteredUom} (×{m.conversionFactor || '1'})
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      <StatusPill tone={stateMeta(m.stockState).tone}>{stateMeta(m.stockState).label}</StatusPill>
                      {canSeeCosts && m.extendedCost !== undefined && m.extendedCost !== null && (
                        <span className="tabular-nums text-muted-foreground">
                          Unit: {formatMoney(m.unitCost, m.currency)} · Ext: {formatMoney(m.extendedCost, m.currency)}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {actionError && (
              <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive-ink">
                {actionError}
              </p>
            )}

            {mode === 'none' && (eligibleReturn || eligibleReverse) && (
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {eligibleReturn && canReturn && (
                  <Button variant="outline" size="sm" onClick={() => { setActionError(null); setMode('return'); }}>
                    <Undo2 className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Record return against issue
                  </Button>
                )}
                {eligibleReverse && canReverse && (
                  <Button variant="outline" size="sm" onClick={() => { setActionError(null); setMode('reverse'); }}>
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Post compensating reversal
                  </Button>
                )}
              </div>
            )}

            {mode === 'return' && (
              <form onSubmit={submitReturn} className={cn(premiumCard, 'space-y-3 p-4')}>
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-foreground">Return issued stock</h4>
                  <button type="button" onClick={() => setMode('none')} className="text-xs text-muted-foreground hover:text-foreground">
                    Cancel
                  </button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Returns value stock back at the original issue&apos;s historical cost. Cumulative returns cannot exceed issued quantities.
                </p>
                <div className="space-y-2">
                  {tx.movements.map((m) => (
                    <div key={m.id} className="grid grid-cols-[1fr_130px] items-center gap-2 rounded-lg border border-border p-2.5">
                      <div className="min-w-0 text-xs">
                        <p className="font-medium text-foreground">{m.item.name}</p>
                        <p className="text-muted-foreground">Issued: {formatQty(String(Math.abs(Number(m.quantity))))} {m.item.baseUom} · {m.location.name}</p>
                      </div>
                      <Input
                        aria-label={`Return quantity for ${m.item.name}`}
                        placeholder="0"
                        value={returnQtyByMovement[m.id] || ''}
                        onChange={(e) => setReturnQtyByMovement((prev) => ({ ...prev, [m.id]: e.target.value }))}
                      />
                    </div>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="ret-state" className="mb-1 block text-xs font-medium text-muted-foreground">
                      Target stock state
                    </label>
                    <select
                      id="ret-state"
                      value={returnTargetState}
                      onChange={(e) => setReturnTargetState(e.target.value as PlaceableStockState)}
                      className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                    >
                      {PLACEABLE_STATE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </div>
                  <Input
                    label="Return reason *"
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="e.g. Unused on site"
                    required
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setMode('none')}>Cancel</Button>
                  <Button type="submit" size="sm" loading={submitting} disabled={submitting}>Post return</Button>
                </div>
              </form>
            )}

            {mode === 'reverse' && (
              <form onSubmit={submitReverse} className={cn(premiumCard, 'space-y-3 border-destructive/30 p-4')}>
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-destructive-ink">Post compensating reversal</h4>
                  <button type="button" onClick={() => setMode('none')} className="text-xs text-muted-foreground hover:text-foreground">
                    Cancel
                  </button>
                </div>
                <p className="text-xs text-muted-foreground">
                  The original ledger rows stay immutable for auditability. A new opposite transaction will reverse all quantities and values of {tx.reference}.
                </p>
                <Input
                  label="Reversal reason *"
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="Why is this transaction being reversed?"
                  required
                />
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setMode('none')}>Cancel</Button>
                  <Button type="submit" variant="destructive" size="sm" loading={submitting} disabled={submitting}>Confirm reversal</Button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
