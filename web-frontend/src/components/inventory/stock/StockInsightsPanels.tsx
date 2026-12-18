'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, CheckCircle2, Coins, RefreshCw, ShieldAlert } from 'lucide-react';
import { EmptyState, StatCard, StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  StockCommandKeyManager,
  formatMoney,
  formatQty,
  inventoryOpsApi,
  type HistoricalStockReport,
  type ReconciliationReport,
  type StockRow,
  type ValuationReport,
  type WastageSummary,
} from '@/lib/api/inventory-ops.api';
import { resourcesApi, type InventoryItem, type ResourceLocation } from '@/lib/api/resources.api';
import { extractStockError, stateMeta, validatePositiveDecimalInput } from './stock-constants';
import { cn } from '@/lib/utils';

export function ValuationAndWastagePanel({
  workspaceId,
  canSeeCosts,
  canSeeLedger,
}: {
  workspaceId: string;
  canSeeCosts: boolean;
  canSeeLedger: boolean;
}) {
  const [valuation, setValuation] = useState<ValuationReport | null>(null);
  const [wastage, setWastage] = useState<WastageSummary | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (canSeeCosts) {
      inventoryOpsApi
        .valuation(workspaceId)
        .then(setValuation)
        .catch((e) => setError(extractStockError(e, 'Valuation report failed to load.').message));
    }
    if (canSeeLedger) {
      inventoryOpsApi
        .wastage(workspaceId, { from: from || undefined, to: to || undefined })
        .then(setWastage)
        .catch((e) => setError(extractStockError(e, 'Wastage report failed to load.').message));
    }
  }, [workspaceId, canSeeCosts, canSeeLedger, from, to]);

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive-ink">{error}</p>}

      {!canSeeCosts ? (
        <section className={cn(premiumCard, 'p-5 text-sm text-muted-foreground')}>
          Unit costs and total valuation require the <code className="font-mono text-xs">inventory.costs.read</code> permission.
        </section>
      ) : !valuation ? (
        <Skeleton className="h-44 rounded-2xl" />
      ) : (
        <section className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label="Valuation method" value={valuation.method.replace(/_/g, ' ')} hint={valuation.poolScope || valuation.note} />
            <StatCard label="Scope" value={valuation.scope === 'WORKSPACE' ? 'Workspace pools' : 'Authorized locations'} />
            <StatCard
              label="Total owned value"
              tone="primary"
              icon={Coins}
              value={
                Object.entries(valuation.totalsByCurrency || {}).length
                  ? Object.entries(valuation.totalsByCurrency).map(([c, v]) => formatMoney(v, c)).join(' · ')
                  : '—'
              }
            />
          </div>
          {valuation.note && (
            <p className="rounded-xl border border-info/25 bg-info/10 p-3 text-xs text-info-ink">{valuation.note}</p>
          )}
          <div className={cn(premiumCard, 'overflow-hidden p-0')}>
            {valuation.items.length === 0 ? (
              <EmptyState icon={Coins} title="No valued stock balances" description="Items with positive company-owned stock appear here." className="m-4" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="p-3 font-medium">Item</th>
                      <th className="p-3 text-right font-medium">On hand + Transit</th>
                      <th className="p-3 text-right font-medium">Moving avg cost</th>
                      <th className="p-3 text-right font-medium">Carrying value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {valuation.items.map((row) => (
                      <tr key={`${row.item.id}:${row.variantId || ''}`}>
                        <td className="p-3">
                          <div className="font-medium text-foreground">{row.item.name}</div>
                          <div className="text-xs text-muted-foreground">{row.item.itemCode}</div>
                        </td>
                        <td className="p-3 text-right">{formatQty(row.quantity)} {row.item.baseUom}</td>
                        <td className="p-3 text-right">{formatMoney(row.averageUnitCost, row.currency)}</td>
                        <td className="p-3 text-right font-semibold text-foreground">{formatMoney(row.value, row.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {canSeeLedger && (
        <section className={cn(premiumCard, 'space-y-3 p-4')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Wastage, damage &amp; loss adjustments</h3>
              <p className="text-xs text-muted-foreground">Aggregated from negative stock adjustments with wastage, damage, spoilage, loss, or disposal reasons.</p>
            </div>
            <div className="flex items-center gap-2">
              <input aria-label="Wastage from date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs" />
              <input aria-label="Wastage to date" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs" />
            </div>
          </div>
          {!wastage ? (
            <Skeleton className="h-28 rounded-xl" />
          ) : wastage.items.length === 0 ? (
            <p className="text-xs text-muted-foreground">No wastage or disposal adjustments recorded for this period.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="p-2.5 font-medium">Item</th>
                    <th className="p-2.5 font-medium">Reason</th>
                    <th className="p-2.5 text-right font-medium">Adjustments</th>
                    <th className="p-2.5 text-right font-medium">Quantity</th>
                    {canSeeCosts && <th className="p-2.5 text-right font-medium">Cost value</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {wastage.items.map((w, i) => (
                    <tr key={`${w.item.id}:${w.reasonCode}:${i}`}>
                      <td className="p-2.5 font-medium text-foreground">{w.item.name}</td>
                      <td className="p-2.5 font-mono text-muted-foreground">{w.reasonCode}</td>
                      <td className="p-2.5 text-right">{w.transactions}</td>
                      <td className="p-2.5 text-right font-semibold text-destructive-ink">{formatQty(w.quantity)} {w.item.baseUom}</td>
                      {canSeeCosts && <td className="p-2.5 text-right">{w.value ? formatMoney(w.value, w.currency) : '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export function PointInTimeHistoryPanel({
  workspaceId,
  locations,
}: {
  workspaceId: string;
  locations: ResourceLocation[];
}) {
  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  const [itemId, setItemId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [itemsList, setItemsList] = useState<InventoryItem[]>([]);
  const [report, setReport] = useState<HistoricalStockReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    resourcesApi.listItems(workspaceId, { limit: 200 }).then((r) => setItemsList(r.items || [])).catch(() => setItemsList([]));
  }, [workspaceId]);

  useEffect(() => {
    if (!asOf) return;
    setLoading(true);
    setError(null);
    inventoryOpsApi
      .historical(workspaceId, { asOf, itemId: itemId || undefined, locationId: locationId || undefined })
      .then(setReport)
      .catch((e) => setError(extractStockError(e, 'Historical balances could not be computed.').message))
      .finally(() => setLoading(false));
  }, [workspaceId, asOf, itemId, locationId]);

  return (
    <div className="space-y-4">
      <section className={cn(premiumCard, 'grid gap-3 p-4 sm:grid-cols-3')}>
        <div>
          <label htmlFor="hist-asof" className="mb-1 block text-xs font-medium text-muted-foreground">As-of date (UTC end of day)</label>
          <input id="hist-asof" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
        </div>
        <div>
          <label htmlFor="hist-loc" className="mb-1 block text-xs font-medium text-muted-foreground">Location</label>
          <select id="hist-loc" value={locationId} onChange={(e) => setLocationId(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
            <option value="">All accessible locations</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="hist-item" className="mb-1 block text-xs font-medium text-muted-foreground">Item</label>
          <select id="hist-item" value={itemId} onChange={(e) => setItemId(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
            <option value="">All items</option>
            {itemsList.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.itemCode})</option>)}
          </select>
        </div>
      </section>

      <section className={cn(premiumCard, 'overflow-hidden p-0')}>
        {error ? (
          <p role="alert" className="p-6 text-sm text-destructive-ink">{error}</p>
        ) : loading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div>
        ) : !report || report.items.length === 0 ? (
          <EmptyState icon={CalendarClock} title="No non-zero stock at cutoff" description={`No ledger movements summed to a balance on ${asOf}.`} className="m-4" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="p-3 font-medium">Item</th>
                  <th className="p-3 font-medium">Location</th>
                  <th className="p-3 font-medium">State</th>
                  <th className="p-3 text-right font-medium">Quantity as of {report.asOf}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {report.items.map((r, i) => (
                  <tr key={`${r.item.id}:${r.variantId || ''}:${r.location.id}:${r.stockState}:${i}`}>
                    <td className="p-3 font-medium text-foreground">{r.item.name}</td>
                    <td className="p-3 text-foreground">{r.location.name}</td>
                    <td className="p-3"><StatusPill tone={stateMeta(r.stockState).tone}>{stateMeta(r.stockState).label}</StatusPill></td>
                    <td className="p-3 text-right font-semibold text-foreground">{formatQty(r.quantity)} {r.item.baseUom}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function StockReconciliationPanel({
  workspaceId,
  locations,
  canAudit,
  canAdjust,
  onChanged,
}: {
  workspaceId: string;
  locations: ResourceLocation[];
  canAudit: boolean;
  canAdjust: boolean;
  onChanged: () => void;
}) {
  const [audit, setAudit] = useState<ReconciliationReport | null>(null);
  const [auditLoading, setAuditLoading] = useState(canAudit);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [locId, setLocId] = useState(locations[0]?.id || '');
  const [rows, setRows] = useState<StockRow[]>([]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [loadingRows, setLoadingRows] = useState(false);
  const [postingCount, setPostingCount] = useState(false);
  const [countError, setCountError] = useState<string | null>(null);
  const [countNotice, setCountNotice] = useState<string | null>(null);
  const keyIncRef = useRef(new StockCommandKeyManager('recon-inc'));
  const keyDecRef = useRef(new StockCommandKeyManager('recon-dec'));
  const inFlightRef = useRef(false);

  const runAudit = useCallback(() => {
    if (!canAudit) return;
    setAuditLoading(true);
    setAuditError(null);
    inventoryOpsApi
      .reconcile(workspaceId)
      .then(setAudit)
      .catch((e) => setAuditError(extractStockError(e, 'Ledger reconciliation audit failed.').message))
      .finally(() => setAuditLoading(false));
  }, [workspaceId, canAudit]);

  useEffect(runAudit, [runAudit]);

  useEffect(() => {
    if (!locId && locations.length > 0) setLocId(locations[0].id);
  }, [locId, locations]);

  const loadLocationRows = useCallback(() => {
    if (!locId) return;
    setLoadingRows(true);
    inventoryOpsApi
      .listStock(workspaceId, { locationId: locId, status: 'ALL', page: 1, pageSize: 100 })
      .then((res) => {
        setRows(res.items || []);
        setCounts({});
      })
      .catch(() => setRows([]))
      .finally(() => setLoadingRows(false));
  }, [workspaceId, locId]);

  useEffect(loadLocationRows, [loadLocationRows]);

  const submitPhysicalCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || !locId) return;
    setCountError(null);
    setCountNotice(null);

    const trimmedNote = notes.trim() || `Physical count reconciliation (${new Date().toISOString().slice(0, 10)})`;
    const increases: Array<{ itemId: string; variantId?: string; quantity: string }> = [];
    const decreases: Array<{ itemId: string; variantId?: string; quantity: string }> = [];

    for (const row of rows) {
      const k = `${row.item.id}:${row.variant?.id || ''}`;
      const raw = (counts[k] || '').trim();
      if (!raw) continue;
      const errMsg = validatePositiveDecimalInput(raw, { allowZero: true, label: `Counted qty for ${row.item.name}` });
      if (errMsg) {
        setCountError(errMsg);
        return;
      }
      const delta = Number(raw) - Number(row.available);
      if (delta === 0) continue;
      const absDelta = Math.abs(delta).toFixed(6).replace(/\.?0+$/, '');
      if (delta > 0) {
        increases.push({ itemId: row.item.id, variantId: row.variant?.id || undefined, quantity: absDelta });
      } else {
        decreases.push({ itemId: row.item.id, variantId: row.variant?.id || undefined, quantity: absDelta });
      }
    }

    if (increases.length === 0 && decreases.length === 0) {
      setCountError('Enter counted quantities that differ from server available stock on at least one row.');
      return;
    }

    inFlightRef.current = true;
    setPostingCount(true);
    try {
      let posted = 0;
      if (increases.length > 0) {
        const incBody = {
          locationId: locId,
          direction: 'INCREASE' as const,
          reasonCode: 'COUNT_DISCREPANCY' as const,
          stockState: 'AVAILABLE' as const,
          notes: trimmedNote,
          lines: increases,
        };
        await inventoryOpsApi.postAdjustment(workspaceId, {
          idempotencyKey: keyIncRef.current.keyFor(incBody),
          ...incBody,
        });
        keyIncRef.current.onSuccess();
        posted++;
      }
      if (decreases.length > 0) {
        const decBody = {
          locationId: locId,
          direction: 'DECREASE' as const,
          reasonCode: 'COUNT_DISCREPANCY' as const,
          stockState: 'AVAILABLE' as const,
          notes: trimmedNote,
          lines: decreases,
        };
        await inventoryOpsApi.postAdjustment(workspaceId, {
          idempotencyKey: keyDecRef.current.keyFor(decBody),
          ...decBody,
        });
        keyDecRef.current.onSuccess();
        posted++;
      }
      setNotes('');
      setCountNotice(`Physical count adjustment${posted > 1 ? 's' : ''} posted cleanly to the ledger.`);
      loadLocationRows();
      runAudit();
      onChanged();
    } catch (err) {
      keyIncRef.current.onError(err);
      keyDecRef.current.onError(err);
      setCountError(extractStockError(err, 'Reconciliation adjustment failed.').message);
    } finally {
      inFlightRef.current = false;
      setPostingCount(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className={cn(premiumCard, 'space-y-3 p-4')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Ledger &amp; balance integrity audit</h3>
            <p className="text-xs text-muted-foreground">
              Server-side invariant verification across ledger movements, location balances, valuation pools, reservations, transit, and custody.
            </p>
          </div>
          {canAudit && (
            <Button size="sm" variant="outline" onClick={runAudit} loading={auditLoading}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Re-verify
            </Button>
          )}
        </div>

        {!canAudit ? (
          <p className="text-xs text-muted-foreground">
            Requires <code className="font-mono">inventory.reconciliation.read</code> permission.
          </p>
        ) : auditLoading ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : auditError ? (
          <p role="alert" className="text-xs text-destructive-ink">{auditError}</p>
        ) : audit ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {audit.healthy ? (
                <StatusPill tone="success">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Healthy · 0 critical findings
                </StatusPill>
              ) : (
                <StatusPill tone="danger">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden /> Findings detected
                </StatusPill>
              )}
              <span className="font-mono text-xs text-muted-foreground">{audit.runReference}</span>
              <span className="text-xs text-muted-foreground">Checked {new Date(audit.verifiedAt).toLocaleString()}</span>
            </div>
            {audit.findings.length > 0 && (
              <ul className="space-y-2">
                {audit.findings.map((f, i) => (
                  <li key={`${f.type}:${i}`} className="rounded-xl border border-border bg-background/60 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-foreground">{f.type}</span>
                      <StatusPill tone={f.severity === 'CRITICAL' ? 'danger' : 'warning'}>{f.severity}</StatusPill>
                    </div>
                    <p className="mt-1 tabular-nums text-muted-foreground">
                      Expected: {formatQty(f.expected)} · Observed: {formatQty(f.observed)}
                    </p>
                    <p className="mt-1 text-foreground">{f.recommendation}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </section>

      {canAdjust && (
        <section className={cn(premiumCard, 'space-y-3 p-4')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Physical stock reconciliation (cycle count)</h3>
              <p className="text-xs text-muted-foreground">
                Compare physical bin counts against available server stock and post explicit count discrepancy adjustments.
              </p>
            </div>
            <select
              aria-label="Reconciliation location"
              value={locId}
              onChange={(e) => setLocId(e.target.value)}
              className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
            >
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>

          {countNotice && <p className="rounded-lg bg-success/10 p-2.5 text-xs text-success-ink">{countNotice}</p>}
          {countError && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive-ink">{countError}</p>}

          {loadingRows ? (
            <Skeleton className="h-32 rounded-xl" />
          ) : rows.length === 0 ? (
            <p className="text-xs text-muted-foreground">No item balances found at this location yet.</p>
          ) : (
            <form onSubmit={submitPhysicalCount} className="space-y-3">
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="p-2.5 font-medium">Item</th>
                      <th className="p-2.5 text-right font-medium">Server available</th>
                      <th className="p-2.5 text-right font-medium">Reserved</th>
                      <th className="p-2.5 text-right font-medium">Counted available</th>
                      <th className="p-2.5 text-right font-medium">Variance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {rows.map((r) => {
                      const k = `${r.item.id}:${r.variant?.id || ''}`;
                      const raw = counts[k] ?? '';
                      const parsed = raw.trim() && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw.trim()) - Number(r.available) : null;
                      return (
                        <tr key={k}>
                          <td className="p-2.5 font-medium text-foreground">
                            {r.item.name} <span className="text-muted-foreground">({r.item.baseUom})</span>
                          </td>
                          <td className="p-2.5 text-right">{formatQty(r.available)}</td>
                          <td className="p-2.5 text-right text-warning-ink">{formatQty(r.reserved)}</td>
                          <td className="p-2.5 text-right">
                            <input
                              aria-label={`Counted quantity for ${r.item.name}`}
                              type="text"
                              inputMode="decimal"
                              placeholder={r.available}
                              value={raw}
                              onChange={(e) => setCounts((prev) => ({ ...prev, [k]: e.target.value }))}
                              className="h-8 w-28 rounded-md border border-border bg-background px-2 text-right tabular-nums"
                            />
                          </td>
                          <td className={cn('p-2.5 text-right font-semibold', parsed === null || parsed === 0 ? 'text-muted-foreground' : parsed > 0 ? 'text-success-ink' : 'text-destructive-ink')}>
                            {parsed === null ? '—' : parsed > 0 ? `+${parsed}` : String(parsed)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  aria-label="Reconciliation count notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional count sheet reference or note"
                  className="h-9 min-w-[240px] flex-1 rounded-lg border border-border bg-background px-3 text-xs"
                />
                <Button type="submit" size="sm" loading={postingCount} disabled={postingCount}>
                  Post count variances
                </Button>
              </div>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
