'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Plus, Warehouse } from 'lucide-react';
import { InventoryNav } from '@/components/inventory/InventoryNav';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState, PageHero, PremiumPage, StatusPill, premiumCard } from '@/components/premium/kit';
import { resourcesApi, type ResourceLocation } from '@/lib/api/resources.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const LOCATION_TYPES = [
  'BRANCH',
  'WAREHOUSE',
  'ZONE',
  'AISLE',
  'RACK',
  'BIN',
  'SITE',
  'ROOM',
  'COUNTER',
  'OTHER',
];

export default function ResourceLocationsPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canManage = Boolean(activeWorkspace?.isOwner) || hasPermission('inventory.locations.manage');

  const [locations, setLocations] = useState<ResourceLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [locationType, setLocationType] = useState('WAREHOUSE');
  const [parentId, setParentId] = useState('');
  const [city, setCity] = useState('');
  const [allowedRolesCsv, setAllowedRolesCsv] = useState('');
  const [isStockHolding, setIsStockHolding] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadLocations = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const rows = await resourcesApi.listLocations(activeWorkspaceId);
      setLocations(rows);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to load warehouse locations.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const roles = allowedRolesCsv
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean);
      await resourcesApi.createLocation(activeWorkspaceId, {
        name: name.trim(),
        code: code.trim() || undefined,
        locationType,
        parentId: parentId || undefined,
        city: city.trim() || undefined,
        isStockHolding,
        allowedRoleKeys: roles.length > 0 ? roles : undefined,
      });
      setModalOpen(false);
      setName('');
      setCode('');
      setParentId('');
      setCity('');
      setAllowedRolesCsv('');
      await loadLocations();
      setStatusMsg({ type: 'success', text: 'Location created cleanly.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to create location.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <PremiumPage>
        <PageHero
          icon={Warehouse}
          tone="primary"
          crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Warehouses & Locations' }]}
          title="Warehouses, Branches &amp; Bin Hierarchy"
          description="Multi-level location tree with stock-holding classification and optional role access restrictions."
          actions={
            canManage ? (
              <Button size="sm" onClick={() => setModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>New Location</span>
              </Button>
            ) : undefined
          }
        />
        <InventoryNav />

        {statusMsg && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              statusMsg.type === 'success'
                ? 'border-success/25 bg-success/10 text-success-ink'
                : 'border-destructive/25 bg-destructive/10 text-destructive-ink'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        <div className={`${premiumCard} p-5`}>
          {loading ? (
            <Skeleton className="h-48 rounded-xl" />
          ) : locations.length === 0 ? (
            <EmptyState icon={Warehouse} title="No locations configured" description="Create branches, warehouses, zones, racks, or bins." />
          ) : (
            <div className="space-y-2">
              {locations.map((loc) => (
                <div
                  key={loc.id}
                  style={{ marginLeft: `${Math.min(loc.depth, 5) * 16}px` }}
                  className="rounded-xl border border-border bg-background px-4 py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
                      <span className="font-mono text-[11px] text-muted-foreground">{loc.code}</span>
                      <span>{loc.name}</span>
                      <Badge variant="outline">{loc.locationType}</Badge>
                      {loc.isDefault && <Badge variant="success">Default</Badge>}
                      {loc.isStockHolding && <StatusPill tone="info">Stock-Holding</StatusPill>}
                      {loc.allowedRoleKeysList && loc.allowedRoleKeysList.length > 0 && (
                        <Badge variant="warning">Roles: {loc.allowedRoleKeysList.join(', ')}</Badge>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      {[loc.city, loc.country].filter(Boolean).join(', ') || 'No address'} · {loc.itemCount ?? 0} configured items
                    </div>
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Archive location ${loc.name}`}
                      onClick={async () => {
                        if (!activeWorkspaceId) return;
                        try {
                          await resourcesApi.archiveLocation(activeWorkspaceId, loc.id);
                          await loadLocations();
                        } catch (err: any) {
                          setStatusMsg({ type: 'error', text: err?.detail || err?.message || 'Unable to archive location.' });
                        }
                      }}
                    >
                      <Archive className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title="Create Storage Location">
          <form onSubmit={handleCreate} className="space-y-3">
            <Input label="Location Name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mumbai Central Warehouse" />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="WH-MUM" />
              <div className="space-y-1.5">
                <label htmlFor="loc-type" className="block text-xs font-medium text-foreground">Type</label>
                <select
                  id="loc-type"
                  value={locationType}
                  onChange={(e) => setLocationType(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  {LOCATION_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="loc-parent" className="block text-xs font-medium text-foreground">Parent Location (optional)</label>
              <select
                id="loc-parent"
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
              >
                <option value="">Top-Level Location</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
              </select>
            </div>
            <Input label="City (optional)" value={city} onChange={(e) => setCity(e.target.value)} />
            <Input
              label="Allowed Role Keys (comma-separated, blank = all authorized users)"
              value={allowedRolesCsv}
              onChange={(e) => setAllowedRolesCsv(e.target.value)}
              placeholder="OWNER, ADMIN"
            />
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input type="checkbox" checked={isStockHolding} onChange={(e) => setIsStockHolding(e.target.checked)} />
              <span>Stock-holding location</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" loading={saving}>Create Location</Button>
            </div>
          </form>
        </Dialog>
      </PremiumPage>
  );
}
