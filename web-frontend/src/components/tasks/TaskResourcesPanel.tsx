'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Boxes, Building2, Layers, Plus, Star, X } from 'lucide-react';
import { StatusPill } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { PlanLinesEditor, type PlanLine, toInput, validQty } from '@/components/inventory/PlanLinesEditor';
import { formatMoney, formatQty, newIdempotencyKey } from '@/lib/api/inventory-ops.api';
import { resourcesApi, type ResourceLocation } from '@/lib/api/resources.api';
import {
  READINESS_LABEL,
  taskResourcesApi,
  type ServiceKitSummary,
  type TaskRecordLink,
  type TaskRequirements,
} from '@/lib/api/task-resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

/**
 * Master Prompt 03, Stage 03 — records and planned materials on a task. Renders nothing (and makes
 * no resource calls beyond the module overview) unless the workspace has switched the features on,
 * so ordinary task screens are unchanged. Planning never reserves or moves stock.
 */

const errText = (e: any, fallback: string) => e?.detail || e?.message || fallback;

function useResourceFeatures(workspaceId: string | null) {
  const [state, setState] = useState<{ records: boolean; requirements: boolean; materials: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    setState(null);
    if (!workspaceId) return;
    resourcesApi
      .getModulesOverview(workspaceId)
      .then((o: any) => {
        if (!alive) return;
        const on = (key: string) => {
          const m = o.modules.find((x: any) => x.key === key);
          return new Set<string>(m && m.workspaceStatus === 'ACTIVE' ? m.enabledFeatures : []);
        };
        const rec = on('records');
        const inv = on('inventory');
        setState({ records: rec.has('records_task_links'), requirements: inv.has('inventory_task_requirements'), materials: inv.has('inventory_task_materials') });
      })
      .catch(() => alive && setState({ records: false, requirements: false, materials: false }));
    return () => {
      alive = false;
    };
  }, [workspaceId]);
  return state;
}

