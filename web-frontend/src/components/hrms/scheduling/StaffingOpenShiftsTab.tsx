'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Flame, Plus, Trash2, UserCheck, Users } from 'lucide-react';
import { hrmsApi } from '@/lib/api/hrms.api';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

export interface StaffingOpenShiftsTabProps {
  workspaceId: string;
  requirements: any[];
  coverage: any | null;
  openShifts: any[];
  shifts: any[];
  departments: any[];
  branches: any[];
  canManage: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function StaffingOpenShiftsTab({
  workspaceId,
  requirements,
  coverage,
  openShifts,
  shifts,
  departments,
  branches,
  canManage,
  onRefresh,
  onNotify,
}: StaffingOpenShiftsTabProps) {
  const [reqOpen, setReqOpen] = useState(false);
  const [openShiftModal, setOpenShiftModal] = useState(false);
  const [suggestModalOpen, setSuggestModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [suggestions, setSuggestions] = useState<{ date: string; shiftId: string; shiftName: string; openShiftId?: string; candidates: any[] } | null>(null);

  const [reqForm, setReqForm] = useState({
    name: '',
    scopeType: 'DEPARTMENT',
    departmentId: '',
    branchId: '',
    shiftId: shifts[0]?.id || '',
    minStaffCount: 2,
    targetStaffCount: 3,
  });

  const [openForm, setOpenForm] = useState({
    shiftId: shifts[0]?.id || '',
    date: new Date().toISOString().slice(0, 10),
    departmentId: '',
    branchId: '',
    workMode: 'ON_SITE',
    slotsRequired: 1,
    isEmergency: false,
    claimMode: 'APPROVAL_REQUIRED' as 'INSTANT' | 'APPROVAL_REQUIRED',
    notes: '',
  });

  const createReq = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await hrmsApi.saveStaffingRequirement(workspaceId, {
        ...reqForm,
        departmentId: reqForm.scopeType === 'DEPARTMENT' ? reqForm.departmentId || null : null,
        branchId: reqForm.scopeType === 'BRANCH' ? reqForm.branchId || null : null,
        shiftId: reqForm.shiftId || null,
      });
      setReqOpen(false);
      onNotify('success', 'Staffing requirement rule saved.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not save requirement');
    } finally {
      setSaving(false);
    }
  };

