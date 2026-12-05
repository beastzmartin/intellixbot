'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, Plus, RotateCcw } from 'lucide-react';
import { HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, LifecycleSubNav } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { hrmsApi } from '@/lib/api/hrms.api';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function HrmsAssetsPage() {
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const canManage = hasPermission('hrms.assets.manage');

  const [assets, setAssets] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [assignTarget, setAssignTarget] = useState<any | null>(null);
  const [returnTarget, setReturnTarget] = useState<any | null>(null);

  const [assetForm, setAssetForm] = useState({ assetTag: '', name: '', category: 'LAPTOP', brand: '', model: '', serialNumber: '', condition: 'NEW' });
  const [assignForm, setAssignForm] = useState({ employeeId: '', condition: 'GOOD', notes: '' });
  const [returnForm, setReturnForm] = useState({ returnedCondition: 'GOOD', damageNotes: '' });

  const load = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [aRes, eRes] = await Promise.all([
        hrmsLifecycleApi.listAssets(wsId, { status: statusFilter }),
        canManage ? hrmsApi.listEmployees(wsId, { pageSize: 100 }).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      ]);
      setAssets(aRes || []);
      setEmployees((eRes as any)?.items || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load company assets.');
    } finally {
      setLoading(false);
    }
  }, [wsId, statusFilter, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <HrmsShell
      title="Company Assets & Equipment"
      subtitle="Track laptops, ID cards, equipment, software licenses, serial numbers, transfers, condition records, and returns."
      actions={
        canManage ? (
          <button type="button" onClick={() => setShowCreateModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background">
            <Plus className="h-3.5 w-3.5" /> Add asset
          </button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <LifecycleSubNav />

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</div>}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter assets by status" className="h-8 rounded-lg border border-border bg-card px-2.5 text-xs">
            <option value="ALL">All statuses</option>
            <option value="AVAILABLE">Available</option>
            <option value="ASSIGNED">Assigned</option>
            <option value="IN_MAINTENANCE">In maintenance</option>
            <option value="RETIRED">Retired</option>
          </select>
          <span className="text-xs text-muted-foreground tabular-nums">{assets.length} asset(s)</span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5">Tag / Asset</th>
                <th className="px-3 py-2.5">Category & Serial</th>
                <th className="px-3 py-2.5">Assigned to</th>
                <th className="px-3 py-2.5">Condition</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Loading assets...</td></tr>
              ) : assets.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No company assets recorded.</td></tr>
              ) : (
                assets.map((a) => {
                  const latestAssignment = a.assignments?.[0];
                  return (
                    <tr key={a.id} className="hover:bg-muted/20">
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{a.name}</div>
                        <div className="text-[11px] font-mono text-muted-foreground">{a.assetTag}</div>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {a.category} {a.serialNumber ? `· SN ${a.serialNumber}` : ''}
                      </td>
                      <td className="px-3 py-2.5">
                        {a.currentEmployee ? `${a.currentEmployee.fullName} (${a.currentEmployee.employeeCode})` : 'Unassigned'}
                      </td>
                      <td className="px-3 py-2.5">{a.condition}</td>
                      <td className="px-3 py-2.5"><LifecycleStatusBadge status={a.status} /></td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {latestAssignment && !latestAssignment.acknowledgedAt && a.status === 'ASSIGNED' && (
                            <button
                              type="button"
                              onClick={() => void hrmsLifecycleApi.acknowledgeAsset(wsId!, latestAssignment.id).then(() => { setNotice('Asset acknowledged.'); return load(); })}
                              className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-surface-hover"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Acknowledge
                            </button>
                          )}
                          {canManage && (
                            <>
                              <button type="button" onClick={() => setAssignTarget(a)} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-surface-hover">
                                <ArrowLeftRight className="h-3 w-3" /> {a.status === 'ASSIGNED' ? 'Transfer' : 'Assign'}
                              </button>
                              {a.status === 'ASSIGNED' && (
                                <button type="button" onClick={() => setReturnTarget(a)} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-surface-hover">
                                  <RotateCcw className="h-3 w-3" /> Return
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <NativeModalDialog open={showCreateModal} onClose={() => setShowCreateModal(false)} title="Add Asset to Inventory">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.upsertAsset(wsId!, assetForm).then(() => { setShowCreateModal(false); setAssetForm({ assetTag: '', name: '', category: 'LAPTOP', brand: '', model: '', serialNumber: '', condition: 'NEW' }); setNotice('Asset saved.'); return load(); }); }} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <input required placeholder="Asset tag (e.g. LAP-001)" value={assetForm.assetTag} onChange={(e) => setAssetForm({ ...assetForm, assetTag: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <select value={assetForm.category} onChange={(e) => setAssetForm({ ...assetForm, category: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="LAPTOP">Laptop</option><option value="MOBILE_DEVICE">Mobile device</option><option value="ID_CARD">ID card</option><option value="SOFTWARE_LICENSE">Software license</option><option value="EQUIPMENT">Equipment</option>
              </select>
            </div>
            <input required placeholder="Asset name (e.g. MacBook Pro 14)" value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="Serial number" value={assetForm.serialNumber} onChange={(e) => setAssetForm({ ...assetForm, serialNumber: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <select value={assetForm.condition} onChange={(e) => setAssetForm({ ...assetForm, condition: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="NEW">New</option><option value="GOOD">Good</option><option value="FAIR">Fair</option><option value="DAMAGED">Damaged</option>
              </select>
            </div>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Save asset</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={Boolean(assignTarget)} onClose={() => setAssignTarget(null)} title={`${assignTarget?.status === 'ASSIGNED' ? 'Transfer' : 'Assign'} ${assignTarget?.assetTag || ''}`}>
          <form onSubmit={(e) => { e.preventDefault(); if (!assignTarget) return; void hrmsLifecycleApi.assignAsset(wsId!, assignTarget.id, assignForm).then(() => { setAssignTarget(null); setNotice('Asset assignment updated.'); return load(); }); }} className="space-y-3 text-xs">
            <select required value={assignForm.employeeId} onChange={(e) => setAssignForm({ ...assignForm, employeeId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Select employee</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
            </select>
            <input placeholder="Notes (optional)" value={assignForm.notes} onChange={(e) => setAssignForm({ ...assignForm, notes: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Confirm assignment</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={Boolean(returnTarget)} onClose={() => setReturnTarget(null)} title={`Return Asset ${returnTarget?.assetTag || ''}`}>
          <form onSubmit={(e) => { e.preventDefault(); if (!returnTarget) return; void hrmsLifecycleApi.returnAsset(wsId!, returnTarget.id, returnForm).then(() => { setReturnTarget(null); setNotice('Asset return recorded.'); return load(); }); }} className="space-y-3 text-xs">
            <select value={returnForm.returnedCondition} onChange={(e) => setReturnForm({ ...returnForm, returnedCondition: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="GOOD">Good condition</option><option value="FAIR">Fair / wear</option><option value="DAMAGED">Damaged (needs maintenance)</option>
            </select>
            <textarea rows={3} placeholder="Inspection / damage notes" value={returnForm.damageNotes} onChange={(e) => setReturnForm({ ...returnForm, damageNotes: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Record return</button>
          </form>
        </NativeModalDialog>
      </div>
    </HrmsShell>
  );
}
