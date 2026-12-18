'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BookmarkCheck,
  Boxes,
  CalendarClock,
  ClipboardCheck,
  Coins,
  History,
  Layers,
  PackageX,
  RefreshCw,
  ScanLine,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Wallet,
} from 'lucide-react';
import { FeatureOffNotice, InventoryNav, useInventoryFeatures } from '@/components/inventory/InventoryNav';
import {
  EmptyState,
  PageHero,
  PremiumPage,
  SegmentedTabs,
  StatCard,
  StatusPill,
  premiumCard,
} from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  formatMoney,
  formatQty,
  inventoryOpsApi,
  type StockOverview,
  type StockPage,
  type StockReservation,
} from '@/lib/api/inventory-ops.api';
import { resourcesApi, type ResourceLocation } from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { StockItemDrawer } from '@/components/inventory/stock/StockItemDrawer';
import { StockLedgerAndAuditPanel } from '@/components/inventory/stock/StockLedgerAndAuditPanel';
import { StockPostingDialog, type StockOperationKind } from '@/components/inventory/stock/StockPostingDialog';
import { StockReservationsPanel } from '@/components/inventory/stock/StockReservationsPanel';
import { StockTransfersPanel } from '@/components/inventory/stock/StockTransfersPanel';
import { TransactionDetailDialog } from '@/components/inventory/stock/TransactionDetailDialog';
import {
  PointInTimeHistoryPanel,
  StockReconciliationPanel,
  ValuationAndWastagePanel,
} from '@/components/inventory/stock/StockInsightsPanels';
import { extractStockError } from '@/components/inventory/stock/stock-constants';

type StockTab =
  | 'overview'
  | 'ledger'
  | 'transfers'
  | 'reservations'
  | 'valuation'
  | 'history'
  | 'reconciliation';

const PAGE_SIZE = 50;
const STATUS_LABEL: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  IN_STOCK: { label: 'In stock', tone: 'success' },
  LOW_STOCK: { label: 'Low', tone: 'warning' },
  OUT_OF_STOCK: { label: 'Out', tone: 'danger' },
};

const VALID_TABS = new Set<StockTab>([
  'overview',
  'ledger',
  'transfers',
  'reservations',
  'valuation',
  'history',
  'reconciliation',
]);