export function TaskResourcesPanel({ taskId }: { taskId: string }) {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const features = useResourceFeatures(activeWorkspaceId);
  const owner = Boolean(activeWorkspace?.isOwner);
  const can = (p: string) => owner || hasPermission(p);
  if (!activeWorkspaceId || !features) return null;
  const showRecords = features.records && can('records.read');
  const showMaterials = features.requirements && can('inventory.requirements.read');
  if (!showRecords && !showMaterials) return null;
  return (
    <section aria-label="Task resources" className="space-y-3 rounded-xl border border-border bg-card p-4">
      {showRecords && <LinkedRecords ws={activeWorkspaceId} taskId={taskId} canManage={can('records.task_links.manage')} />}
      {showMaterials && <PlannedMaterials ws={activeWorkspaceId} taskId={taskId} materialsOn={features.materials} />}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Linked records
// ---------------------------------------------------------------------------

function LinkedRecords({ ws, taskId, canManage }: { ws: string; taskId: string; canManage: boolean }) {
  const [links, setLinks] = useState<TaskRecordLink[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    taskResourcesApi
      .taskRecords(ws, taskId)
      .then((r) => setLinks(r.links))
      .catch((e) => setError(errText(e, 'Linked records could not be loaded.')));
  }, [ws, taskId]);
  useEffect(load, [load]);

  const act = async (id: string, fn: () => Promise<{ links: TaskRecordLink[] }>) => {
    setBusy(id);
    setError(null);
    try {
      setLinks((await fn()).links);
    } catch (e) {
      setError(errText(e, 'That did not work.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
          <Building2 className="h-4 w-4 text-primary" aria-hidden /> Customers, sites &amp; equipment
        </h3>
        {canManage && (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setAdding(true)}>
            <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Link record
          </Button>
        )}
      </div>
      {error && <p role="alert" className="mb-2 text-xs text-destructive-ink">{error}</p>}
      {links === null ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : links.length === 0 ? (
        <p className="text-xs text-muted-foreground">No records linked.</p>
      ) : (
        <ul className="space-y-1.5">
          {links.map((l) => {
            const renamed = l.record && l.snapshot.title && l.record.title !== l.snapshot.title;
            return (
              <li key={l.id} className="flex items-start gap-2 rounded-lg border border-border px-2.5 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {l.recordAccessible ? (
                      <Link href={`/records/${l.recordId}`} className="truncate font-medium text-foreground hover:underline">{l.snapshot.title || l.record?.title}</Link>
                    ) : (
                      <span className="truncate font-medium text-foreground">{l.snapshot.title || 'Restricted record'}</span>
                    )}
                    {l.isPrimary && <StatusPill tone="primary">Primary</StatusPill>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[l.relationshipRole, l.snapshot.recordTypeName, l.snapshot.recordNumber, l.snapshot.primaryPhone].filter(Boolean).join(' · ')}
                  </p>
                  {(l.snapshot.addressFields || []).map((f) => (
                    <p key={f.fieldDefinitionId} className="text-xs text-muted-foreground">{f.label}: {f.value}</p>
                  ))}
                  {renamed && <p className="text-xs text-muted-foreground">Now called {l.record!.title}. The task keeps the details from when it was linked.</p>}
                </div>
                {canManage && (
                  <div className="flex shrink-0 items-center gap-1">
                    {!l.isPrimary && l.recordAccessible && (
                      <Button size="sm" variant="ghost" className="h-7 px-1.5" title="Make primary" aria-label={`Make ${l.snapshot.title} the primary record`} loading={busy === `p${l.id}`}
                        onClick={() => act(`p${l.id}`, async () => {
                          await taskResourcesApi.unlinkRecord(ws, taskId, l.id);
                          return taskResourcesApi.linkRecord(ws, taskId, { recordId: l.recordId, isPrimary: true, relationshipRole: l.relationshipRole || undefined });
                        })}>
                        <Star className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="h-7 px-1.5" title="Unlink" aria-label={`Unlink ${l.snapshot.title}`} loading={busy === l.id} onClick={() => act(l.id, () => taskResourcesApi.unlinkRecord(ws, taskId, l.id))}>
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {adding && <LinkRecordDialog ws={ws} taskId={taskId} hasPrimary={(links || []).some((l) => l.isPrimary)} onClose={() => setAdding(false)} onLinked={(next) => { setLinks(next); setAdding(false); }} />}
    </div>
  );
}

function LinkRecordDialog({ ws, taskId, hasPrimary, onClose, onLinked }: { ws: string; taskId: string; hasPrimary: boolean; onClose: () => void; onLinked: (links: TaskRecordLink[]) => void }) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<any[]>([]);
  const [picked, setPicked] = useState<any | null>(null);
  const [role, setRole] = useState('');
  const [primary, setPrimary] = useState(!hasPrimary);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const term = search.trim();
    if (term.length < 2) return setFound([]);
    let alive = true;
    const t = setTimeout(() => {
      resourcesApi.listRecords(ws, { search: term, status: 'ACTIVE', limit: 8 }).then((r) => alive && setFound(r.items)).catch(() => alive && setFound([]));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [ws, search]);

  const save = async () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      onLinked((await taskResourcesApi.linkRecord(ws, taskId, { recordId: picked.id, isPrimary: primary, relationshipRole: role.trim() || undefined })).links);
    } catch (e) {
      setError(errText(e, 'The record was not linked.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} title="Link a record" description="Customers, sites, equipment and other records you can open. The task keeps a copy of the details at the time you link it.">
      <div className="space-y-4 p-5">
        <div>
          <label htmlFor="trl-search" className="mb-1 block text-xs font-medium text-muted-foreground">Find a record</label>
          <Input id="trl-search" value={search} onChange={(e) => { setSearch(e.target.value); setPicked(null); }} placeholder="Type a name or number" autoComplete="off" />
          {!picked && found.length > 0 && (
            <ul className="mt-1 max-h-48 overflow-auto rounded-lg border border-border">
              {found.map((r) => (
                <li key={r.id}>
                  <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => { setPicked(r); setSearch(r.title); setFound([]); }}>
                    {r.title} <span className="text-xs text-muted-foreground">{r.recordNumber}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Role on this task (optional)</span>
          <Input value={role} onChange={(e) => setRole(e.target.value)} maxLength={80} placeholder="e.g. Service site, Site contact" />
        </label>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} className="h-4 w-4" /> Primary record{hasPrimary ? ' (replaces the current one)' : ''}
        </label>
        {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!picked} loading={busy} onClick={save}>Link</Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Planned materials
// ---------------------------------------------------------------------------

function PlannedMaterials({ ws, taskId, materialsOn }: { ws: string; taskId: string; materialsOn: boolean }) {
  const [data, setData] = useState<TaskRequirements | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'edit' | 'kit' | 'request'>(null);
  const [notice, setNotice] = useState<React.ReactNode>(null);

  const load = useCallback(() => {
    setError(null);
    taskResourcesApi
      .requirements(ws, taskId)
      .then(setData)
      .catch((e) => setError(errText(e, 'Planned materials could not be loaded.')));
  }, [ws, taskId]);
  useEffect(load, [load]);

  const r = data ? READINESS_LABEL[data.readiness] : null;
  const toRequest = data?.lines.some((l) => l.lineKind === 'MATERIAL' && !l.isOptional && l.quantities.outstandingToRequest !== '0');

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-foreground">
          <Boxes className="h-4 w-4 text-primary" aria-hidden /> Planned materials
          {r && data!.lines.length > 0 && <StatusPill tone={r.tone}>{r.label}</StatusPill>}
        </h3>
        {data?.capabilities.canManage && (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setDialog('kit')}>
              <Layers className="mr-1 h-3.5 w-3.5" aria-hidden /> Use a kit
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setDialog('edit')}>
              {data.lines.length ? 'Edit' : 'Add'}
            </Button>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mb-2 text-xs text-destructive-ink">{error}</p>}
      {notice && <p role="status" className="mb-2 text-xs text-success-ink">{notice}</p>}
      {!data ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : data.lines.length === 0 ? (
        <p className="text-xs text-muted-foreground">No materials planned. Planning does not reserve or take anything from stock.</p>
      ) : (
        <>
          <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Planned materials and progress (base units)">
            {data.lines.map((l) => {
              const short = data.shortageLineIds.includes(l.id);
              const q = l.quantities;
              return (
                <li key={l.id} className="px-2.5 py-2">
                  <div className="flex items-start justify-between gap-2 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">{l.item.name || 'Item'}</span>
                      {l.lineKind === 'TOOL' && <span className="ml-1 text-xs text-muted-foreground">(tool)</span>}
                      {l.isOptional && <span className="ml-1 text-xs text-muted-foreground">(optional)</span>}
                    </span>
                    <span className="shrink-0 tabular-nums font-medium">{formatQty(q.planned)} {l.item.baseUom}</span>
                  </div>
                  <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                    Requested {formatQty(q.requested)} · Reserved {formatQty(q.reserved)} · Issued {formatQty(q.issued)}
                    {l.availability && (
                      <>
                        {' · '}
                        <span className={short ? 'font-semibold text-destructive-ink' : undefined}>
                          {formatQty(l.availability.freeStock)} free{short ? `, short ${formatQty(l.availability.shortage)}` : ''}
                        </span>
                      </>
                    )}
                    {l.recipe && ` · kit v${l.recipe.version}`}
                  </p>
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Revision {data.revision}
              {data.estimatedMaterialCost && ` · estimated ${formatMoney(data.estimatedMaterialCost.amount, data.estimatedMaterialCost.currency)}${data.estimatedMaterialCost.complete ? '' : ' (some items have no cost yet)'}`}
            </p>
            {materialsOn && data.capabilities.canRequest && toRequest && (
              <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setDialog('request')}>Request what is left</Button>
            )}
          </div>
        </>
      )}
      {dialog === 'edit' && data && <EditRequirementsDialog ws={ws} taskId={taskId} data={data} onClose={() => setDialog(null)} onSaved={(d) => { setData(d); setDialog(null); }} />}
      {dialog === 'kit' && data && <ApplyKitDialog ws={ws} taskId={taskId} revision={data.revision} onClose={() => setDialog(null)} onSaved={(d) => { setData(d); setDialog(null); }} />}
      {dialog === 'request' && (
        <RequestDialog ws={ws} taskId={taskId} onClose={() => setDialog(null)}
          onCreated={(mr) => { setDialog(null); setNotice(<>Draft request <Link className="underline" href={`/inventory/requests?id=${mr.id}`}>{mr.reference}</Link> created. Send it for approval from the request.</>); load(); }} />
      )}
    </div>
  );
}

function EditRequirementsDialog({ ws, taskId, data, onClose, onSaved }: { ws: string; taskId: string; data: TaskRequirements; onClose: () => void; onSaved: (d: TaskRequirements) => void }) {
  const [lines, setLines] = useState<PlanLine[]>(() =>
    data.lines.map((l) => ({
      itemId: l.item.id,
      name: l.item.name || 'Item',
      code: l.item.itemCode,
      baseUom: l.item.baseUom,
      quantity: l.enteredQuantity,
      uomId: l.enteredUomId,
      uomLabel: l.enteredUom,
      lineKind: l.lineKind,
      isOptional: l.isOptional,
      notes: l.notes || undefined,
    })),
  );
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey('req'));
  const kept = new Map(data.lines.map((l) => [l.item.id, l]));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = lines.map((l) => {
        const prev = kept.get(l.itemId);
        // Keep the planning details the editor does not show.
        return { ...toInput(l), preferredLocationId: prev?.preferredLocation?.id, requiredDate: prev?.requiredDate?.slice(0, 10) || undefined, substituteItemId: prev?.substitute?.id };
      });
      onSaved(await taskResourcesApi.reviseRequirements(ws, taskId, { idempotencyKey: key.current, expectedRevision: data.revision, reason: reason.trim() || undefined, lines: body }));
    } catch (e: any) {
      // Inputs stay as typed; a new key lets the person retry after reloading.
      key.current = newIdempotencyKey('req');
      setError(errText(e, 'The plan was not saved.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} title="Planned materials" description="What this task is expected to use. Saving creates a new revision and does not reserve or take stock.">
      <div className="space-y-4 p-5">
        <PlanLinesEditor workspaceId={ws} lines={lines} onChange={setLines} idPrefix="req" />
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Reason for the change (optional)</span>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </label>
        {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!lines.every((l) => validQty(l.quantity))} loading={busy} onClick={save}>Save plan</Button>
        </div>
      </div>
    </Dialog>
  );
}

function ApplyKitDialog({ ws, taskId, revision, onClose, onSaved }: { ws: string; taskId: string; revision: number; onClose: () => void; onSaved: (d: TaskRequirements) => void }) {
  const [kits, setKits] = useState<ServiceKitSummary[] | null>(null);
  const [kitId, setKitId] = useState('');
  const [multiplier, setMultiplier] = useState('1');
  const [includeOptional, setIncludeOptional] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey('kit'));

  useEffect(() => {
    taskResourcesApi.listKits(ws).then((r) => { setKits(r.recipes); setKitId(r.recipes[0]?.id || ''); }).catch((e) => setError(errText(e, 'Kits could not be loaded.')));
  }, [ws]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await taskResourcesApi.applyKit(ws, taskId, { idempotencyKey: key.current, recipeId: kitId, expectedRevision: revision, includeOptional, multiplier: multiplier === '1' ? undefined : multiplier }));
    } catch (e) {
      key.current = newIdempotencyKey('kit');
      setError(errText(e, 'The kit was not applied.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} title="Use a service kit" description="Copies the kit's items into this task's plan. Items already planned get the kit quantity added. Later kit changes do not alter this task.">
      <div className="space-y-4 p-5">
        {kits && kits.length === 0 ? (
          <p className="text-sm text-muted-foreground">No service kits yet. <Link className="underline" href="/inventory/kits">Create one</Link>.</p>
        ) : (
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Kit</span>
            <select value={kitId} onChange={(e) => setKitId(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3" disabled={!kits}>
              {(kits || []).map((k) => <option key={k.id} value={k.id}>{k.name} (v{k.currentVersion}, {k.lineCount} items)</option>)}
            </select>
          </label>
        )}
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Times (e.g. 2 rooms)</span>
          <Input inputMode="decimal" value={multiplier} onChange={(e) => setMultiplier(e.target.value.trim())} className="w-28 text-right tabular-nums" aria-invalid={!validQty(multiplier)} />
        </label>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={includeOptional} onChange={(e) => setIncludeOptional(e.target.checked)} className="h-4 w-4" /> Include optional items
        </label>
        {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!kitId || !validQty(multiplier)} loading={busy} onClick={save}>Add to plan</Button>
        </div>
      </div>
    </Dialog>
  );
}

function RequestDialog({ ws, taskId, onClose, onCreated }: { ws: string; taskId: string; onClose: () => void; onCreated: (mr: { id: string; reference: string }) => void }) {
  const [locations, setLocations] = useState<ResourceLocation[]>([]);
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey('mrq'));

  useEffect(() => {
    resourcesApi
      .listLocations(ws)
      .then((ls: any[]) => {
        const stores = ls.filter((l) => l.isStockHolding && l.locationType !== 'CUSTODY' && l.status === 'ACTIVE');
        setLocations(stores);
        setSource(stores[0]?.id || '');
      })
      .catch((e) => setError(errText(e, 'Stores could not be loaded.')));
  }, [ws]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onCreated(await taskResourcesApi.requestOutstanding(ws, taskId, { idempotencyKey: key.current, sourceLocationId: source }));
    } catch (e) {
      setError(errText(e, 'The request was not created.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} title="Request planned materials" description="Creates a draft material request for every required material not yet requested. Nothing is reserved until the request is approved.">
      <div className="space-y-4 p-5">
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">From store</span>
          <select value={source} onChange={(e) => setSource(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3">
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!source} loading={busy} onClick={save}>Create draft request</Button>
        </div>
      </div>
    </Dialog>
  );
}