  const postOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await hrmsApi.createOpenShift(workspaceId, {
        ...openForm,
        departmentId: openForm.departmentId || null,
        branchId: openForm.branchId || null,
      });
      setOpenShiftModal(false);
      onNotify('success', 'Open shift posted.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not post open shift');
    } finally {
      setSaving(false);
    }
  };

  const handleClaim = async (o: any) => {
    try {
      const res = await hrmsApi.claimOpenShift(workspaceId, o.id, {});
      onNotify(
        'success',
        res?.mode === 'INSTANT'
          ? 'Open shift claimed and added to your published schedule!'
          : 'Open shift claim request submitted for manager approval.',
      );
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not claim open shift');
    }
  };

  const openSuggester = async (date: string, shiftId: string, openShiftId?: string) => {
    setSuggestModalOpen(true);
    setSuggestions(null);
    try {
      const res = await hrmsApi.suggestCandidates(workspaceId, { date, shiftId, limit: 12 });
      setSuggestions({ ...res, openShiftId });
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not load eligible candidate rankings');
      setSuggestModalOpen(false);
    }
  };

  const assignSuggested = async (employeeId: string) => {
    if (!suggestions) return;
    setSaving(true);
    try {
      if (suggestions.openShiftId) {
        await hrmsApi.assignOpenShift(workspaceId, suggestions.openShiftId, { employeeId });
      } else {
        await hrmsApi.upsertRosterEntry(workspaceId, {
          employeeId,
          date: suggestions.date,
          shiftId: suggestions.shiftId,
          status: 'SCHEDULED',
        });
      }
      setSuggestModalOpen(false);
      onNotify('success', 'Candidate assigned and roster updated.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to assign candidate');
    } finally {
      setSaving(false);
    }
  };

  const understaffedCells = (coverage?.cells || []).filter((c: any) => c.status === 'UNDERSTAFFED');

  return (
    <div className="space-y-6">
      {/* Coverage KPIs */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-xs text-muted-foreground">Avg Staffing Coverage</p>
          <p className="mt-1 text-2xl font-semibold text-foreground tabular-nums">{coverage?.avgCoveragePercent ?? 100}%</p>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-xs text-muted-foreground">Understaffed Slots</p>
          <p className="mt-1 text-2xl font-semibold text-amber-600 dark:text-amber-400 tabular-nums">{coverage?.understaffedCount ?? 0}</p>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-xs text-muted-foreground">Unassigned Roster Cells</p>
          <p className="mt-1 text-2xl font-semibold text-foreground tabular-nums">{coverage?.unassignedEmployeesCount ?? 0}</p>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="text-xs text-muted-foreground">Open Shift Slots</p>
          <p className="mt-1 text-2xl font-semibold text-primary tabular-nums">
            {openShifts.filter((o) => o.status === 'OPEN').reduce((acc, o) => acc + Math.max(0, o.slotsRequired - o.slotsFilled), 0)}
          </p>
        </div>
      </div>

      {/* Coverage Shortage Monitor + Deterministic Suggester */}
      <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Staffing Coverage & Shortage Alerts</h3>
            <p className="text-xs text-muted-foreground">Real-time available headcount vs minimum & target rules accounting for leaves and holidays.</p>
          </div>
          {canManage && (
            <Button size="sm" variant="outline" onClick={() => setReqOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Add Coverage Rule
            </Button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Rule / Shift</th>
                <th className="py-2 pr-3 font-medium">Scheduled / Min / Target</th>
                <th className="py-2 pr-3 font-medium">Leave Impact</th>
                <th className="py-2 pr-3 font-medium">Coverage</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {(understaffedCells.length > 0 ? understaffedCells : (coverage?.cells || []).slice(0, 15)).map((c: any, i: number) => (
                <tr key={i} className="border-b border-border/50 last:border-none">
                  <td className="py-2 pr-3 font-mono text-foreground">{c.dateKey}</td>
                  <td className="py-2 pr-3">
                    <span className="font-medium text-foreground">{c.ruleName}</span>
                    {c.shiftName && <span className="ml-1.5 text-muted-foreground">({c.shiftName})</span>}
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-foreground">
                    {c.scheduledCount} / {c.minStaffCount} / {c.targetStaffCount}
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">{c.leaveImpactCount} on leave</td>
                  <td className="py-2 pr-3">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold',
                        c.status === 'UNDERSTAFFED'
                          ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                          : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                      )}
                    >
                      {c.status === 'UNDERSTAFFED' ? <AlertTriangle className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
                      {c.coveragePercent}% ({c.status})
                    </span>
                  </td>
                  <td className="py-2 text-right">
                    {canManage && c.shiftId && (
                      <Button size="sm" variant="outline" onClick={() => openSuggester(c.dateKey, c.shiftId)}>
                        <Users className="h-3 w-3" /> Suggest Staff
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {(coverage?.cells || []).length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-muted-foreground">
                    Add a staffing coverage rule or set min/target staffing counts on shift templates to monitor coverage.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {requirements.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            {requirements.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs">
                <strong>{r.name}</strong> ({r.minStaffCount}–{r.targetStaffCount})
                {canManage && (
                  <button
                    type="button"
                    aria-label={`Delete ${r.name}`}
                    onClick={async () => {
                      await hrmsApi.deleteStaffingRequirement(workspaceId, r.id);
                      await onRefresh();
                    }}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Open Shifts Marketplace */}
      <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Open & Emergency Shifts Marketplace</h3>
            <p className="text-xs text-muted-foreground">Atomic claim-safe open slots for coverage gaps and emergency shifts.</p>
          </div>
          {canManage && (
            <Button size="sm" onClick={() => setOpenShiftModal(true)}>
              <Plus className="h-3.5 w-3.5" /> Post Open Shift
            </Button>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {openShifts.map((o) => (
            <div key={o.id} className="flex flex-col justify-between rounded-xl border border-border bg-background p-3.5 text-xs">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-foreground">{o.shift?.name || 'Open Shift'}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {String(o.date).slice(0, 10)} · {o.shift?.startTime}–{o.shift?.endTime}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {o.isEmergency && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-red-600 dark:text-red-400">
                        <Flame className="h-2.5 w-2.5" /> Urgent
                      </span>
                    )}
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">{o.status}</span>
                  </div>
                </div>
                <p className="mt-2 text-muted-foreground">
                  Slots filled: <strong className="text-foreground tabular-nums">{o.slotsFilled}/{o.slotsRequired}</strong> · Mode: {o.claimMode.replace('_', ' ')}
                </p>
                {o.notes && <p className="mt-1 text-muted-foreground">{o.notes}</p>}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-2.5">
                {o.status === 'OPEN' && o.slotsFilled < o.slotsRequired && (
                  <Button size="sm" variant="outline" onClick={() => handleClaim(o)}>
                    <UserCheck className="h-3 w-3" /> {o.claimMode === 'INSTANT' ? 'Claim Instantly' : 'Request Claim'}
                  </Button>
                )}
                {canManage && o.status === 'OPEN' && (
                  <Button size="sm" variant="outline" onClick={() => openSuggester(String(o.date).slice(0, 10), o.shiftId, o.id)}>
                    Assign
                  </Button>
                )}
                {canManage && o.status === 'OPEN' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await hrmsApi.cancelOpenShift(workspaceId, o.id);
                      await onRefresh();
                    }}
                    className="text-xs text-muted-foreground hover:text-destructive"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))}
          {openShifts.length === 0 && (
            <div className="col-span-full py-6 text-center text-xs text-muted-foreground">No open shifts currently posted.</div>
          )}
        </div>
      </div>

      {/* Add Coverage Rule Modal */}
      <Dialog open={reqOpen} onOpenChange={setReqOpen} title="Add Staffing Coverage Rule">
        <form onSubmit={createReq} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium">Rule name *</span>
            <input
              required
              value={reqForm.name}
              onChange={(e) => setReqForm((p) => ({ ...p, name: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium">Scope</span>
              <select
                value={reqForm.scopeType}
                onChange={(e) => setReqForm((p) => ({ ...p, scopeType: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="WORKSPACE">Workspace</option>
                <option value="DEPARTMENT">Department</option>
                <option value="BRANCH">Branch</option>
              </select>
            </label>
            {reqForm.scopeType === 'DEPARTMENT' && (
              <label className="space-y-1">
                <span className="font-medium">Department</span>
                <select
                  value={reqForm.departmentId}
                  onChange={(e) => setReqForm((p) => ({ ...p, departmentId: e.target.value }))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                >
                  <option value="">Any</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {reqForm.scopeType === 'BRANCH' && (
              <label className="space-y-1">
                <span className="font-medium">Branch</span>
                <select
                  value={reqForm.branchId}
                  onChange={(e) => setReqForm((p) => ({ ...p, branchId: e.target.value }))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                >
                  <option value="">Any</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <label className="block space-y-1">
            <span className="font-medium">Shift</span>
            <select
              value={reqForm.shiftId}
              onChange={(e) => setReqForm((p) => ({ ...p, shiftId: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            >
              <option value="">All active shifts</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium">Min staff</span>
              <input
                type="number"
                min={1}
                value={reqForm.minStaffCount}
                onChange={(e) => setReqForm((p) => ({ ...p, minStaffCount: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Target staff</span>
              <input
                type="number"
                min={1}
                value={reqForm.targetStaffCount}
                onChange={(e) => setReqForm((p) => ({ ...p, targetStaffCount: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setReqOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Rule
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Post Open Shift Modal */}
      <Dialog open={openShiftModal} onOpenChange={setOpenShiftModal} title="Post Open / Emergency Shift">
        <form onSubmit={postOpenShift} className="space-y-3 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium">Shift *</span>
              <select
                required
                value={openForm.shiftId}
                onChange={(e) => setOpenForm((p) => ({ ...p, shiftId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium">Date *</span>
              <input
                type="date"
                required
                value={openForm.date}
                onChange={(e) => setOpenForm((p) => ({ ...p, date: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Slots needed</span>
              <input
                type="number"
                min={1}
                value={openForm.slotsRequired}
                onChange={(e) => setOpenForm((p) => ({ ...p, slotsRequired: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Claim mode</span>
              <select
                value={openForm.claimMode}
                onChange={(e) => setOpenForm((p) => ({ ...p, claimMode: e.target.value as any }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="APPROVAL_REQUIRED">Approval required</option>
                <option value="INSTANT">Instant claim (first-come atomic)</option>
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={openForm.isEmergency}
              onChange={(e) => setOpenForm((p) => ({ ...p, isEmergency: e.target.checked }))}
            />
            Flag as emergency shift
          </label>
          <label className="block space-y-1">
            <span className="font-medium">Notes</span>
            <input
              value={openForm.notes}
              onChange={(e) => setOpenForm((p) => ({ ...p, notes: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpenShiftModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Post Open Shift
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Deterministic Candidate Ranking Dialog */}
      <Dialog
        open={suggestModalOpen}
        onOpenChange={setSuggestModalOpen}
        title={suggestions ? `Suggested Candidates — ${suggestions.shiftName} (${suggestions.date})` : 'Evaluating Candidates'}
        description="Deterministic rule-based match by conflict eligibility, preferences, availability, and weekly load (zero AI charges)."
        className="max-w-xl"
      >
        {!suggestions ? (
          <p className="py-6 text-center text-xs text-muted-foreground">Scoring eligible employees...</p>
        ) : (
          <div className="max-h-[60vh] space-y-2 overflow-y-auto text-xs">
            {suggestions.candidates.map((c) => (
              <div key={c.employeeId} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-3">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">
                    {c.employeeName} <span className="font-mono text-[11px] text-muted-foreground">({c.employeeCode})</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{(c.reasons || []).join(' · ')}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="rounded bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
                    {c.score} pts
                  </span>
                  <Button
                    size="sm"
                    disabled={!c.eligible || saving}
                    onClick={() => assignSuggested(c.employeeId)}
                  >
                    Assign
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
}
