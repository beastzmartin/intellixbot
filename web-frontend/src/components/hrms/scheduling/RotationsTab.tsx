'use client';

import React, { useState } from 'react';
import { CalendarRange, Eye, Play, Plus, Repeat } from 'lucide-react';
import { hrmsApi } from '@/lib/api/hrms.api';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

const PATTERN_TYPES = ['WEEKLY', 'FOUR_ON_TWO_OFF', 'ALTERNATING_WEEKS', 'MONTHLY', 'CUSTOM'] as const;

export interface RotationsTabProps {
  workspaceId: string;
  patterns: any[];
  assignments: any[];
  shifts: any[];
  employees: any[];
  departments: any[];
  branches: any[];
  teams: any[];
  canManage: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function RotationsTab({
  workspaceId,
  patterns,
  assignments,
  shifts,
  employees,
  departments,
  branches,
  teams,
  canManage,
  onRefresh,
  onNotify,
}: RotationsTabProps) {
  const [patternModalOpen, setPatternModalOpen] = useState(false);
  const [genModalOpen, setGenModalOpen] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewData, setPreviewData] = useState<any | null>(null);

  const [patternForm, setPatternForm] = useState({
    id: '',
    name: '',
    code: '',
    description: '',
    patternType: 'FOUR_ON_TWO_OFF',
    cycleDays: 6,
    scopeType: 'WORKSPACE',
    scopeTargetId: '',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    effectiveTo: '',
    defaultOffsetDays: 0,
    sequence: [
      { dayOffset: 0, shiftId: shifts[0]?.id || '', isOff: false, workMode: 'ON_SITE' },
      { dayOffset: 1, shiftId: shifts[0]?.id || '', isOff: false, workMode: 'ON_SITE' },
      { dayOffset: 2, shiftId: shifts[0]?.id || '', isOff: false, workMode: 'ON_SITE' },
      { dayOffset: 3, shiftId: shifts[0]?.id || '', isOff: false, workMode: 'ON_SITE' },
      { dayOffset: 4, shiftId: '', isOff: true, workMode: 'ON_SITE' },
      { dayOffset: 5, shiftId: '', isOff: true, workMode: 'ON_SITE' },
    ],
  });

  const [genForm, setGenForm] = useState({
    patternId: '',
    from: new Date().toISOString().slice(0, 10),
    to: new Date(Date.now() + 13 * 86_400_000).toISOString().slice(0, 10),
    departmentId: '',
    branchId: '',
    publishState: 'DRAFT' as 'DRAFT' | 'PUBLISHED',
    overwriteManual: false,
    offsetDays: 0,
    overrideConflictReason: '',
  });

  const [assignForm, setAssignForm] = useState({
    shiftId: shifts[0]?.id || '',
    scopeType: 'EMPLOYEE',
    employeeId: '',
    departmentId: '',
    branchId: '',
    teamId: '',
    rotationPatternId: '',
    rotationOffsetDays: 0,
    effectiveFrom: new Date().toISOString().slice(0, 10),
  });

  const syncCycleDays = (count: number) => {
    const safe = Math.max(1, Math.min(31, count));
    setPatternForm((prev) => {
      const next = Array.from({ length: safe }, (_, i) =>
        prev.sequence[i] || { dayOffset: i, shiftId: shifts[0]?.id || '', isOff: false, workMode: 'ON_SITE' },
      );
      return { ...prev, cycleDays: safe, sequence: next };
    });
  };

  const openEditPattern = (p: any) => {
    const seq = Array.isArray(p.sequence) ? p.sequence : [];
    setPatternForm({
      id: p.id,
      name: p.name,
      code: p.code,
      description: p.description || '',
      patternType: p.patternType || 'CUSTOM',
      cycleDays: p.cycleDays || seq.length || 7,
      scopeType: p.scopeType || 'WORKSPACE',
      scopeTargetId: p.scopeTargetId || '',
      effectiveFrom: p.effectiveFrom ? String(p.effectiveFrom).slice(0, 10) : new Date().toISOString().slice(0, 10),
      effectiveTo: p.effectiveTo ? String(p.effectiveTo).slice(0, 10) : '',
      defaultOffsetDays: p.defaultOffsetDays ?? 0,
      sequence: seq.map((slot: any, i: number) => ({
        dayOffset: slot.dayOffset ?? i,
        shiftId: slot.shiftId || '',
        isOff: Boolean(slot.isOff),
        workMode: slot.workMode || 'ON_SITE',
      })),
    });
    setPatternModalOpen(true);
  };

