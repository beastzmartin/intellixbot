'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Lock,
  Send,
  Sparkles,
  Undo2,
  Users,
} from 'lucide-react';
import { hrmsApi } from '@/lib/api/hrms.api';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

export interface RosterPlannerTabProps {
  workspaceId: string;
  roster: any | null;
  departments: any[];
  branches: any[];
  teams: any[];
  employees: any[];
  canManage: boolean;
  filters: {
    from: string;
    view: 'daily' | 'weekly' | 'monthly';
    groupBy: 'employee' | 'team' | 'department' | 'branch' | 'shift';
    departmentId: string;
    branchId: string;
    teamId: string;
    shiftId: string;
    search: string;
    page: number;
  };
  onFiltersChange: (next: Partial<RosterPlannerTabProps['filters']>) => void;
  onShiftRange: (dir: -1 | 1) => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function RosterPlannerTab({
  workspaceId,
  roster,
  departments,
  branches,
  teams,
  employees,
  canManage,
  filters,
  onFiltersChange,
  onShiftRange,
  onRefresh,
  onNotify,
}: RosterPlannerTabProps) {
  const [activeStampShiftId, setActiveStampShiftId] = useState<string>('');
  const [stagedEdits, setStagedEdits] = useState<
    Array<{
      employeeId: string;
      employeeName: string;
      date: string;
      shiftId: string | null;
      status: string;
      workMode: string;
    }>
  >([]);
  const [saving, setSaving] = useState(false);

  // Modals
  const [cellModal, setCellModal] = useState<{
    employeeId: string;
    employeeName: string;
    date: string;
    shiftId: string;
    status: string;
    workMode: string;
    isLockedOverride: boolean;
    notes: string;
    overrideConflictReason: string;
    publishImmediately: boolean;
  } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [diffData, setDiffData] = useState<any | null>(null);
  const [publications, setPublications] = useState<any[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [bulkForm, setBulkForm] = useState({
    employeeIds: [] as string[],
    from: filters.from,
    to: roster?.to || filters.from,
    shiftId: '',
    status: 'SCHEDULED',
    workMode: 'ON_SITE',
    publishState: 'DRAFT' as 'DRAFT' | 'PUBLISHED',
    overwriteManual: false,
    overrideConflictReason: '',
  });

  const [copyForm, setCopyForm] = useState({
    sourceFrom: filters.from,
    sourceTo: roster?.to || filters.from,
    targetFrom: new Date(new Date(`${filters.from}T00:00:00Z`).getTime() + 7 * 86_400_000).toISOString().slice(0, 10),
    publishState: 'DRAFT' as 'DRAFT' | 'PUBLISHED',
    overwriteManual: false,
  });

  const [publishForm, setPublishForm] = useState({
    scheduledFor: '',
    requiresAcknowledgment: false,
    notifyEmployees: true,
    notes: '',
    overrideConflictReason: '',
  });

  const shifts: any[] = roster?.shifts || [];
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);

  const stageChange = (employeeId: string, employeeName: string, date: string, shiftId: string | null, status = 'SCHEDULED', workMode = 'ON_SITE') => {
    if (!canManage) return;
    setStagedEdits((prev) => [
      ...prev.filter((e) => !(e.employeeId === employeeId && e.date === date)),
      { employeeId, employeeName, date, shiftId, status, workMode },
    ]);
  };

  const undoLastStage = () => {
    setStagedEdits((prev) => prev.slice(0, -1));
  };

  const commitStagedDrafts = async () => {
    if (stagedEdits.length === 0) return;
    setSaving(true);
    try {
      const res = await hrmsApi.saveDraftBatch(workspaceId, {
        entries: stagedEdits.map((s) => ({
          employeeId: s.employeeId,
          date: s.date,
          shiftId: s.shiftId,
          status: s.status,
          workMode: s.workMode,
        })),
      });
      setStagedEdits([]);
      onNotify('success', `Saved ${res.savedCount} cell(s) to Unpublished Drafts.`);
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not stage draft edits');
    } finally {
      setSaving(false);
    }
  };

  const openPublishDialog = async () => {
    setPublishOpen(true);
    setDiffData(null);
    try {
      const diff = await hrmsApi.getPublicationDiff(workspaceId, {
        from: roster?.from || filters.from,
        to: roster?.to || filters.from,
        departmentId: filters.departmentId || undefined,
        branchId: filters.branchId || undefined,
      });
      setDiffData(diff);
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not compute pre-publish diff');
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const pub = await hrmsApi.publishRoster(workspaceId, {
        from: roster?.from || filters.from,
        to: roster?.to || filters.from,
        departmentId: filters.departmentId || undefined,
        branchId: filters.branchId || undefined,
        scheduledFor: publishForm.scheduledFor ? new Date(publishForm.scheduledFor).toISOString() : null,
        requiresAcknowledgment: publishForm.requiresAcknowledgment,
        notifyEmployees: publishForm.notifyEmployees,
        notes: publishForm.notes || undefined,
        overrideConflictReason: publishForm.overrideConflictReason || undefined,
      });
      setPublishOpen(false);
      onNotify(
        'success',
        pub.status === 'SCHEDULED'
          ? `Scheduled roster publication v${pub.version} for ${new Date(pub.scheduledFor).toLocaleString()}.`
          : `Published roster v${pub.version} to ${pub.affectedEmployeeCount} affected employee(s).`,
      );
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not publish roster');
    } finally {
      setSaving(false);
    }
  };

  const saveCellModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cellModal) return;
    setSaving(true);
    try {
      await hrmsApi.upsertRosterEntry(workspaceId, {
        employeeId: cellModal.employeeId,
        date: cellModal.date,
        shiftId: cellModal.status === 'OFF' ? null : cellModal.shiftId || null,
        status: cellModal.status,
        workMode: cellModal.workMode,
        notes: cellModal.notes || undefined,
        isLockedOverride: cellModal.isLockedOverride,
        publishState: cellModal.publishImmediately ? 'PUBLISHED' : 'DRAFT',
        overrideConflictReason: cellModal.overrideConflictReason || undefined,
      });
      setCellModal(null);
      onNotify('success', cellModal.publishImmediately ? 'Roster cell published.' : 'Roster cell saved to Draft.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to update roster cell');
    } finally {
      setSaving(false);
    }
  };

  const submitBulkAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkForm.employeeIds.length === 0) {
      onNotify('error', 'Select at least one employee.');
      return;
    }
    setSaving(true);
    try {
      const res = await hrmsApi.bulkAssignRoster(workspaceId, {
        ...bulkForm,
        shiftId: bulkForm.status === 'OFF' ? null : bulkForm.shiftId || shifts[0]?.id || null,
        overrideConflictReason: bulkForm.overrideConflictReason || undefined,
      });
      setBulkOpen(false);
      onNotify('success', `Bulk assigned ${res.updatedCount} slot(s). Preserved ${res.skippedLockedOverrideCount} manual override(s).`);
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Bulk assignment blocked');
    } finally {
      setSaving(false);
    }
  };

  const submitCopyPeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await hrmsApi.copyRosterPeriod(workspaceId, {
        ...copyForm,
        departmentId: filters.departmentId || undefined,
        branchId: filters.branchId || undefined,
      });
      setCopyOpen(false);
      onNotify('success', `Copied ${res.copiedCount} slot(s) into ${res.targetFrom}–${res.targetTo}.`);
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not copy roster');
    } finally {
      setSaving(false);
    }
  };

  const handleAcknowledge = async () => {
    try {
      const res = await hrmsApi.acknowledgeRoster(workspaceId, {
        from: roster?.from || filters.from,
        to: roster?.to || filters.from,
      });
      onNotify('success', `Acknowledged ${res.acknowledgedCount} published schedule entry(ies).`);
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to acknowledge schedule');
    }
  };

  const groupsToRender = useMemo(() => {
    if (Array.isArray(roster?.groups) && roster.groups.length > 0 && filters.groupBy !== 'employee') {
      return roster.groups;
    }
    return [{ key: 'all', label: '', count: (roster?.rows || []).length, rows: roster?.rows || [] }];
  }, [roster, filters.groupBy]);

  return (
    <div className="space-y-4">
      {/* Control Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-background p-0.5">
            {(['daily', 'weekly', 'monthly'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => onFiltersChange({ view: v })}
                className={cn(
                  'rounded-md px-2.5 py-1 capitalize font-medium',
                  filters.view === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {v}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-1.5 py-1">
            <button type="button" onClick={() => onShiftRange(-1)} aria-label="Previous range" className="rounded p-1 hover:bg-surface-hover">
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <input
              type="date"
              value={filters.from}
              onChange={(e) => onFiltersChange({ from: e.target.value })}
              className="bg-transparent px-1 font-mono text-foreground focus:outline-none"
            />
            <button type="button" onClick={() => onShiftRange(1)} aria-label="Next range" className="rounded p-1 hover:bg-surface-hover">
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <select
            value={filters.groupBy}
            onChange={(e) => onFiltersChange({ groupBy: e.target.value as any })}
            aria-label="Group roster by"
            className="h-8 rounded-lg border border-border bg-background px-2 text-foreground"
          >
            <option value="employee">By Employee</option>
            <option value="department">Group by Department</option>
            <option value="team">Group by Team</option>
            <option value="branch">Group by Branch</option>
            <option value="shift">Group by Shift</option>
          </select>

          <input
            type="text"
            value={filters.search}
            onChange={(e) => onFiltersChange({ search: e.target.value, page: 1 })}
            placeholder="Filter name / code..."
            className="h-8 w-36 rounded-lg border border-border bg-background px-2.5 text-foreground placeholder:text-muted-foreground"
          />

          <select
            value={filters.departmentId}
            onChange={(e) => onFiltersChange({ departmentId: e.target.value, page: 1 })}
            className="h-8 rounded-lg border border-border bg-background px-2 text-foreground"
          >
            <option value="">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleAcknowledge}>
            <Check className="h-3.5 w-3.5" /> Acknowledge Schedule
          </Button>
          {canManage && (
            <>
              <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)}>
                <Users className="h-3.5 w-3.5" /> Bulk Assign
              </Button>
              <Button size="sm" variant="outline" onClick={() => setCopyOpen(true)}>
                <Copy className="h-3.5 w-3.5" /> Copy Period
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const list = await hrmsApi.listPublications(workspaceId).catch(() => []);
                  setPublications(list);
                  setHistoryOpen(true);
                }}
              >
                History
              </Button>
              <Button size="sm" onClick={openPublishDialog}>
                <Send className="h-3.5 w-3.5" /> Publish ({(roster?.draftCount ?? 0) + stagedEdits.length})
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Drag & Stamp Shift Palette + Staged Draft Bar */}
      {canManage && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-muted-foreground mr-1">Shift Palette (drag or select &amp; click cell):</span>
            {shifts.map((s) => {
              const selected = activeStampShiftId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', JSON.stringify({ shiftId: s.id, status: 'SCHEDULED' }))}
                  onClick={() => setActiveStampShiftId(selected ? '' : s.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors',
                    selected ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-background text-foreground hover:bg-surface-hover',
                  )}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color || '#2563eb' }} />
                  {s.code} ({s.startTime}–{s.endTime})
                </button>
              );
            })}
            <button
              type="button"
              draggable
              onDragStart={(e) => e.dataTransfer.setData('text/plain', JSON.stringify({ shiftId: null, status: 'OFF' }))}
              onClick={() => setActiveStampShiftId(activeStampShiftId === '__OFF__' ? '' : '__OFF__')}
              className={cn(
                'inline-flex items-center rounded-lg border px-2.5 py-1 font-medium',
                activeStampShiftId === '__OFF__'
                  ? 'border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                  : 'border-border bg-background text-muted-foreground hover:bg-surface-hover',
              )}
            >
              Mark OFF
            </button>
          </div>
          {stagedEdits.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="font-medium text-amber-600 dark:text-amber-400">{stagedEdits.length} unsaved cell(s)</span>
              <Button size="sm" variant="outline" onClick={undoLastStage}>
                <Undo2 className="h-3 w-3" /> Undo
              </Button>
              <Button size="sm" onClick={commitStagedDrafts} loading={saving}>
                Save Drafts
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Roster Grid */}
      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border bg-background/60">
              <th className="sticky left-0 z-10 min-w-[190px] bg-surface px-3 py-2.5 font-semibold text-foreground">
                Employee ({roster?.pagination?.total ?? (roster?.rows || []).length})
              </th>
              {(roster?.dateKeys || []).map((dk: string) => (
                <th key={dk} className="min-w-[115px] border-l border-border/60 px-2 py-2.5 text-center font-mono text-[11px] text-muted-foreground">
                  {dk.slice(5)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groupsToRender.map((grp: any) => (
              <React.Fragment key={grp.key}>
                {grp.label && (
                  <tr className="border-t border-border bg-muted/40">
                    <td colSpan={(roster?.dateKeys || []).length + 1} className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {grp.label} ({grp.count})
                    </td>
                  </tr>
                )}
                {grp.rows.map((row: any) => (
                  <tr key={row.employee.id} className="border-t border-border/60 hover:bg-surface-hover/30">
                    <td className="sticky left-0 z-10 bg-surface px-3 py-2">
                      <p className="font-medium text-foreground">{row.employee.fullName}</p>
                      <p className="font-mono text-[10px] text-muted-foreground">
                        {row.employee.employeeCode} · {row.employee.department?.name || row.employee.branch?.name || 'General'}
                      </p>
                    </td>
                    {row.days.map((d: any) => {
                      const staged = stagedEdits.find((s) => s.employeeId === row.employee.id && s.date === d.date);
                      const effectiveShift = staged ? (staged.shiftId ? shiftMap.get(staged.shiftId) || null : null) : d.shift;
                      const effectiveStatus = staged ? staged.status : d.status;
                      const isDraft = Boolean(staged) || d.hasDraftChanges;
                      const isOff = ['OFF', 'WEEKLY_OFF'].includes(effectiveStatus);
                      const isLeave = effectiveStatus === 'LEAVE';
                      const isHol = effectiveStatus === 'HOLIDAY';

                      return (
                        <td
                          key={d.date}
                          onDragOver={(e) => canManage && e.preventDefault()}
                          onDrop={(e) => {
                            if (!canManage) return;
                            e.preventDefault();
                            try {
                              const parsed = JSON.parse(e.dataTransfer.getData('text/plain'));
                              stageChange(row.employee.id, row.employee.fullName, d.date, parsed.shiftId, parsed.status);
                            } catch {
                              // Ignore non-palette drop
                            }
                          }}
                          className="border-l border-border/50 p-1 align-top"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (!canManage) return;
                              if (activeStampShiftId) {
                                stageChange(
                                  row.employee.id,
                                  row.employee.fullName,
                                  d.date,
                                  activeStampShiftId === '__OFF__' ? null : activeStampShiftId,
                                  activeStampShiftId === '__OFF__' ? 'OFF' : 'SCHEDULED',
                                  d.workMode || 'ON_SITE',
                                );
                                return;
                              }
                              setCellModal({
                                employeeId: row.employee.id,
                                employeeName: row.employee.fullName,
                                date: d.date,
                                shiftId: d.shift?.id || shifts[0]?.id || '',
                                status: d.status === 'UNASSIGNED' ? 'SCHEDULED' : d.status,
                                workMode: d.workMode || 'ON_SITE',
                                isLockedOverride: Boolean(d.isLockedOverride),
                                notes: d.notes || '',
                                overrideConflictReason: '',
                                publishImmediately: false,
                              });
                            }}
                            className={cn(
                              'w-full rounded-lg border px-2 py-1.5 text-left transition-colors',
                              isDraft && 'ring-1 ring-amber-500/60 border-amber-500/40 bg-amber-500/5',
                              isLeave && 'border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300',
                              isHol && 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
                              isOff && 'border-border bg-muted/40 text-muted-foreground',
                              !isDraft && !isLeave && !isHol && !isOff && 'border-border bg-background hover:border-border-strong',
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate font-semibold text-foreground">
                                {isLeave
                                  ? `Leave (${d.leaveType || 'Paid'})`
                                  : isHol
                                    ? d.holidayName || 'Holiday'
                                    : isOff
                                      ? 'OFF'
                                      : effectiveShift?.code || 'Unassigned'}
                              </span>
                              {d.isLockedOverride && <Lock className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />}
                            </div>
                            {!isLeave && !isHol && !isOff && effectiveShift && (
                              <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground tabular-nums">
                                {effectiveShift.startTime}–{effectiveShift.endTime}
                              </p>
                            )}
                            <div className="mt-0.5 flex items-center justify-between text-[9px] text-muted-foreground">
                              <span>{isDraft ? 'DRAFT' : d.acknowledgedAt ? 'ACK' : d.workMode || ''}</span>
                              {d.availabilityHint && <span className="text-amber-600">{d.availabilityHint === 'UNAVAILABLE' ? 'Unavail' : 'Pref Off'}</span>}
                            </div>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {roster?.pagination && roster.pagination.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Page {roster.pagination.page} of {roster.pagination.totalPages} ({roster.pagination.total} employees)
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={roster.pagination.page <= 1} onClick={() => onFiltersChange({ page: filters.page - 1 })}>
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={roster.pagination.page >= roster.pagination.totalPages}
              onClick={() => onFiltersChange({ page: filters.page + 1 })}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {/* Single Cell Edit Dialog */}
      <Dialog
        open={Boolean(cellModal)}
        onOpenChange={(open) => !open && setCellModal(null)}
        title={cellModal ? `Edit Slot — ${cellModal.employeeName} (${cellModal.date})` : 'Edit Slot'}
      >
        {cellModal && (
          <form onSubmit={saveCellModal} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium">Status</span>
                <select
                  value={cellModal.status}
                  onChange={(e) => setCellModal((p) => (p ? { ...p, status: e.target.value } : null))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                >
                  <option value="SCHEDULED">Scheduled</option>
                  <option value="MODIFIED">Modified</option>
                  <option value="OFF">Weekly Off / Rest</option>
                  <option value="REMOTE">Remote</option>
                  <option value="ON_DUTY">On Duty</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium">Work Mode</span>
                <select
                  value={cellModal.workMode}
                  onChange={(e) => setCellModal((p) => (p ? { ...p, workMode: e.target.value } : null))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                >
                  <option value="ON_SITE">On Site</option>
                  <option value="REMOTE">Remote</option>
                  <option value="HYBRID">Hybrid</option>
                  <option value="FIELD">Field</option>
                </select>
              </label>
            </div>
            {cellModal.status !== 'OFF' && (
              <label className="block space-y-1">
                <span className="font-medium">Shift</span>
                <select
                  value={cellModal.shiftId}
                  onChange={(e) => setCellModal((p) => (p ? { ...p, shiftId: e.target.value } : null))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                >
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.startTime}–{s.endTime})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block space-y-1">
              <span className="font-medium">Notes</span>
              <input
                value={cellModal.notes}
                onChange={(e) => setCellModal((p) => (p ? { ...p, notes: e.target.value } : null))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Conflict Override Reason (if overriding rest gap / max hours)</span>
              <input
                value={cellModal.overrideConflictReason}
                onChange={(e) => setCellModal((p) => (p ? { ...p, overrideConflictReason: e.target.value } : null))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cellModal.isLockedOverride}
                  onChange={(e) => setCellModal((p) => (p ? { ...p, isLockedOverride: e.target.checked } : null))}
                />
                Lock manual override (protect from rotations)
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cellModal.publishImmediately}
                  onChange={(e) => setCellModal((p) => (p ? { ...p, publishImmediately: e.target.checked } : null))}
                />
                Publish immediately (uncheck to save as Draft)
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCellModal(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                Save Cell
              </Button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Bulk Assign Dialog */}
      <Dialog open={bulkOpen} onOpenChange={setBulkOpen} title="Bulk Assign Roster" className="max-w-lg">
        <form onSubmit={submitBulkAssign} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium">From</span>
              <input
                type="date"
                value={bulkForm.from}
                onChange={(e) => setBulkForm((p) => ({ ...p, from: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">To</span>
              <input
                type="date"
                value={bulkForm.to}
                onChange={(e) => setBulkForm((p) => ({ ...p, to: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium">Shift</span>
              <select
                value={bulkForm.shiftId}
                onChange={(e) => setBulkForm((p) => ({ ...p, shiftId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="">Default / Selected</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium">Target State</span>
              <select
                value={bulkForm.publishState}
                onChange={(e) => setBulkForm((p) => ({ ...p, publishState: e.target.value as any }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="DRAFT">Draft</option>
                <option value="PUBLISHED">Published</option>
              </select>
            </label>
          </div>
          <div className="max-h-36 space-y-1 overflow-y-auto rounded border border-border p-2">
            {employees.map((emp) => (
              <label key={emp.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={bulkForm.employeeIds.includes(emp.id)}
                  onChange={(e) =>
                    setBulkForm((p) => ({
                      ...p,
                      employeeIds: e.target.checked ? [...p.employeeIds, emp.id] : p.employeeIds.filter((x) => x !== emp.id),
                    }))
                  }
                />
                <span>
                  {emp.fullName} ({emp.employeeCode})
                </span>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setBulkOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Apply Bulk Assign
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Copy Roster Dialog */}
      <Dialog open={copyOpen} onOpenChange={setCopyOpen} title="Copy Roster Period">
        <form onSubmit={submitCopyPeriod} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium">Source From</span>
              <input
                type="date"
                value={copyForm.sourceFrom}
                onChange={(e) => setCopyForm((p) => ({ ...p, sourceFrom: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Source To</span>
              <input
                type="date"
                value={copyForm.sourceTo}
                onChange={(e) => setCopyForm((p) => ({ ...p, sourceTo: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium">Target Start Date</span>
            <input
              type="date"
              value={copyForm.targetFrom}
              onChange={(e) => setCopyForm((p) => ({ ...p, targetFrom: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCopyOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Copy Period
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Pre-Publish Diff & Publish Dialog */}
      <Dialog open={publishOpen} onOpenChange={setPublishOpen} title="Publish Drafted Roster Schedule" className="max-w-xl">
        <form onSubmit={handlePublish} className="space-y-4 text-xs">
          {diffData ? (
            <div className="space-y-2 rounded-lg border border-border bg-background p-3">
              <p className="font-semibold text-foreground">
                {diffData.changeCount} draft slot(s) across {diffData.affectedEmployees?.length ?? 0} affected employee(s)
              </p>
              {diffData.blockingConflicts?.length > 0 && (
                <p className="text-red-600 dark:text-red-400">
                  {diffData.blockingConflicts.length} blocking conflict(s): {diffData.blockingConflicts[0]?.message}
                </p>
              )}
              <div className="max-h-32 space-y-1 overflow-y-auto text-[11px] text-muted-foreground">
                {(diffData.changes || []).map((c: any) => (
                  <div key={c.id}>
                    {c.date} · <strong>{c.employeeName}</strong>: {c.previousShift || c.previousStatus || 'None'} →{' '}
                    <span className="text-foreground">{c.nextShift || c.nextStatus}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground">Inspecting draft diff &amp; conflicts...</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium">Schedule future release (optional)</span>
              <input
                type="datetime-local"
                value={publishForm.scheduledFor}
                onChange={(e) => setPublishForm((p) => ({ ...p, scheduledFor: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Release notes</span>
              <input
                value={publishForm.notes}
                onChange={(e) => setPublishForm((p) => ({ ...p, notes: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={publishForm.notifyEmployees}
                onChange={(e) => setPublishForm((p) => ({ ...p, notifyEmployees: e.target.checked }))}
              />
              Notify ONLY affected employees
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={publishForm.requiresAcknowledgment}
                onChange={(e) => setPublishForm((p) => ({ ...p, requiresAcknowledgment: e.target.checked }))}
              />
              Require employee acknowledgment
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPublishOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} disabled={!diffData || diffData.changeCount === 0}>
              <Send className="h-3.5 w-3.5" /> {publishForm.scheduledFor ? 'Schedule Release' : 'Publish Now'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Publication History Dialog */}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen} title="Roster Publication History" className="max-w-lg">
        <div className="max-h-72 space-y-2 overflow-y-auto text-xs">
          {publications.map((pub) => (
            <div key={pub.id} className="rounded-lg border border-border bg-background p-3">
              <div className="flex items-center justify-between font-semibold text-foreground">
                <span>Version v{pub.version} ({pub.status})</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {String(pub.fromDate).slice(0, 10)} → {String(pub.toDate).slice(0, 10)}
                </span>
              </div>
              <p className="mt-1 text-muted-foreground">Affected: {pub.affectedEmployeeCount} employee(s) {pub.notes ? `· ${pub.notes}` : ''}</p>
            </div>
          ))}
          {publications.length === 0 && <p className="py-4 text-center text-muted-foreground">No roster publications yet.</p>}
        </div>
      </Dialog>
    </div>
  );
}
