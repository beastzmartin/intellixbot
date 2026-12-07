'use client';

import React, { useMemo, useState } from 'react';
import {
  Clock,
  Copy,
  Edit3,
  History,
  Layers,
  Plus,
  Search,
  Shield,
  Trash2,
} from 'lucide-react';
import { hrmsApi } from '@/lib/api/hrms.api';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

const SHIFT_TYPES = [
  'FIXED',
  'FLEXIBLE',
  'ROTATIONAL',
  'OVERNIGHT',
  'SPLIT',
  'PART_TIME',
  'TEMPORARY',
  'CUSTOM',
] as const;

const ALLOWANCE_MODES = ['NONE', 'PER_DAY', 'PER_HOUR', 'PER_MONTH', 'OVERNIGHT_BONUS'] as const;
const WEEKDAYS = [
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' },
  { id: 6, label: 'Sat' },
  { id: 7, label: 'Sun' },
];

export interface ShiftTemplatesTabProps {
  workspaceId: string;
  shifts: any[];
  branches: any[];
  departments: any[];
  policies: any[];
  canManage: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const emptyForm = () => ({
  id: '' as string,
  name: '',
  code: '',
  description: '',
  status: 'ACTIVE' as 'DRAFT' | 'ACTIVE' | 'ARCHIVED',
  shiftType: 'FIXED',
  startTime: '09:00',
  endTime: '18:00',
  flexibleWindowStart: '',
  flexibleWindowEnd: '',
  flexCoreStart: '',
  flexCoreEnd: '',
  isOvernight: false,
  breakMinutes: 60,
  paidBreakMinutes: 0,
  graceMinutes: 15,
  earlyDepartureGraceMinutes: 0,
  minWorkMinutes: 480,
  halfDayMinutes: 240,
  maxDailyWorkMinutes: 720,
  minRestMinutesAfter: 480,
  overtimeThresholdMinutes: 480,
  workingDays: [1, 2, 3, 4, 5] as number[],
  weeklyOffDays: [6, 7] as number[],
  applicableBranchIds: [] as string[],
  applicableDepartmentIds: [] as string[],
  compatiblePolicyIds: [] as string[],
  minStaffingCount: 0,
  targetStaffingCount: 0,
  requiredMethodsList: [] as string[],
  color: '#2563eb',
  isDefault: false,
  timezone: 'UTC',
  shiftAllowanceAmount: 0,
  shiftAllowanceMode: 'NONE',
  changeReason: '',
  splitSegments: [
    { id: 'seg_1', label: 'Morning Block', startTime: '08:00', endTime: '12:00', isPaid: true, isOptional: false, crossesMidnight: false, graceMinutes: 10 },
    { id: 'seg_2', label: 'Evening Block', startTime: '14:00', endTime: '18:00', isPaid: true, isOptional: false, crossesMidnight: false, graceMinutes: 10 },
  ] as Array<{
    id?: string;
    label?: string;
    startTime: string;
    endTime: string;
    isPaid?: boolean;
    isOptional?: boolean;
    crossesMidnight?: boolean;
    graceMinutes?: number;
  }>,
});

export function ShiftTemplatesTab({
  workspaceId,
  shifts,
  branches,
  departments,
  policies,
  canManage,
  onRefresh,
  onNotify,
}: ShiftTemplatesTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [versionOpen, setVersionOpen] = useState(false);
  const [versionLoading, setVersionLoading] = useState(false);
  const [versionData, setVersionData] = useState<{ shift: any; versions: any[] } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shifts.filter((s) => {
      const st = String(s.status || (s.isActive ? 'ACTIVE' : 'ARCHIVED')).toUpperCase();
      if (statusFilter !== 'ALL' && st !== statusFilter) return false;
      if (typeFilter !== 'ALL' && String(s.shiftType || '').toUpperCase() !== typeFilter) return false;
      if (q && !`${s.name} ${s.code}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [shifts, search, statusFilter, typeFilter]);

  const openCreate = () => {
    setForm(emptyForm());
    setEditorOpen(true);
  };

  const openEdit = (s: any) => {
    const offDays = Array.isArray(s.weeklyOffDays) ? s.weeklyOffDays.map(Number) : [6, 7];
    const workDays = Array.isArray(s.workingDays) && s.workingDays.length > 0
      ? s.workingDays.map(Number)
      : [1, 2, 3, 4, 5, 6, 7].filter((d) => !offDays.includes(d));
    const reqMethods = Array.isArray(s.requiredMethods?.methods) ? s.requiredMethods.methods.map(String) : [];

    setForm({
      id: s.id,
      name: s.name || '',
      code: s.code || '',
      description: s.description || '',
      status: (s.status || 'ACTIVE') as 'DRAFT' | 'ACTIVE' | 'ARCHIVED',
      shiftType: s.shiftType || 'FIXED',
      startTime: s.startTime || '09:00',
      endTime: s.endTime || '18:00',
      flexibleWindowStart: s.flexibleWindowStart || '',
      flexibleWindowEnd: s.flexibleWindowEnd || '',
      flexCoreStart: s.flexCoreStart || '',
      flexCoreEnd: s.flexCoreEnd || '',
      isOvernight: Boolean(s.isOvernight),
      breakMinutes: s.breakMinutes ?? 60,
      paidBreakMinutes: s.paidBreakMinutes ?? 0,
      graceMinutes: s.graceMinutes ?? 15,
      earlyDepartureGraceMinutes: s.earlyDepartureGraceMinutes ?? 0,
      minWorkMinutes: s.minWorkMinutes ?? 480,
      halfDayMinutes: s.halfDayMinutes ?? 240,
      maxDailyWorkMinutes: s.maxDailyWorkMinutes ?? 720,
      minRestMinutesAfter: s.minRestMinutesAfter ?? 480,
      overtimeThresholdMinutes: s.overtimeThresholdMinutes ?? 480,
      workingDays: workDays,
      weeklyOffDays: offDays,
      applicableBranchIds: Array.isArray(s.applicableBranchIds) ? s.applicableBranchIds : [],
      applicableDepartmentIds: Array.isArray(s.applicableDepartmentIds) ? s.applicableDepartmentIds : [],
      compatiblePolicyIds: Array.isArray(s.compatiblePolicyIds) ? s.compatiblePolicyIds : [],
      minStaffingCount: s.minStaffingCount ?? 0,
      targetStaffingCount: s.targetStaffingCount ?? 0,
      requiredMethodsList: reqMethods,
      color: s.color || '#2563eb',
      isDefault: Boolean(s.isDefault),
      timezone: s.timezone || 'UTC',
      shiftAllowanceAmount: Number(s.shiftAllowanceAmount || 0),
      shiftAllowanceMode: s.shiftAllowanceMode || 'NONE',
      changeReason: '',
      splitSegments: Array.isArray(s.splitSegments) && s.splitSegments.length > 0
        ? s.splitSegments.map((seg: any, idx: number) => ({
            id: seg.id || seg.key || `seg_${idx + 1}`,
            label: seg.label || seg.name || `Segment ${idx + 1}`,
            startTime: seg.startTime || '08:00',
            endTime: seg.endTime || '12:00',
            isPaid: seg.isPaid !== false,
            isOptional: Boolean(seg.isOptional),
            crossesMidnight: Boolean(seg.crossesMidnight),
            graceMinutes: seg.graceMinutes ?? 10,
          }))
        : emptyForm().splitSegments,
    });
    setEditorOpen(true);
  };

  const toggleDay = (dayId: number) => {
    setForm((prev) => {
      const nextWork = prev.workingDays.includes(dayId)
        ? prev.workingDays.filter((d) => d !== dayId)
        : [...prev.workingDays, dayId].sort((a, b) => a - b);
      const nextOff = [1, 2, 3, 4, 5, 6, 7].filter((d) => !nextWork.includes(d));
      return { ...prev, workingDays: nextWork, weeklyOffDays: nextOff };
    });
  };

  const toggleMethod = (m: string) => {
    setForm((prev) => ({
      ...prev,
      requiredMethodsList: prev.requiredMethodsList.includes(m)
        ? prev.requiredMethodsList.filter((x) => x !== m)
        : [...prev.requiredMethodsList, m],
    }));
  };

  const saveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name,
        code: form.code,
        description: form.description || null,
        status: form.status,
        shiftType: form.shiftType,
        startTime: form.startTime,
        endTime: form.endTime,
        flexibleWindowStart: form.flexibleWindowStart || null,
        flexibleWindowEnd: form.flexibleWindowEnd || null,
        flexCoreStart: form.flexCoreStart || null,
        flexCoreEnd: form.flexCoreEnd || null,
        isOvernight: form.isOvernight,
        breakMinutes: Number(form.breakMinutes),
        paidBreakMinutes: Number(form.paidBreakMinutes),
        graceMinutes: Number(form.graceMinutes),
        earlyDepartureGraceMinutes: Number(form.earlyDepartureGraceMinutes),
        minWorkMinutes: Number(form.minWorkMinutes),
        halfDayMinutes: form.halfDayMinutes ? Number(form.halfDayMinutes) : null,
        maxDailyWorkMinutes: form.maxDailyWorkMinutes ? Number(form.maxDailyWorkMinutes) : null,
        minRestMinutesAfter: form.minRestMinutesAfter ? Number(form.minRestMinutesAfter) : null,
        overtimeThresholdMinutes: Number(form.overtimeThresholdMinutes),
        workingDays: form.workingDays,
        weeklyOffDays: form.weeklyOffDays,
        applicableBranchIds: form.applicableBranchIds.length > 0 ? form.applicableBranchIds : null,
        applicableDepartmentIds: form.applicableDepartmentIds.length > 0 ? form.applicableDepartmentIds : null,
        compatiblePolicyIds: form.compatiblePolicyIds.length > 0 ? form.compatiblePolicyIds : null,
        minStaffingCount: Number(form.minStaffingCount),
        targetStaffingCount: Number(form.targetStaffingCount),
        requiredMethods: form.requiredMethodsList.length > 0 ? { methods: form.requiredMethodsList } : null,
        color: form.color,
        isDefault: form.isDefault,
        timezone: form.timezone || 'UTC',
        shiftAllowanceAmount: Number(form.shiftAllowanceAmount || 0),
        shiftAllowanceMode: form.shiftAllowanceMode,
        changeReason: form.changeReason || undefined,
      };
      if (form.shiftType === 'SPLIT') {
        payload.splitSegments = form.splitSegments;
      }
      await hrmsApi.saveShift(workspaceId, payload, form.id || undefined);
      setEditorOpen(false);
      onNotify('success', form.id ? 'Shift template updated and new version snapshotted.' : 'Shift template created.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to save shift template');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (s: any) => {
    try {
      await hrmsApi.duplicateShift(workspaceId, s.id, { saveAsDraft: true });
      onNotify('success', `Duplicated ${s.name} as Draft.`);
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not duplicate shift');
    }
  };

  const handleStatusChange = async (s: any, nextStatus: 'DRAFT' | 'ACTIVE' | 'ARCHIVED') => {
    try {
      await hrmsApi.updateShiftStatus(workspaceId, s.id, nextStatus, `Transitioned to ${nextStatus}`);
      onNotify('success', `Shift ${s.code} marked ${nextStatus}.`);
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to update shift status');
    }
  };

  const openVersions = async (s: any) => {
    setVersionOpen(true);
    setVersionLoading(true);
    try {
      const data = await hrmsApi.listShiftVersions(workspaceId, s.id);
      setVersionData(data);
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not load shift versions');
      setVersionOpen(false);
    } finally {
      setVersionLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or code..."
              className="h-8 rounded-lg border border-border bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by shift status"
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
          >
            <option value="ALL">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="DRAFT">Draft</option>
            <option value="ARCHIVED">Archived</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by shift type"
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
          >
            <option value="ALL">All types</option>
            {SHIFT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t.replace('_', ' ')}
              </option>
            ))}
          </select>
        </div>
        {canManage && (
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> New shift template
          </Button>
        )}
      </div>

      {/* Cards grid */}
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map((s) => {
          const st = String(s.status || (s.isActive ? 'ACTIVE' : 'ARCHIVED')).toUpperCase();
          return (
            <div key={s.id} className="flex flex-col justify-between rounded-xl border border-border bg-surface p-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: s.color || '#2563eb' }} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{s.name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {s.code} · v{s.currentVersion ?? 1}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {s.isDefault && (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                        DEFAULT
                      </span>
                    )}
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-medium',
                        st === 'ACTIVE'
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                          : st === 'DRAFT'
                            ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                            : 'bg-zinc-500/15 text-muted-foreground',
                      )}
                    >
                      {st}
                    </span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-foreground">
                  <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 font-mono tabular-nums">
                    <Clock className="h-3 w-3 text-muted-foreground" />
                    {s.startTime}–{s.endTime}
                  </span>
                  <span className="rounded-md bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {s.shiftType}
                  </span>
                  {s.isOvernight && (
                    <span className="rounded-md bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                      Cross-midnight
                    </span>
                  )}
                </div>

                {Array.isArray(s.splitSegments) && s.splitSegments.length > 0 && (
                  <div className="mt-2.5 space-y-1 rounded-lg border border-border/70 bg-background/60 p-2">
                    <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      {s.splitSegments.length} split segments
                    </p>
                    {s.splitSegments.map((seg: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between text-[11px] text-foreground">
                        <span className="truncate">{seg.label || seg.name || `Segment ${idx + 1}`}</span>
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {seg.startTime}–{seg.endTime}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11px] text-muted-foreground">
                  <span>Min work: <strong className="text-foreground tabular-nums">{s.minWorkMinutes}m</strong></span>
                  <span>Grace: <strong className="text-foreground tabular-nums">{s.graceMinutes}m</strong></span>
                  <span>Paid break: <strong className="text-foreground tabular-nums">{s.paidBreakMinutes ?? 0}m</strong></span>
                  <span>
                    Staffing: <strong className="text-foreground tabular-nums">{s.minStaffingCount ?? 0}/{s.targetStaffingCount ?? 0}</strong>
                  </span>
                  {s.flexCoreStart && s.flexCoreEnd && (
                    <span className="col-span-2">
                      Core hours: <strong className="font-mono text-foreground">{s.flexCoreStart}–{s.flexCoreEnd}</strong>
                    </span>
                  )}
                  {s.shiftAllowanceMode && s.shiftAllowanceMode !== 'NONE' && (
                    <span className="col-span-2 text-emerald-700 dark:text-emerald-400">
                      Allowance: {s.shiftAllowanceAmount} ({s.shiftAllowanceMode.replace('_', ' ')})
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => openVersions(s)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <History className="h-3.5 w-3.5" /> Versions
                </button>
                {canManage && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleDuplicate(s)}
                      title="Duplicate as draft"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-foreground hover:bg-surface-hover"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    {st !== 'ACTIVE' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(s, 'ACTIVE')}
                        className="inline-flex h-7 items-center rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 text-xs font-medium text-emerald-700 dark:text-emerald-400"
                      >
                        Activate
                      </button>
                    )}
                    {st === 'ACTIVE' && !s.isDefault && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(s, 'ARCHIVED')}
                        className="inline-flex h-7 items-center rounded-md border border-border px-2 text-xs text-muted-foreground hover:bg-surface-hover"
                      >
                        Archive
                      </button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => openEdit(s)}>
                      <Edit3 className="h-3 w-3" /> Edit
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="col-span-full rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
            No shift templates match your current filter.
          </div>
        )}
      </div>

      {/* Create / Edit Dialog */}
      <Dialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        title={form.id ? `Edit Shift Template — ${form.code}` : 'Create Shift Template'}
        description="Configure shift timing, break & grace rules, split-shift segments, staffing targets, and policy integration."
        className="max-w-3xl"
      >
        <form onSubmit={saveShift} className="max-h-[78vh] space-y-5 overflow-y-auto pr-1 text-xs">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="font-medium text-foreground">Shift name *</span>
              <input
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Code *</span>
              <input
                required
                value={form.code}
                onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                className="h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Shift type</span>
              <select
                value={form.shiftType}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    shiftType: e.target.value,
                    isOvernight: e.target.value === 'OVERNIGHT' ? true : p.isOvernight,
                    minWorkMinutes: e.target.value === 'PART_TIME' ? 240 : p.minWorkMinutes,
                  }))
                }
                className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-foreground"
              >
                {SHIFT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <label className="space-y-1">
              <span className="font-medium text-foreground">Start time</span>
              <input
                type="time"
                value={form.startTime}
                onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
                className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">End time</span>
              <input
                type="time"
                value={form.endTime}
                onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
                className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Status</span>
              <select
                value={form.status}
                onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as any }))}
                className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-foreground"
              >
                <option value="ACTIVE">Active</option>
                <option value="DRAFT">Draft</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Badge color</span>
              <input
                type="color"
                value={form.color}
                onChange={(e) => setForm((p) => ({ ...p, color: e.target.value }))}
                className="h-9 w-full rounded-lg border border-border bg-background p-1"
              />
            </label>
          </div>

          {/* Flexible Core & Window */}
          {form.shiftType === 'FLEXIBLE' && (
            <div className="grid gap-3 rounded-lg border border-border bg-background/60 p-3 sm:grid-cols-4">
              <label className="space-y-1">
                <span className="text-muted-foreground">Arrival window start</span>
                <input
                  type="time"
                  value={form.flexibleWindowStart}
                  onChange={(e) => setForm((p) => ({ ...p, flexibleWindowStart: e.target.value }))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                />
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">Departure window end</span>
                <input
                  type="time"
                  value={form.flexibleWindowEnd}
                  onChange={(e) => setForm((p) => ({ ...p, flexibleWindowEnd: e.target.value }))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                />
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">Core hours start</span>
                <input
                  type="time"
                  value={form.flexCoreStart}
                  onChange={(e) => setForm((p) => ({ ...p, flexCoreStart: e.target.value }))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                />
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">Core hours end</span>
                <input
                  type="time"
                  value={form.flexCoreEnd}
                  onChange={(e) => setForm((p) => ({ ...p, flexCoreEnd: e.target.value }))}
                  className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
                />
              </label>
            </div>
          )}

          {/* Split Segment Builder */}
          {form.shiftType === 'SPLIT' && (
            <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                  <Layers className="h-3.5 w-3.5" /> Multi-Segment Split Windows
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setForm((p) => ({
                      ...p,
                      splitSegments: [
                        ...p.splitSegments,
                        {
                          id: `seg_${p.splitSegments.length + 1}`,
                          label: `Segment ${p.splitSegments.length + 1}`,
                          startTime: '18:30',
                          endTime: '21:30',
                          isPaid: true,
                          isOptional: false,
                          crossesMidnight: false,
                          graceMinutes: 10,
                        },
                      ],
                    }))
                  }
                >
                  <Plus className="h-3 w-3" /> Add segment
                </Button>
              </div>
              <div className="space-y-2">
                {form.splitSegments.map((seg, idx) => (
                  <div key={idx} className="grid items-center gap-2 rounded-lg border border-border bg-surface p-2 sm:grid-cols-12">
                    <input
                      placeholder="Label"
                      value={seg.label || ''}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          splitSegments: p.splitSegments.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)),
                        }))
                      }
                      className="h-8 rounded border border-border bg-background px-2 text-foreground sm:col-span-3"
                    />
                    <input
                      type="time"
                      value={seg.startTime}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          splitSegments: p.splitSegments.map((x, i) => (i === idx ? { ...x, startTime: e.target.value } : x)),
                        }))
                      }
                      className="h-8 rounded border border-border bg-background px-2 text-foreground sm:col-span-2"
                    />
                    <input
                      type="time"
                      value={seg.endTime}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          splitSegments: p.splitSegments.map((x, i) => (i === idx ? { ...x, endTime: e.target.value } : x)),
                        }))
                      }
                      className="h-8 rounded border border-border bg-background px-2 text-foreground sm:col-span-2"
                    />
                    <input
                      type="number"
                      min={0}
                      placeholder="Grace"
                      title="Segment grace minutes"
                      value={seg.graceMinutes ?? 10}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          splitSegments: p.splitSegments.map((x, i) =>
                            i === idx ? { ...x, graceMinutes: Number(e.target.value) } : x,
                          ),
                        }))
                      }
                      className="h-8 rounded border border-border bg-background px-2 text-foreground sm:col-span-1"
                    />
                    <label className="flex items-center gap-1 text-[11px] sm:col-span-1">
                      <input
                        type="checkbox"
                        checked={seg.isPaid !== false}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            splitSegments: p.splitSegments.map((x, i) => (i === idx ? { ...x, isPaid: e.target.checked } : x)),
                          }))
                        }
                      />
                      Paid
                    </label>
                    <label className="flex items-center gap-1 text-[11px] sm:col-span-2">
                      <input
                        type="checkbox"
                        checked={Boolean(seg.isOptional)}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            splitSegments: p.splitSegments.map((x, i) => (i === idx ? { ...x, isOptional: e.target.checked } : x)),
                          }))
                        }
                      />
                      Optional
                    </label>
                    <button
                      type="button"
                      disabled={form.splitSegments.length <= 2}
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          splitSegments: p.splitSegments.filter((_, i) => i !== idx),
                        }))
                      }
                      className="inline-flex h-8 items-center justify-center rounded border border-border text-muted-foreground hover:text-destructive disabled:opacity-40 sm:col-span-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Numeric hours & breaks */}
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="space-y-1">
              <span className="font-medium text-foreground">Min work (m)</span>
              <input
                type="number"
                min={30}
                value={form.minWorkMinutes}
                onChange={(e) => setForm((p) => ({ ...p, minWorkMinutes: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Half-day threshold (m)</span>
              <input
                type="number"
                min={30}
                value={form.halfDayMinutes}
                onChange={(e) => setForm((p) => ({ ...p, halfDayMinutes: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Max daily work (m)</span>
              <input
                type="number"
                min={60}
                value={form.maxDailyWorkMinutes}
                onChange={(e) => setForm((p) => ({ ...p, maxDailyWorkMinutes: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">OT after (m)</span>
              <input
                type="number"
                min={30}
                value={form.overtimeThresholdMinutes}
                onChange={(e) => setForm((p) => ({ ...p, overtimeThresholdMinutes: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Total break (m)</span>
              <input
                type="number"
                min={0}
                value={form.breakMinutes}
                onChange={(e) => setForm((p) => ({ ...p, breakMinutes: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Paid break (m)</span>
              <input
                type="number"
                min={0}
                value={form.paidBreakMinutes}
                onChange={(e) => setForm((p) => ({ ...p, paidBreakMinutes: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Late grace (m)</span>
              <input
                type="number"
                min={0}
                value={form.graceMinutes}
                onChange={(e) => setForm((p) => ({ ...p, graceMinutes: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Early exit grace (m)</span>
              <input
                type="number"
                min={0}
                value={form.earlyDepartureGraceMinutes}
                onChange={(e) => setForm((p) => ({ ...p, earlyDepartureGraceMinutes: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>

          {/* Working Days */}
          <div className="space-y-1.5">
            <span className="font-medium text-foreground">Working days</span>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((d) => {
                const active = form.workingDays.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => toggleDay(d.id)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:bg-surface-hover',
                    )}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Allowance, Staffing & Verification Methods */}
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="space-y-1">
              <span className="font-medium text-foreground">Shift allowance mode</span>
              <select
                value={form.shiftAllowanceMode}
                onChange={(e) => setForm((p) => ({ ...p, shiftAllowanceMode: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                {ALLOWANCE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Allowance amount</span>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.shiftAllowanceAmount}
                onChange={(e) => setForm((p) => ({ ...p, shiftAllowanceAmount: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Min staffing</span>
              <input
                type="number"
                min={0}
                value={form.minStaffingCount}
                onChange={(e) => setForm((p) => ({ ...p, minStaffingCount: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Target staffing</span>
              <input
                type="number"
                min={0}
                value={form.targetStaffingCount}
                onChange={(e) => setForm((p) => ({ ...p, targetStaffingCount: Number(e.target.value) }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <Shield className="h-3.5 w-3.5" /> Required capture verification methods
              </span>
              <div className="flex flex-wrap gap-1.5">
                {['GPS', 'QR', 'SELFIE', 'BIOMETRIC'].map((m) => {
                  const active = form.requiredMethodsList.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleMethod(m)}
                      className={cn(
                        'rounded border px-2 py-1 text-[11px] font-medium',
                        active ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground',
                      )}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Change reason (audit & version note)</span>
              <input
                value={form.changeReason}
                onChange={(e) => setForm((p) => ({ ...p, changeReason: e.target.value }))}
                placeholder="Optional note recorded in version snapshot"
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5 font-medium text-foreground">
              <input
                type="checkbox"
                checked={form.isOvernight}
                onChange={(e) => setForm((p) => ({ ...p, isOvernight: e.target.checked }))}
              />
              Overnight (cross-midnight) shift
            </label>
            <label className="flex items-center gap-1.5 font-medium text-foreground">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(e) => setForm((p) => ({ ...p, isDefault: e.target.checked }))}
              />
              Workspace default fallback shift
            </label>
          </div>

          {(branches.length > 0 || departments.length > 0 || policies.length > 0) && (
            <div className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-3">
              <div>
                <p className="mb-1 font-medium text-foreground">Applicable branches</p>
                <div className="max-h-24 space-y-1 overflow-y-auto">
                  {branches.map((b) => (
                    <label key={b.id} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={form.applicableBranchIds.includes(b.id)}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            applicableBranchIds: e.target.checked
                              ? [...p.applicableBranchIds, b.id]
                              : p.applicableBranchIds.filter((x) => x !== b.id),
                          }))
                        }
                      />
                      {b.name}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1 font-medium text-foreground">Applicable departments</p>
                <div className="max-h-24 space-y-1 overflow-y-auto">
                  {departments.map((d) => (
                    <label key={d.id} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={form.applicableDepartmentIds.includes(d.id)}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            applicableDepartmentIds: e.target.checked
                              ? [...p.applicableDepartmentIds, d.id]
                              : p.applicableDepartmentIds.filter((x) => x !== d.id),
                          }))
                        }
                      />
                      {d.name}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1 font-medium text-foreground">Compatible attendance policies</p>
                <div className="max-h-24 space-y-1 overflow-y-auto">
                  {policies.map((pol) => (
                    <label key={pol.id} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={form.compatiblePolicyIds.includes(pol.id)}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            compatiblePolicyIds: e.target.checked
                              ? [...p.compatiblePolicyIds, pol.id]
                              : p.compatiblePolicyIds.filter((x) => x !== pol.id),
                          }))
                        }
                      />
                      {pol.name}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {form.id ? 'Save New Version' : 'Create Shift Template'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Version History Dialog */}
      <Dialog
        open={versionOpen}
        onOpenChange={setVersionOpen}
        title={versionData ? `Version History — ${versionData.shift?.name}` : 'Shift Version History'}
        description="Immutable version snapshots preserved for historical attendance and payroll calculations."
        className="max-w-xl"
      >
        {versionLoading ? (
          <p className="py-6 text-center text-xs text-muted-foreground">Loading versions...</p>
        ) : (
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {(versionData?.versions || []).map((v: any) => (
              <div key={v.id} className="rounded-lg border border-border bg-background p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">Version v{v.version}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {new Date(v.createdAt).toLocaleString()}
                  </span>
                </div>
                {v.changeReason && <p className="mt-1 text-muted-foreground">{v.changeReason}</p>}
                {v.snapshot && (
                  <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">
                    {v.snapshot.startTime}–{v.snapshot.endTime} · {v.snapshot.shiftType} · Min {v.snapshot.minWorkMinutes}m · Allowance{' '}
                    {v.snapshot.shiftAllowanceAmount ?? 0} ({v.snapshot.shiftAllowanceMode || 'NONE'})
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
}
