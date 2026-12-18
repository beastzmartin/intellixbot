'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ClipboardList, Plus } from 'lucide-react';
import { FeatureOffNotice, InventoryNav, useInventoryFeatures } from '@/components/inventory/InventoryNav';
import { EmptyState, PageHero, PremiumPage, StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  formatMoney,
  formatQty,
  inventoryOpsApi,
  newIdempotencyKey,
  type MaterialRequestDetail,
  type MaterialRequestSummary,
} from '@/lib/api/inventory-ops.api';
import { resourcesApi, type InventoryItem, type ResourceLocation } from '@/lib/api/resources.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const STATUS: Record<string, { label: string; tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger' | 'primary' }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  PENDING_APPROVAL: { label: 'Waiting for approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'info' },
  PARTIALLY_ISSUED: { label: 'Partly issued', tone: 'info' },
  ISSUED: { label: 'Issued', tone: 'primary' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  CLOSED: { label: 'Closed', tone: 'success' },
};
const statusOf = (s: string) => STATUS[s] || { label: s.replace(/_/g, ' ').toLowerCase(), tone: 'neutral' as const };

export default function RequestsRoute() {
  return <RequestsPage />;
}

function RequestsPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const features = useInventoryFeatures();
  const params = useSearchParams();
  const owner = Boolean(activeWorkspace?.isOwner);
  const can = (p: string) => owner || hasPermission(p);
  const [items, setItems] = useState<MaterialRequestSummary[] | null>(null);
  const [status, setStatus] = useState('');
  const [mine, setMine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(params?.get('id') || null);
  const [creating, setCreating] = useState(params?.get('new') === '1');
  const seq = useRef(0);

  const on = features.enabled.has('inventory_task_materials');

  const load = useCallback(() => {
    if (!activeWorkspaceId || !on) return;
    const n = ++seq.current;
    setError(null);
    inventoryOpsApi
      .listRequests(activeWorkspaceId, { status: status || undefined, mine })
      .then((r) => n === seq.current && setItems(r.items))
      .catch((e: any) => n === seq.current && setError(e?.detail || e?.message || 'Requests could not be loaded.'));
  }, [activeWorkspaceId, on, status, mine]);

  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

  return (
    <PremiumPage width="max-w-6xl">
      <PageHero
        icon={ClipboardList}
        crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Material requests' }]}
        title="Material requests"
        description="Materials asked for by the team, their approval, what was issued and what is still in someone's hands."
        actions={
          on && can('inventory.materials.request') ? (
            <Button onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden /> New request
            </Button>
          ) : null
        }
      />
      <InventoryNav />
      {!features.loaded ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : !on ? (
        <FeatureOffNotice feature="inventory_task_materials" label="Task materials" />
      ) : (
        <section className={cn(premiumCard, 'p-0')}>
          <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm">
              <option value="">Any status</option>
              {Object.entries(STATUS).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
            <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="h-4 w-4" /> Only mine
            </label>
          </div>
          {error ? (
            <p role="alert" className="p-6 text-sm text-destructive-ink">{error}</p>
          ) : items === null ? (
            <div className="space-y-2 p-4">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div>
          ) : items.length === 0 ? (
            <EmptyState icon={ClipboardList} title="No material requests" description={status || mine ? 'Nothing matches these filters.' : 'Requests created from tasks or here will be listed.'} className="m-4" />
          ) : (
            <ul className="divide-y divide-border">
              {items.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setOpenId(r.id)} className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
                    <span className="min-w-0">
                      <span className="font-mono text-sm font-medium text-foreground">{r.reference}</span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {r.lineCount} {r.lineCount === 1 ? 'item' : 'items'} · {r.priority.toLowerCase()} priority · {new Date(r.createdAt).toLocaleDateString()}
                      </span>
                      {(r.linesAwaitingIssue > 0 || r.linesUnreconciled > 0) && (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {r.linesAwaitingIssue > 0 ? `${r.linesAwaitingIssue} to issue` : ''}
                          {r.linesAwaitingIssue > 0 && r.linesUnreconciled > 0 ? ' · ' : ''}
                          {r.linesUnreconciled > 0 ? `${r.linesUnreconciled} not yet accounted for` : ''}
                        </span>
                      )}
                    </span>
                    <StatusPill tone={statusOf(r.status).tone}>{statusOf(r.status).label}</StatusPill>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {openId && activeWorkspaceId && <RequestDrawer ws={activeWorkspaceId} id={openId} onClose={() => setOpenId(null)} onChanged={load} can={can} />}
      {creating && activeWorkspaceId && (
        <NewRequestDialog
          ws={activeWorkspaceId}
          initialItemId={params?.get('item') || undefined}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            load();
            setOpenId(id);
          }}
        />
      )}
    </PremiumPage>
  );
}

function RequestDrawer({ ws, id, onClose, onChanged, can }: { ws: string; id: string; onClose: () => void; onChanged: () => void; can: (p: string) => boolean }) {
  const { user } = useAuth();
  const [mr, setMr] = useState<MaterialRequestDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // One key per action attempt; a retry after a network error reuses it so nothing runs twice.
  const keys = useRef<Record<string, string>>({});

  const load = useCallback(() => {
    inventoryOpsApi.getRequest(ws, id).then(setMr).catch((e: any) => setError(e?.detail || e?.message || 'Request not found.'));
  }, [ws, id]);
  useEffect(load, [load]);

  const run = async (name: string, fn: (key: string) => Promise<MaterialRequestDetail>) => {
    setBusy(name);
    setError(null);
    keys.current[name] = keys.current[name] || newIdempotencyKey(name);
    try {
      const next = await fn(keys.current[name]);
      delete keys.current[name];
      setMr(next);
      onChanged();
    } catch (e: any) {
      // Business refusals get a fresh key next time; the server did not apply them.
      if (e?.status && e.status < 500) delete keys.current[name];
      setError(e?.detail || e?.message || 'The action was not completed.');
    } finally {
      setBusy(null);
    }
  };

  const mineRequest = mr && user?.id === mr.requesterId;
  const sum = (k: 'pendingHandover' | 'outstandingToIssue' | 'inCustody') => (mr ? mr.lines.some((l) => l[k] !== '0') : false);

  return (
    <Dialog isOpen onClose={onClose} variant="side" title={mr ? `Request ${mr.reference}` : 'Material request'} description={mr ? statusOf(mr.status).label : undefined}>
      <div className="space-y-4 p-5">
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive-ink">{error}</p>}
        {!mr ? (
          !error && <Skeleton className="h-40 rounded-xl" />
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs text-muted-foreground">Status</dt><dd><StatusPill tone={statusOf(mr.status).tone}>{statusOf(mr.status).label}</StatusPill></dd></div>
              <div><dt className="text-xs text-muted-foreground">Handled as</dt><dd>{mr.accountingModel === 'CUSTODY' ? 'Held by the requester until used' : 'Used when issued'}</dd></div>
              {mr.reason && <div className="col-span-2"><dt className="text-xs text-muted-foreground">Reason</dt><dd>{mr.reason}</dd></div>}
            </dl>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <caption className="sr-only">Lines</caption>
                <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Item</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Asked</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Approved</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Issued</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Used</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Held</th>
                  </tr>
                </thead>
                <tbody>
                  {mr.lines.map((l) => (
                    <tr key={l.id} className="border-t border-border/60">
                      <td className="px-3 py-2">
                        <div className="font-medium">{l.item.name}</div>
                        <div className="text-xs text-muted-foreground">{l.item.itemCode} · {l.item.baseUom}</div>
                        {l.consumedCost !== undefined && l.consumedCost !== '0' && <div className="text-xs text-muted-foreground">Used cost {formatMoney(l.consumedCost, 'INR')}</div>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.requested)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.approved)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.issued)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.consumed)}{l.wasted !== '0' ? ` (+${formatQty(l.wasted)} wasted)` : ''}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.inCustody)}{l.pendingHandover !== '0' ? ` (+${formatQty(l.pendingHandover)} to confirm)` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap gap-2">
              {mr.status === 'DRAFT' && mineRequest && (
                <Button loading={busy === 'submit'} onClick={() => run('submit', (k) => inventoryOpsApi.requestCommand(ws, id, 'submit', { idempotencyKey: k }))}>Submit</Button>
              )}
              {mr.status === 'PENDING_APPROVAL' && !mineRequest && can('inventory.materials.approve') && (
                <>
                  <Button loading={busy === 'approve'} onClick={() => run('approve', () => inventoryOpsApi.decideRequest(ws, id, 'APPROVE'))}>Approve</Button>
                  <Button variant="outline" loading={busy === 'reject'} onClick={() => run('reject', () => inventoryOpsApi.decideRequest(ws, id, 'REJECT'))}>Reject</Button>
                </>
              )}
              {sum('outstandingToIssue') && can('inventory.materials.issue') && (
                <Button loading={busy === 'issue'} onClick={() => run('issue', (k) => inventoryOpsApi.requestCommand(ws, id, 'issue', { idempotencyKey: k }))}>Issue outstanding</Button>
              )}
              {sum('pendingHandover') && mineRequest && (
                <Button loading={busy === 'ack'} onClick={() => run('ack', (k) => inventoryOpsApi.requestCommand(ws, id, 'acknowledge', { idempotencyKey: k }))}>I received these</Button>
              )}
              {['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(mr.status) && mineRequest && !mr.lines.some((l) => l.issued !== '0') && (
                <Button variant="outline" loading={busy === 'cancel'} onClick={() => run('cancel', (k) => inventoryOpsApi.requestCommand(ws, id, 'cancel', { idempotencyKey: k }))}>Cancel request</Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">Quantities are in each item&apos;s base unit. Recording use and returns is done from the task or the mobile app.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}

function NewRequestDialog({ ws, initialItemId, onClose, onCreated }: { ws: string; initialItemId?: string; onClose: () => void; onCreated: (id: string) => void }) {
  const [locations, setLocations] = useState<ResourceLocation[]>([]);
  const [sourceLocationId, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<InventoryItem[]>([]);
  const [lines, setLines] = useState<Array<{ item: Pick<InventoryItem, 'id' | 'name' | 'itemCode'>; quantity: string }>>([]);
  const [reason, setReason] = useState('');
  const [submit, setSubmit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey('mr'));

  useEffect(() => {
    resourcesApi.listLocations(ws).then((l) => {
      const stock = l.filter((x) => x.isStockHolding);
      setLocations(stock);
      if (stock[0]) setSource(stock[0].id);
    }).catch(() => setLocations([]));
    if (initialItemId) {
      resourcesApi.getItem?.(ws, initialItemId).then((i: any) => i && setLines([{ item: i, quantity: '1' }])).catch(() => undefined);
    }
  }, [ws, initialItemId]);

  useEffect(() => {
    if (search.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      resourcesApi.listItems(ws, { search: search.trim(), limit: 8 }).then((r) => setFound(r.items || [])).catch(() => setFound([]));
    }, 250);
    return () => clearTimeout(t);
  }, [ws, search]);

  const valid = sourceLocationId && lines.length > 0 && lines.every((l) => /^\d+(\.\d{1,10})?$/.test(l.quantity) && !/^0+(\.0+)?$/.test(l.quantity));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await inventoryOpsApi.createRequest(ws, { idempotencyKey: key.current, sourceLocationId, reason: reason.trim() || undefined, lines: lines.map((l) => ({ itemId: l.item.id, quantity: l.quantity })) });
      if (submit) await inventoryOpsApi.requestCommand(ws, created.id, 'submit', { idempotencyKey: `${key.current}:submit` });
      onCreated(created.id);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The request was not saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} title="New material request" description="Ask for materials from a store. Quantities are in each item's base unit.">
      <div className="space-y-4 p-5">
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">From store</span>
          <select value={sourceLocationId} onChange={(e) => setSource(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3">
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <div>
          <label htmlFor="mr-item-search" className="mb-1 block text-xs font-medium text-muted-foreground">Add an item</label>
          <Input id="mr-item-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type an item name or code" />
          {found.length > 0 && (
            <ul className="mt-1 max-h-48 overflow-auto rounded-lg border border-border">
              {found.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                    onClick={() => {
                      if (!lines.some((l) => l.item.id === i.id)) setLines((ls) => [...ls, { item: i, quantity: '1' }]);
                      setSearch('');
                      setFound([]);
                    }}
                  >
                    {i.name} <span className="text-xs text-muted-foreground">{i.itemCode}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {lines.length > 0 && (
          <ul className="space-y-2">
            {lines.map((l, idx) => (
              <li key={l.item.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm">{l.item.name}</span>
                <Input
                  aria-label={`Quantity of ${l.item.name}`}
                  inputMode="decimal"
                  value={l.quantity}
                  onChange={(e) => setLines((ls) => ls.map((x, j) => (j === idx ? { ...x, quantity: e.target.value.trim() } : x)))}
                  className="w-28 text-right tabular-nums"
                />
                <Button variant="ghost" size="sm" onClick={() => setLines((ls) => ls.filter((_, j) => j !== idx))}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Reason (optional)</span>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </label>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={submit} onChange={(e) => setSubmit(e.target.checked)} className="h-4 w-4" /> Send for approval now
        </label>
        {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button disabled={!valid} loading={busy} onClick={save}>{submit ? 'Create and send' : 'Save draft'}</Button>
        </div>
      </div>
    </Dialog>
  );
}