  const savePattern = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await hrmsApi.saveRotationPattern(
        workspaceId,
        {
          name: patternForm.name,
          code: patternForm.code,
          description: patternForm.description || undefined,
          patternType: patternForm.patternType,
          cycleDays: patternForm.cycleDays,
          scopeType: patternForm.scopeType,
          scopeTargetId: patternForm.scopeTargetId || null,
          effectiveFrom: patternForm.effectiveFrom,
          effectiveTo: patternForm.effectiveTo || null,
          defaultOffsetDays: Number(patternForm.defaultOffsetDays || 0),
          sequence: patternForm.sequence.map((s, idx) => ({
            dayOffset: idx,
            shiftId: s.isOff ? null : s.shiftId || shifts[0]?.id || null,
            isOff: Boolean(s.isOff),
            workMode: s.workMode || 'ON_SITE',
          })),
        },
        patternForm.id || undefined,
      );
      setPatternModalOpen(false);
      onNotify('success', 'Rotation pattern saved.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to save rotation pattern');
    } finally {
      setSaving(false);
    }
  };

  const runPreview = async () => {
    setSaving(true);
    try {
      const res = await hrmsApi.previewRotationSchedule(workspaceId, {
        ...genForm,
        departmentId: genForm.departmentId || undefined,
        branchId: genForm.branchId || undefined,
      });
      setPreviewData(res);
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to preview rotation');
    } finally {
      setSaving(false);
    }
  };

  const runApply = async () => {
    setSaving(true);
    try {
      const res = await hrmsApi.applyRotationSchedule(workspaceId, {
        ...genForm,
        departmentId: genForm.departmentId || undefined,
        branchId: genForm.branchId || undefined,
        overrideConflictReason: genForm.overrideConflictReason || undefined,
      });
      setGenModalOpen(false);
      setPreviewData(null);
      onNotify(
        'success',
        `Generated ${res.generatedCount} slot(s) (${res.publishState}). Preserved ${res.skippedLockedOverrideCount} manual override(s).`,
      );
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not apply rotation schedule');
    } finally {
      setSaving(false);
    }
  };

  const saveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await hrmsApi.assignShift(workspaceId, {
        shiftId: assignForm.shiftId,
        scopeType: assignForm.scopeType,
        employeeId: assignForm.scopeType === 'EMPLOYEE' ? assignForm.employeeId || null : null,
        departmentId: assignForm.scopeType === 'DEPARTMENT' ? assignForm.departmentId || null : null,
        branchId: assignForm.scopeType === 'BRANCH' ? assignForm.branchId || null : null,
        teamId: assignForm.scopeType === 'TEAM' ? assignForm.teamId || null : null,
        rotationPatternId: assignForm.rotationPatternId || null,
        rotationOffsetDays: Number(assignForm.rotationOffsetDays || 0),
        effectiveFrom: assignForm.effectiveFrom,
      });
      setAssignModalOpen(false);
      onNotify('success', 'Shift assignment rule saved.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to save shift assignment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Patterns Section */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Shift Rotation Patterns</h2>
            <p className="text-xs text-muted-foreground">
              Deterministic multi-day cycles (4-on/2-off, alternating weeks, monthly rotations) that respect manual locked overrides.
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => setAssignModalOpen(true)}>
                <CalendarRange className="h-3.5 w-3.5" /> Standing Assignment
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setPatternForm({ ...patternForm, id: '', name: '', code: '' });
                  setPatternModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> New Rotation Pattern
              </Button>
            </div>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {patterns.map((p) => (
            <div key={p.id} className="rounded-xl border border-border bg-surface p-4 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-foreground">{p.name}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {p.code} · {p.cycleDays}d cycle · {p.patternType.replace(/_/g, ' ')}
                  </p>
                </div>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                  {p.scopeType}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap gap-1">
                {(Array.isArray(p.sequence) ? p.sequence : []).slice(0, 14).map((slot: any, idx: number) => {
                  const sh = shifts.find((s) => s.id === slot.shiftId);
                  return (
                    <span
                      key={idx}
                      className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px]"
                    >
                      D{idx + 1}: {slot.isOff ? 'OFF' : sh?.code || 'Shift'}
                    </span>
                  );
                })}
              </div>

              {canManage && (
                <div className="mt-4 flex items-center justify-end gap-2 border-t border-border pt-3">
                  <Button size="sm" variant="outline" onClick={() => openEditPattern(p)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setGenForm((prev) => ({ ...prev, patternId: p.id }));
                      setPreviewData(null);
                      setGenModalOpen(true);
                    }}
                  >
                    <Play className="h-3 w-3" /> Generate Roster
                  </Button>
                </div>
              )}
            </div>
          ))}
          {patterns.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              No rotation patterns created yet. Create a rotation pattern to automate recurring shift cycles.
            </div>
          )}
        </div>
      </div>

      {/* Standing Assignments */}
      <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">Standing Shift Assignments</h3>
          <span className="text-xs text-muted-foreground">{assignments.length} active rule(s)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Scope</th>
                <th className="py-2 pr-3 font-medium">Target</th>
                <th className="py-2 pr-3 font-medium">Shift / Rotation</th>
                <th className="py-2 pr-3 font-medium">Effective From</th>
              </tr>
            </thead>
            <tbody>
              {assignments.map((a) => (
                <tr key={a.id} className="border-b border-border/50 last:border-none">
                  <td className="py-2 pr-3 font-medium text-foreground">{a.scopeType}</td>
                  <td className="py-2 pr-3 text-muted-foreground">
                    {a.employee?.fullName || a.team?.name || a.department?.name || a.branch?.name || a.workLocation || 'Workspace'}
                  </td>
                  <td className="py-2 pr-3">
                    <span className="font-medium text-foreground">{a.shift?.name || 'Shift'}</span>
                    {a.rotationPattern && (
                      <span className="ml-1.5 inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                        <Repeat className="h-2.5 w-2.5" /> {a.rotationPattern.code} (+{a.rotationOffsetDays || 0}d)
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-3 font-mono text-muted-foreground">
                    {String(a.effectiveFrom).slice(0, 10)}
                  </td>
                </tr>
              ))}
              {assignments.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-muted-foreground">
                    No standing shift assignment rules configured.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit Rotation Pattern Modal */}
      <Dialog
        open={patternModalOpen}
        onOpenChange={setPatternModalOpen}
        title={patternForm.id ? 'Edit Rotation Pattern' : 'Create Rotation Pattern'}
        className="max-w-2xl"
      >
        <form onSubmit={savePattern} className="max-h-[75vh] space-y-4 overflow-y-auto pr-1 text-xs">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="font-medium">Name *</span>
              <input
                required
                value={patternForm.name}
                onChange={(e) => setPatternForm((p) => ({ ...p, name: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Code *</span>
              <input
                required
                value={patternForm.code}
                onChange={(e) => setPatternForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                className="h-8 w-full rounded border border-border bg-background px-2 font-mono text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Pattern type</span>
              <select
                value={patternForm.patternType}
                onChange={(e) => setPatternForm((p) => ({ ...p, patternType: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                {PATTERN_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium">Cycle length (days)</span>
              <input
                type="number"
                min={1}
                max={31}
                value={patternForm.cycleDays}
                onChange={(e) => syncCycleDays(Number(e.target.value))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Anchor effective date</span>
              <input
                type="date"
                value={patternForm.effectiveFrom}
                onChange={(e) => setPatternForm((p) => ({ ...p, effectiveFrom: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Scope</span>
              <select
                value={patternForm.scopeType}
                onChange={(e) => setPatternForm((p) => ({ ...p, scopeType: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="WORKSPACE">Workspace</option>
                <option value="BRANCH">Branch</option>
                <option value="DEPARTMENT">Department</option>
                <option value="TEAM">Team</option>
                <option value="EMPLOYEE">Employee</option>
              </select>
            </label>
          </div>

          <div className="space-y-2 rounded-lg border border-border p-3">
            <span className="font-medium text-foreground">Cycle Day Sequence</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {patternForm.sequence.map((slot, idx) => (
                <div key={idx} className="flex items-center gap-2 rounded border border-border bg-background p-2">
                  <span className="w-8 font-mono font-semibold text-muted-foreground">D{idx + 1}</span>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={slot.isOff}
                      onChange={(e) =>
                        setPatternForm((p) => ({
                          ...p,
                          sequence: p.sequence.map((x, i) => (i === idx ? { ...x, isOff: e.target.checked } : x)),
                        }))
                      }
                    />
                    OFF
                  </label>
                  {!slot.isOff && (
                    <select
                      value={slot.shiftId}
                      onChange={(e) =>
                        setPatternForm((p) => ({
                          ...p,
                          sequence: p.sequence.map((x, i) => (i === idx ? { ...x, shiftId: e.target.value } : x)),
                        }))
                      }
                      className="h-7 flex-1 rounded border border-border bg-surface px-1.5 text-foreground"
                    >
                      {shifts.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPatternModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Pattern
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Generate Rotation Preview & Apply */}
      <Dialog
        open={genModalOpen}
        onOpenChange={setGenModalOpen}
        title="Generate & Preview Rotation Schedule"
        description="Idempotently generates slots while skipping manually locked roster overrides unless overwrite is enabled."
        className="max-w-xl"
      >
        <div className="space-y-4 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium">From date</span>
              <input
                type="date"
                value={genForm.from}
                onChange={(e) => setGenForm((p) => ({ ...p, from: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">To date</span>
              <input
                type="date"
                value={genForm.to}
                onChange={(e) => setGenForm((p) => ({ ...p, to: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Department filter</span>
              <select
                value={genForm.departmentId}
                onChange={(e) => setGenForm((p) => ({ ...p, departmentId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="">All eligible departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium">Publish target</span>
              <select
                value={genForm.publishState}
                onChange={(e) => setGenForm((p) => ({ ...p, publishState: e.target.value as any }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="DRAFT">Save into Drafts (for review)</option>
                <option value="PUBLISHED">Publish immediately</option>
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={genForm.overwriteManual}
              onChange={(e) => setGenForm((p) => ({ ...p, overwriteManual: e.target.checked }))}
            />
            Overwrite manually locked roster overrides
          </label>

          {previewData && (
            <div className="space-y-2 rounded-lg border border-border bg-background p-3">
              <p className="font-semibold text-foreground">
                Preview: {previewData.totalEmployees} employee(s), {previewData.totalSlots} slots ({previewData.skippedLockedCount} locked override(s) preserved)
              </p>
              {previewData.conflicts?.length > 0 && (
                <p className="text-amber-600 dark:text-amber-400">
                  {previewData.conflicts.length} conflict warning/block(s) detected: {previewData.conflicts[0]?.message}
                </p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" loading={saving} onClick={runPreview}>
              <Eye className="h-3.5 w-3.5" /> Preview Slots
            </Button>
            <Button type="button" loading={saving} onClick={runApply}>
              <Play className="h-3.5 w-3.5" /> Apply Schedule
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Standing Shift Assignment Dialog */}
      <Dialog
        open={assignModalOpen}
        onOpenChange={setAssignModalOpen}
        title="Assign Standing Shift / Rotation Rule"
      >
        <form onSubmit={saveAssignment} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium">Scope Type</span>
            <select
              value={assignForm.scopeType}
              onChange={(e) => setAssignForm((p) => ({ ...p, scopeType: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            >
              <option value="EMPLOYEE">Employee</option>
              <option value="TEAM">Team</option>
              <option value="DEPARTMENT">Department</option>
              <option value="BRANCH">Branch</option>
            </select>
          </label>
          {assignForm.scopeType === 'EMPLOYEE' && (
            <label className="block space-y-1">
              <span className="font-medium">Employee</span>
              <select
                required
                value={assignForm.employeeId}
                onChange={(e) => setAssignForm((p) => ({ ...p, employeeId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="">Select employee...</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({emp.employeeCode})
                  </option>
                ))}
              </select>
            </label>
          )}
          {assignForm.scopeType === 'DEPARTMENT' && (
            <label className="block space-y-1">
              <span className="font-medium">Department</span>
              <select
                required
                value={assignForm.departmentId}
                onChange={(e) => setAssignForm((p) => ({ ...p, departmentId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="">Select department...</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {assignForm.scopeType === 'BRANCH' && (
            <label className="block space-y-1">
              <span className="font-medium">Branch</span>
              <select
                required
                value={assignForm.branchId}
                onChange={(e) => setAssignForm((p) => ({ ...p, branchId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="">Select branch...</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {assignForm.scopeType === 'TEAM' && (
            <label className="block space-y-1">
              <span className="font-medium">Team</span>
              <select
                required
                value={assignForm.teamId}
                onChange={(e) => setAssignForm((p) => ({ ...p, teamId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="">Select team...</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block space-y-1">
            <span className="font-medium">Shift</span>
            <select
              required
              value={assignForm.shiftId}
              onChange={(e) => setAssignForm((p) => ({ ...p, shiftId: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            >
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-medium">Link Rotation Pattern (optional)</span>
            <select
              value={assignForm.rotationPatternId}
              onChange={(e) => setAssignForm((p) => ({ ...p, rotationPatternId: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            >
              <option value="">None (static shift)</option>
              {patterns.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-medium">Effective From</span>
            <input
              type="date"
              required
              value={assignForm.effectiveFrom}
              onChange={(e) => setAssignForm((p) => ({ ...p, effectiveFrom: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setAssignModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Assignment
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
