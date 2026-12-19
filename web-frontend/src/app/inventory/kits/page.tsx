'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Layers, Plus } from 'lucide-react';
import { FeatureOffNotice, InventoryNav, useInventoryFeatures } from '@/components/inventory/InventoryNav';
import { PlanLinesEditor, type PlanLine, toInput, validQty } from '@/components/inventory/PlanLinesEditor';
import { EmptyState, PageHero, PremiumPage, StatusPill, premiumCard } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatMoney, formatQty, newIdempotencyKey } from '@/lib/api/inventory-ops.api';
import { taskResourcesApi, type ServiceKitDetail, type ServiceKitSummary } from '@/lib/api/task-resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

/**
 * Master Prompt 03, section 9 — service kits: reusable lists of the materials and tools a type of
 * work needs. Every change publishes a new version; tasks keep the version they copied.
 */
const errText = (e: any, fallback: string) => e?.detail || e?.message || fallback;

export default function ServiceKitsPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const features = useInventoryFeatures();
  const can = (p: string) => Boolean(activeWorkspace?.isOwner) || hasPermission(p);
  const on = features.enabled.has('inventory_task_requirements');
  const [status, setStatus] = useState<'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [kits, setKits] = useState<ServiceKitSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    if (!activeWorkspaceId || !on) return;
    setError(null);
    taskResourcesApi
      .listKits(activeWorkspaceId, { status })
      .then((r) => setKits(r.recipes))
      .catch((e) => setError(errText(e, 'Kits could not be loaded.')));
  }, [activeWorkspaceId, on, status]);
  useEffect(() => {
    setKits(null);
    load();
  }, [load]);

  return (
    <PremiumPage width="max-w-6xl">
      <PageHero
        icon={Layers}
        crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Service kits' }]}
        title="Service kits"
        description="Reusable lists of what a type of job uses, like AC servicing or room cleaning. Applying a kit to a task plans materials; it never takes stock."
        actions={on && can('inventory.recipes.manage') ? <Button onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" aria-hidden /> New kit</Button> : undefined}
      />
      <InventoryNav />
      {features.loaded && !on ? (
        <FeatureOffNotice feature="inventory_task_requirements" label="Task material planning" />
      ) : (
        <div className={`${premiumCard} mt-4`}>
          <div className="flex items-center gap-2 border-b border-border p-3">
            <label className="text-xs text-muted-foreground" htmlFor="kit-status">Show</label>
            <select id="kit-status" value={status} onChange={(e) => setStatus(e.target.value as any)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm">
              <option value="ACTIVE">Active</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>
          {error && <p role="alert" className="p-4 text-sm text-destructive-ink">{error}</p>}
          {!kits && !error ? (
            <div className="space-y-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
          ) : kits && kits.length === 0 ? (
            <EmptyState icon={Layers} title={status === 'ACTIVE' ? 'No service kits yet' : 'No archived kits'} description="A kit lists the materials and tools one job is expected to use." className="m-4" />
          ) : (
            <table className="w-full text-sm">
              <caption className="sr-only">Service kits</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2 font-medium">Kit</th>
                  <th scope="col" className="px-4 py-2 font-medium">Used for</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Items</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Version</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(kits || []).map((k) => (
                  <tr key={k.id} className="hover:bg-muted/40">
                    <td className="px-4 py-2">
                      <button type="button" className="text-left font-medium text-foreground hover:underline" onClick={() => setOpenId(k.id)}>{k.name}</button>
                      <span className="ml-2 text-xs text-muted-foreground">{k.code}</span>
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{k.appliesTo || '—'}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{k.lineCount}</td>
                    <td className="px-4 py-2 text-right tabular-nums">v{k.currentVersion}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {creating && activeWorkspaceId && <KitEditor ws={activeWorkspaceId} onClose={() => setCreating(false)} onSaved={(k) => { setCreating(false); load(); setOpenId(k.id); }} />}
      {openId && activeWorkspaceId && <KitDetail ws={activeWorkspaceId} id={openId} canManage={can('inventory.recipes.manage')} onClose={() => setOpenId(null)} onChanged={load} />}
    </PremiumPage>
  );
}

function KitDetail({ ws, id, canManage, onClose, onChanged }: { ws: string; id: string; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const [kit, setKit] = useState<ServiceKitDetail | null>(null);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    taskResourcesApi.getKit(ws, id, version).then(setKit).catch((e) => setError(errText(e, 'The kit could not be loaded.')));
  }, [ws, id, version]);

  const toggle = async () => {
    if (!kit) return;
    setBusy(true);
    setError(null);
    try {
      setKit(await taskResourcesApi.setKitStatus(ws, kit.id, { idempotencyKey: newIdempotencyKey('kst'), status: kit.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }));
      onChanged();
    } catch (e) {
      setError(errText(e, 'That did not work.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} variant="side" title={kit ? kit.name : 'Service kit'} description={kit ? `${kit.code} · version ${kit.version} of ${kit.currentVersion}` : undefined}>
      <div className="space-y-4 p-5">
        {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        {!kit ? (
          <Skeleton className="h-32" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone={kit.status === 'ACTIVE' ? 'success' : 'neutral'}>{kit.status === 'ACTIVE' ? 'Active' : 'Archived'}</StatusPill>
              {kit.expectedDurationMinutes && <span className="text-xs text-muted-foreground">About {kit.expectedDurationMinutes} min</span>}
              <label className="ml-auto text-xs text-muted-foreground" htmlFor="kit-version">Version</label>
              <select id="kit-version" value={kit.version} onChange={(e) => setVersion(Number(e.target.value))} className="h-8 rounded-lg border border-border bg-background px-2 text-xs">
                {kit.versions.map((v) => <option key={v.version} value={v.version}>v{v.version}{v.changeNote ? ` — ${v.changeNote}` : ''}</option>)}
              </select>
            </div>
            {kit.description && <p className="text-sm text-muted-foreground">{kit.description}</p>}
            <ul className="divide-y divide-border rounded-lg border border-border">
              {kit.lines.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 truncate">
                    {l.item.name}
                    {l.lineKind === 'TOOL' && <span className="ml-1 text-xs text-muted-foreground">(tool)</span>}
                    {l.isOptional && <span className="ml-1 text-xs text-muted-foreground">(optional)</span>}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{formatQty(l.enteredQuantity)} {l.enteredUom}</span>
                </li>
              ))}
            </ul>
            {kit.estimatedMaterialCost && (
              <p className="text-xs text-muted-foreground">
                Estimated materials at today&apos;s average cost: {formatMoney(kit.estimatedMaterialCost.amount, kit.estimatedMaterialCost.currency)}{kit.estimatedMaterialCost.complete ? '' : ' (some items have no cost yet)'}
              </p>
            )}
            {canManage && (
              <div className="flex justify-end gap-2">
                <Button variant="outline" loading={busy} onClick={toggle}>{kit.status === 'ACTIVE' ? 'Archive' : 'Restore'}</Button>
                {kit.status === 'ACTIVE' && kit.version === kit.currentVersion && <Button onClick={() => setEditing(true)}>Publish new version</Button>}
              </div>
            )}
          </>
        )}
      </div>
      {editing && kit && <KitEditor ws={ws} kit={kit} onClose={() => setEditing(false)} onSaved={(k) => { setEditing(false); setKit(k); setVersion(undefined); onChanged(); }} />}
    </Dialog>
  );
}

function KitEditor({ ws, kit, onClose, onSaved }: { ws: string; kit?: ServiceKitDetail; onClose: () => void; onSaved: (k: ServiceKitDetail) => void }) {
  const [name, setName] = useState(kit?.name || '');
  const [appliesTo, setAppliesTo] = useState(kit?.appliesTo || '');
  const [description, setDescription] = useState(kit?.description || '');
  const [minutes, setMinutes] = useState(kit?.expectedDurationMinutes ? String(kit.expectedDurationMinutes) : '');
  const [changeNote, setChangeNote] = useState('');
  const [lines, setLines] = useState<PlanLine[]>(
    () =>
      kit?.lines.map((l) => ({ itemId: l.item.id, name: l.item.name || 'Item', code: l.item.itemCode, baseUom: l.item.baseUom, quantity: l.enteredQuantity, uomId: l.enteredUomId, uomLabel: l.enteredUom, lineKind: l.lineKind, isOptional: l.isOptional, notes: l.notes || undefined })) || [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey('kit'));
  const minutesOk = minutes === '' || /^\d{1,5}$/.test(minutes);
  const valid = name.trim() && lines.length > 0 && lines.every((l) => validQty(l.quantity)) && minutesOk;

  const save = async () => {
    setBusy(true);
    setError(null);
    const common = { name: name.trim(), appliesTo: appliesTo.trim() || undefined, description: description.trim() || undefined, expectedDurationMinutes: minutes ? Number(minutes) : undefined, lines: lines.map(toInput) };
    try {
      onSaved(
        kit
          ? await taskResourcesApi.publishKit(ws, kit.id, { idempotencyKey: key.current, expectedVersion: kit.currentVersion, changeNote: changeNote.trim() || undefined, ...common })
          : await taskResourcesApi.createKit(ws, { idempotencyKey: key.current, ...common }),
      );
    } catch (e) {
      key.current = newIdempotencyKey('kit');
      setError(errText(e, 'The kit was not saved.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={onClose} title={kit ? `New version of ${kit.name}` : 'New service kit'} description={kit ? 'Tasks that already use an older version keep it.' : 'Quantities are per job.'}>
      <div className="space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Name</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} required />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Used for (optional)</span>
            <Input value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)} maxLength={160} placeholder="e.g. AC servicing" />
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Description (optional)</span>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Expected minutes (optional)</span>
            <Input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.trim())} aria-invalid={!minutesOk} className="w-28" />
          </label>
          {kit && (
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">What changed (optional)</span>
              <Input value={changeNote} onChange={(e) => setChangeNote(e.target.value)} maxLength={500} />
            </label>
          )}
        </div>
        <PlanLinesEditor workspaceId={ws} lines={lines} onChange={setLines} idPrefix="kit" />
        {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid} loading={busy} onClick={save}>{kit ? 'Publish version' : 'Create kit'}</Button>
        </div>
      </div>
    </Dialog>
  );
}