export default function StockOperationsPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const features = useInventoryFeatures();
  const searchParams = useSearchParams();
  const owner = Boolean(activeWorkspace?.isOwner);
  const can = useCallback((p: string) => owner || hasPermission(p), [owner, hasPermission]);

  const initialTabParam = searchParams.get('tab') as StockTab | null;
  const [tab, setTab] = useState<StockTab>(
    initialTabParam && VALID_TABS.has(initialTabParam) ? initialTabParam : 'overview',
  );

  const [overview, setOverview] = useState<StockOverview | null>(null);
  const [page, setPage] = useState<StockPage | null>(null);
  const [locations, setLocations] = useState<ResourceLocation[]>([]);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [locationId, setLocationId] = useState(searchParams.get('location') || '');
  const [status, setStatus] = useState('ALL');
  const [pageNo, setPageNo] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(searchParams.get('item'));
  const [selectedTxId, setSelectedTxId] = useState<string | null>(searchParams.get('tx'));
  const [postingOp, setPostingOp] = useState<{
    kind: StockOperationKind;
    itemId?: string;
    locationId?: string;
    reservation?: StockReservation | null;
  } | null>(() => {
    const op = searchParams.get('op') as StockOperationKind | null;
    if (op && ['opening', 'receipt', 'issue', 'adjustment', 'condition'].includes(op)) {
      return {
        kind: op,
        itemId: searchParams.get('item') || undefined,
        locationId: searchParams.get('location') || undefined,
      };
    }
    return null;
  });

  const [transferNewIntent, setTransferNewIntent] = useState<{
    itemId?: string;
    sourceLocationId?: string;
  } | null>(
    searchParams.get('newTransfer') === '1'
      ? { itemId: searchParams.get('item') || undefined, sourceLocationId: searchParams.get('location') || undefined }
      : null,
  );
  const [reservationNewIntent, setReservationNewIntent] = useState<{
    itemId?: string;
    locationId?: string;
  } | null>(
    searchParams.get('newReservation') === '1'
      ? { itemId: searchParams.get('item') || undefined, locationId: searchParams.get('location') || undefined }
      : null,
  );

  const [refreshTick, setRefreshTick] = useState(0);
  const triggerRefresh = useCallback(() => setRefreshTick((n) => n + 1), []);
  const reqSeq = useRef(0);

  // Sync deep-link params when navigating from scan page or drawer links
  useEffect(() => {
    const t = searchParams.get('tab') as StockTab | null;
    if (t && VALID_TABS.has(t)) setTab(t);
    const itm = searchParams.get('item');
    if (itm) setSelectedItemId(itm);
    const loc = searchParams.get('location');
    if (loc) setLocationId(loc);
    const tx = searchParams.get('tx');
    if (tx) setSelectedTxId(tx);
  }, [searchParams]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setPageNo(1), [query, locationId, status, activeWorkspaceId]);

  const stockOn = features.enabled.has('inventory_stock_ledger');
  const transfersOn = features.enabled.has('inventory_transfers');
  const reservationsOn = features.enabled.has('inventory_reservations');

  useEffect(() => {
    if (!activeWorkspaceId || !stockOn) return;
    let alive = true;
    resourcesApi
      .listLocations(activeWorkspaceId)
      .then((l) => alive && setLocations(l.filter((x) => x.isStockHolding && x.status !== 'ARCHIVED')))
      .catch(() => alive && setLocations([]));
    return () => {
      alive = false;
    };
  }, [activeWorkspaceId, stockOn]);

  useEffect(() => {
    if (!activeWorkspaceId || !stockOn) return;
    const seq = ++reqSeq.current;
    setLoading(true);
    setError(null);
    Promise.all([
      inventoryOpsApi.overview(activeWorkspaceId, locationId || undefined),
      inventoryOpsApi.listStock(activeWorkspaceId, {
        search: query || undefined,
        locationId: locationId || undefined,
        status,
        page: pageNo,
        pageSize: PAGE_SIZE,
      }),
    ])
      .then(([o, p]) => {
        if (seq !== reqSeq.current) return;
        setOverview(o);
        setPage(p);
      })
      .catch((e) => seq === reqSeq.current && setError(extractStockError(e, 'Stock could not be loaded.').message))
      .finally(() => seq === reqSeq.current && setLoading(false));
  }, [activeWorkspaceId, stockOn, query, locationId, status, pageNo, refreshTick]);

  const value = useMemo(() => {
    const entries = Object.entries(overview?.ownedValueByCurrency || {});
    if (!entries.length) return null;
    return entries.map(([c, v]) => formatMoney(v, c)).join(' · ');
  }, [overview]);

  const pages = page ? Math.max(1, Math.ceil(page.total / page.pageSize)) : 1;

  const canOpening = can('inventory.stock.opening');
  const canReceive = can('inventory.stock.receive');
  const canIssue = can('inventory.stock.issue');
  const canAdjust = can('inventory.stock.adjust');
  const canRelease = can('inventory.stock.release');
  const canSeeCosts = can('inventory.costs.read');
  const canSeeLedger = can('inventory.ledger.read');
  const canReturn = can('inventory.stock.return');
  const canReverse = can('inventory.stock.reverse');
  const canAudit = can('inventory.reconciliation.read');

  const tabItems = useMemo(
    () => [
      { id: 'overview' as StockTab, label: 'Availability', icon: Boxes },
      ...(canSeeLedger ? [{ id: 'ledger' as StockTab, label: 'Movement ledger', icon: History }] : []),
      { id: 'transfers' as StockTab, label: 'Transfers', icon: ArrowLeftRight },
      { id: 'reservations' as StockTab, label: 'Reservations', icon: BookmarkCheck },
      ...(canSeeCosts || canSeeLedger ? [{ id: 'valuation' as StockTab, label: 'Valuation & wastage', icon: Coins }] : []),
      ...(canSeeLedger ? [{ id: 'history' as StockTab, label: 'Point-in-time', icon: CalendarClock }] : []),
      ...(canAudit || canAdjust ? [{ id: 'reconciliation' as StockTab, label: 'Reconciliation', icon: ClipboardCheck }] : []),
    ],
    [canSeeLedger, canSeeCosts, canAudit, canAdjust],
  );

  return (
    <PremiumPage width="max-w-7xl">
      <PageHero
        icon={Boxes}
        crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Stock operations' }]}
        title="Stock & ledger operations"
        description="Real-time physical, reserved and available quantities backed atomically by the immutable ledger."
        actions={
          <div className="flex flex-wrap gap-2">
            {stockOn && canReceive && (
              <Button
                size="sm"
                onClick={() => setPostingOp({ kind: 'receipt', locationId: locationId || undefined })}
              >
                <ArrowDownLeft className="mr-1.5 h-4 w-4" aria-hidden /> Receive stock
              </Button>
            )}
            {stockOn && canIssue && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPostingOp({ kind: 'issue', locationId: locationId || undefined })}
              >
                <ArrowUpRight className="mr-1.5 h-4 w-4" aria-hidden /> Issue stock
              </Button>
            )}
            <Link href="/inventory/scan">
              <Button size="sm" variant="outline">
                <ScanLine className="mr-1.5 h-4 w-4" aria-hidden /> Scan
              </Button>
            </Link>
          </div>
        }
      />
      <InventoryNav />

      {!features.loaded ? (
        <Skeleton className="h-44 rounded-2xl" />
      ) : !stockOn ? (
        <FeatureOffNotice feature="inventory_stock_ledger" label="Stock tracking" />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs
              label="Stock sections"
              items={tabItems}
              value={tab}
              onChange={setTab}
            />

            <div className="flex flex-wrap gap-1.5">
              {canOpening && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPostingOp({ kind: 'opening', locationId: locationId || undefined })}
                >
                  Opening balance
                </Button>
              )}
              {canAdjust && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPostingOp({ kind: 'adjustment', locationId: locationId || undefined })}
                >
                  <SlidersHorizontal className="mr-1 h-3.5 w-3.5" aria-hidden /> Adjustment / Wastage
                </Button>
              )}
              {(canAdjust || canRelease) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPostingOp({ kind: 'condition', locationId: locationId || undefined })}
                >
                  <Layers className="mr-1 h-3.5 w-3.5" aria-hidden /> Condition state
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={triggerRefresh} aria-label="Refresh stock">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </div>
          </div>

          {tab === 'overview' && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <StatCard label="Items in stock" value={overview ? overview.itemsInStock : '—'} icon={Boxes} loading={loading && !overview} />
                <StatCard label="Low stock" value={overview ? overview.lowStockPositions : '—'} tone="warning" icon={AlertTriangle} loading={loading && !overview} />
                <StatCard label="Out of stock" value={overview ? overview.outOfStockPositions : '—'} tone="danger" icon={PackageX} loading={loading && !overview} />
                <StatCard
                  label="Restricted / Transit"
                  value={overview ? overview.restrictedPositions : '—'}
                  hint={overview ? `${overview.transfersInTransit} transfer(s) in transit` : undefined}
                  tone="info"
                  icon={ArrowLeftRight}
                  loading={loading && !overview}
                />
                {value !== null ? (
                  <StatCard label="Owned value" value={value} tone="primary" icon={Wallet} loading={loading && !overview} />
                ) : (
                  <StatCard label="Open reservations" value={overview ? overview.openReservations : '—'} hint={overview ? `${overview.reservedPositions} line(s) reserved` : undefined} tone="success" icon={ShieldAlert} loading={loading && !overview} />
                )}
              </div>

              <section className={cn(premiumCard, 'overflow-hidden p-0')}>
                <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
                  <div className="relative min-w-[200px] flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input
                      className="pl-9"
                      placeholder="Search item name or code…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      aria-label="Search stock"
                    />
                  </div>
                  <select
                    aria-label="Location filter"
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
                    aria-label="Availability filter"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
                  >
                    <option value="ALL">All balances</option>
                    <option value="IN_STOCK">In stock</option>
                    <option value="LOW">Low stock</option>
                    <option value="OUT">Out of stock</option>
                  </select>
                </div>

                {error ? (
                  <p role="alert" className="p-6 text-sm text-destructive-ink">{error}</p>
                ) : loading && !page ? (
                  <div className="space-y-2 p-4">
                    {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}
                  </div>
                ) : !page || page.items.length === 0 ? (
                  <EmptyState
                    icon={Boxes}
                    title="No stock balances found"
                    description={
                      query || locationId || status !== 'ALL'
                        ? 'Try clearing or widening your filters.'
                        : 'Post opening stock or a stock receipt to populate location balances.'
                    }
                    action={
                      canReceive ? (
                        <Button size="sm" onClick={() => setPostingOp({ kind: 'receipt' })}>
                          <ArrowDownLeft className="mr-1.5 h-4 w-4" aria-hidden /> Post stock receipt
                        </Button>
                      ) : undefined
                    }
                    className="m-4"
                  />
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                          <tr>
                            <th className="p-3 font-medium">Item</th>
                            <th className="p-3 font-medium">Location</th>
                            <th className="p-3 text-right font-medium">Physical</th>
                            <th className="p-3 text-right font-medium">Reserved</th>
                            <th className="p-3 text-right font-medium">Available</th>
                            <th className="p-3 text-right font-medium">Transit / Held</th>
                            <th className="p-3 font-medium">Health</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border tabular-nums">
                          {page.items.map((r) => {
                            const st = STATUS_LABEL[r.status] || { label: r.status, tone: 'neutral' as const };
                            const held = Number(r.pendingInspection || 0) + Number(r.quarantined || 0) + Number(r.damaged || 0);
                            return (
                              <tr
                                key={`${r.item.id}:${r.variant?.id || ''}:${r.location.id}`}
                                className="cursor-pointer transition-colors hover:bg-muted/40"
                                onClick={() => setSelectedItemId(r.item.id)}
                              >
                                <td className="p-3">
                                  <div className="font-medium text-foreground">
                                    {r.item.name}
                                    {r.variant?.name ? <span className="text-xs text-muted-foreground"> · {r.variant.name}</span> : null}
                                  </div>
                                  <div className="text-xs text-muted-foreground">{r.item.itemCode} · {r.item.baseUom}</div>
                                </td>
                                <td className="p-3 text-foreground">
                                  {r.location.name}
                                  {canSeeCosts && r.averageUnitCost && (
                                    <div className="text-[11px] text-muted-foreground">
                                      Avg: {formatMoney(r.averageUnitCost, r.currency)}
                                    </div>
                                  )}
                                </td>
                                <td className="p-3 text-right font-medium text-foreground">{formatQty(r.physical)}</td>
                                <td className="p-3 text-right text-warning-ink">{formatQty(r.reserved)}</td>
                                <td className="p-3 text-right font-semibold text-success-ink">{formatQty(r.available)}</td>
                                <td className="p-3 text-right text-xs text-muted-foreground">
                                  {Number(r.incomingInTransit) > 0 ? `${formatQty(r.incomingInTransit)} transit` : ''}
                                  {Number(r.incomingInTransit) > 0 && held > 0 ? ' · ' : ''}
                                  {held > 0 ? `${formatQty(String(held))} held` : Number(r.incomingInTransit) === 0 ? '—' : ''}
                                </td>
                                <td className="p-3">
                                  <StatusPill tone={st.tone}>{st.label}</StatusPill>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {pages > 1 && (
                      <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                        <span>Page {page.page} of {pages} ({page.total} balance rows)</span>
                        <div className="flex gap-2">
                          <Button size="sm" variant="outline" disabled={pageNo <= 1} onClick={() => setPageNo((p) => p - 1)}>
                            Previous
                          </Button>
                          <Button size="sm" variant="outline" disabled={pageNo >= pages} onClick={() => setPageNo((p) => p + 1)}>
                            Next
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </section>
            </>
          )}

          {tab === 'ledger' && activeWorkspaceId && (
            <StockLedgerAndAuditPanel
              key={`ledger-${refreshTick}`}
              workspaceId={activeWorkspaceId}
              locations={locations}
              canSeeCosts={canSeeCosts}
              onOpenTransaction={setSelectedTxId}
            />
          )}

          {tab === 'transfers' && activeWorkspaceId && (
            !transfersOn ? (
              <FeatureOffNotice feature="inventory_transfers" label="Multi-location transfers" />
            ) : (
              <StockTransfersPanel
                workspaceId={activeWorkspaceId}
                locations={locations}
                can={can}
                initialTransferId={searchParams.get('transferId')}
                openNew={Boolean(transferNewIntent)}
                initialItemId={transferNewIntent?.itemId}
                initialSourceLocationId={transferNewIntent?.sourceLocationId}
                onChanged={() => {
                  setTransferNewIntent(null);
                  triggerRefresh();
                }}
                onOpenTransaction={setSelectedTxId}
              />
            )
          )}

          {tab === 'reservations' && activeWorkspaceId && (
            !reservationsOn ? (
              <FeatureOffNotice feature="inventory_reservations" label="Stock reservations" />
            ) : (
              <StockReservationsPanel
                workspaceId={activeWorkspaceId}
                locations={locations}
                can={can}
                initialReservationId={searchParams.get('reservationId')}
                openNew={Boolean(reservationNewIntent)}
                initialItemId={reservationNewIntent?.itemId}
                initialLocationId={reservationNewIntent?.locationId}
                onChanged={() => {
                  setReservationNewIntent(null);
                  triggerRefresh();
                }}
                onFulfilReservation={(r) =>
                  setPostingOp({
                    kind: 'issue',
                    itemId: r.item.id,
                    locationId: r.location.id,
                    reservation: r,
                  })
                }
              />
            )
          )}

          {tab === 'valuation' && activeWorkspaceId && (
            <ValuationAndWastagePanel
              key={`val-${refreshTick}`}
              workspaceId={activeWorkspaceId}
              canSeeCosts={canSeeCosts}
              canSeeLedger={canSeeLedger}
            />
          )}

          {tab === 'history' && activeWorkspaceId && (
            <PointInTimeHistoryPanel workspaceId={activeWorkspaceId} locations={locations} />
          )}

          {tab === 'reconciliation' && activeWorkspaceId && (
            <StockReconciliationPanel
              workspaceId={activeWorkspaceId}
              locations={locations}
              canAudit={canAudit}
              canAdjust={canAdjust}
              onChanged={triggerRefresh}
            />
          )}
        </div>
      )}

      {selectedItemId && activeWorkspaceId && (
        <StockItemDrawer
          workspaceId={activeWorkspaceId}
          itemId={selectedItemId}
          can={can}
          onClose={() => setSelectedItemId(null)}
          onOpenOperation={(kind, itemId, loc) => {
            setSelectedItemId(null);
            setPostingOp({ kind, itemId, locationId: loc });
          }}
          onOpenTransfer={(itemId, srcLoc) => {
            setSelectedItemId(null);
            setTransferNewIntent({ itemId, sourceLocationId: srcLoc });
            setTab('transfers');
          }}
          onOpenReservation={(itemId, loc) => {
            setSelectedItemId(null);
            setReservationNewIntent({ itemId, locationId: loc });
            setTab('reservations');
          }}
          onOpenTransaction={(txId) => setSelectedTxId(txId)}
        />
      )}

      {selectedTxId && activeWorkspaceId && (
        <TransactionDetailDialog
          workspaceId={activeWorkspaceId}
          transactionId={selectedTxId}
          canSeeCosts={canSeeCosts}
          canReturn={canReturn}
          canReverse={canReverse}
          onClose={() => setSelectedTxId(null)}
          onChanged={triggerRefresh}
          onOpenTransaction={setSelectedTxId}
        />
      )}

      {postingOp && activeWorkspaceId && (
        <StockPostingDialog
          workspaceId={activeWorkspaceId}
          kind={postingOp.kind}
          locations={locations}
          canReleaseRestricted={canRelease}
          canSeeCosts={canSeeCosts}
          initialItemId={postingOp.itemId}
          initialLocationId={postingOp.locationId}
          reservation={postingOp.reservation}
          onClose={() => setPostingOp(null)}
          onPosted={(tx) => {
            setPostingOp(null);
            triggerRefresh();
            setSelectedTxId(tx.id);
          }}
        />
      )}
    </PremiumPage>
  );
}
