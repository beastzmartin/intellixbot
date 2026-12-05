'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { SlidersHorizontal, ArrowLeft, Check, AlertCircle } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrApi, AttendanceSettingsData } from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

const WEEKDAYS = [
  { num: 1, label: 'Mon' },
  { num: 2, label: 'Tue' },
  { num: 3, label: 'Wed' },
  { num: 4, label: 'Thu' },
  { num: 5, label: 'Fri' },
  { num: 6, label: 'Sat' },
  { num: 7, label: 'Sun' },
];

export default function AttendanceSettingsPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canManage = hasPermission('attendance.manage');
  const hasHrms = Boolean(activeWorkspace?.enabledModules?.includes('hrms'));

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [form, setForm] = useState<AttendanceSettingsData>({
    workspaceId: '',
    timezone: 'UTC',
    workStartTime: '09:00',
    workEndTime: '18:00',
    workingDays: [1, 2, 3, 4, 5],
    weeklyHolidays: [6, 7],
    graceMinutes: 15,
    halfDayThresholdRatio: 0.55,
    overtimeEnabled: true,
    overtimeRequiresApproval: true,
    overtimeThresholdMinutes: null,
    requireCheckoutAfterHours: 14,
    geofenceEnforcement: 'FLAG_DISCREPANCY',
    allowRemoteCheckIn: true,
    allowWfh: true,
    lateDeduction: {
      enabled: false,
      thresholdMinutes: 15,
      latesPerHalfDay: 3,
      latesPerFullDay: 6,
    },
    activePolicyVersion: null,
  });

  useEffect(() => {
    if (!activeWorkspaceId) return;
    let cancelled = false;
    setLoading(true);
    hrApi
      .getAttendanceSettings(activeWorkspaceId)
      .then((data) => {
        if (!cancelled && data) setForm(data);
      })
      .catch((err: any) => {
        if (!cancelled) setNotice({ type: 'error', text: err?.message || 'Unable to load attendance settings.' });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId]);

  const toggleWorkday = (dayNum: number) => {
    setForm((prev) => {
      const nextWorking = prev.workingDays.includes(dayNum)
        ? prev.workingDays.filter((d) => d !== dayNum)
        : [...prev.workingDays, dayNum].sort((a, b) => a - b);
      const nextOff = WEEKDAYS.map((w) => w.num).filter((n) => !nextWorking.includes(n));
      return { ...prev, workingDays: nextWorking, weeklyHolidays: nextOff };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !canManage) return;
    try {
      setSaving(true);
      const saved = await hrApi.updateAttendanceSettings(activeWorkspaceId, form);
      setForm(saved);
      setNotice({ type: 'success', text: 'Attendance rules saved to workspace configuration.' });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save attendance settings.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link href="/attendance" className="hover:text-foreground inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Attendance Dashboard</span>
            </Link>
            <span>/</span>
            <span className="text-foreground">Settings</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2.5">
            <SlidersHorizontal className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <span>Attendance & Shift Policy Settings</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Configure working hours, grace periods, geofence rules, and payroll late deduction policies for{' '}
            {activeWorkspace?.name || 'your workspace'} ({form.timezone}).
          </p>
        </div>

        {hasHrms && (
          <Link
            href="/hrms/policies"
            className="text-xs font-medium px-3 py-1.5 rounded-lg border border-border bg-surface text-foreground hover:bg-surface-hover self-start"
          >
            Open Scoped HRMS Policies
          </Link>
        )}
      </div>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
              : 'bg-destructive/10 border-destructive/20 text-destructive'
          }`}
        >
          {notice.type === 'success' ? (
            <Check className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {loading ? (
        <Card className="p-8 text-center text-xs text-muted-foreground">Loading attendance rules...</Card>
      ) : (
        <form onSubmit={handleSave} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Standard Shift & Working Days</CardTitle>
                <CardDescription className="text-xs">
                  Fallback workspace schedule used whenever an employee has no explicit HRMS shift assignment.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="work-start-time" className="block font-medium text-foreground mb-1">
                      Work Start Time
                    </label>
                    <Input
                      id="work-start-time"
                      type="time"
                      value={form.workStartTime}
                      disabled={!canManage}
                      onChange={(e) => setForm({ ...form, workStartTime: e.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor="work-end-time" className="block font-medium text-foreground mb-1">
                      Work End Time
                    </label>
                    <Input
                      id="work-end-time"
                      type="time"
                      value={form.workEndTime}
                      disabled={!canManage}
                      onChange={(e) => setForm({ ...form, workEndTime: e.target.value })}
                    />
                  </div>
                </div>

                <div>
                  <span className="block font-medium text-foreground mb-2">Working Days</span>
                  <div className="flex flex-wrap gap-2">
                    {WEEKDAYS.map((day) => {
                      const active = form.workingDays.includes(day.num);
                      return (
                        <button
                          key={day.num}
                          type="button"
                          disabled={!canManage}
                          onClick={() => toggleWorkday(day.num)}
                          aria-pressed={active}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                            active
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {day.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="grace-minutes" className="block font-medium text-foreground mb-1">
                      Grace Period (mins)
                    </label>
                    <Input
                      id="grace-minutes"
                      type="number"
                      min={0}
                      max={180}
                      disabled={!canManage}
                      value={form.graceMinutes}
                      onChange={(e) => setForm({ ...form, graceMinutes: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label htmlFor="missing-punch-hrs" className="block font-medium text-foreground mb-1">
                      Missing Check-Out Flag (hrs)
                    </label>
                    <Input
                      id="missing-punch-hrs"
                      type="number"
                      min={4}
                      max={24}
                      disabled={!canManage}
                      value={form.requireCheckoutAfterHours}
                      onChange={(e) => setForm({ ...form, requireCheckoutAfterHours: Number(e.target.value) })}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Geofencing, Overtime & Late Deductions</CardTitle>
                <CardDescription className="text-xs">
                  Controls Location Intelligence enforcement, remote check-ins, and payroll late LOP triggers.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <div>
                  <label htmlFor="geofence-mode" className="block font-medium text-foreground mb-1">
                    Geofence Enforcement Mode
                  </label>
                  <select
                    id="geofence-mode"
                    disabled={!canManage}
                    value={form.geofenceEnforcement}
                    onChange={(e) =>
                      setForm({ ...form, geofenceEnforcement: e.target.value as 'WARN' | 'BLOCK' | 'FLAG_DISCREPANCY' })
                    }
                    className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
                  >
                    <option value="FLAG_DISCREPANCY">Allow Punch & Flag Discrepancy for Payroll Cut-off</option>
                    <option value="BLOCK">Block Check-In Outside Approved Geofence</option>
                    <option value="WARN">Warn Only (Audit Stamp)</option>
                  </select>
                </div>

                <div className="space-y-2.5 pt-1">
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <span className="font-medium text-foreground">Allow Remote / Field Check-In</span>
                    <input
                      type="checkbox"
                      disabled={!canManage}
                      checked={form.allowRemoteCheckIn}
                      onChange={(e) => setForm({ ...form, allowRemoteCheckIn: e.target.checked })}
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <span className="font-medium text-foreground">Calculate Overtime Above Shift Threshold</span>
                    <input
                      type="checkbox"
                      disabled={!canManage}
                      checked={form.overtimeEnabled}
                      onChange={(e) => setForm({ ...form, overtimeEnabled: e.target.checked })}
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <span className="font-medium text-foreground">Apply Policy Late Arrival LOP Deduction</span>
                    <input
                      type="checkbox"
                      disabled={!canManage}
                      checked={form.lateDeduction.enabled}
                      onChange={(e) =>
                        setForm({ ...form, lateDeduction: { ...form.lateDeduction, enabled: e.target.checked } })
                      }
                    />
                  </label>
                </div>

                {form.lateDeduction.enabled && (
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border">
                    <div>
                      <label htmlFor="late-thresh" className="block text-[11px] text-muted-foreground mb-1">
                        Min Late (mins)
                      </label>
                      <Input
                        id="late-thresh"
                        type="number"
                        min={1}
                        disabled={!canManage}
                        value={form.lateDeduction.thresholdMinutes}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            lateDeduction: { ...form.lateDeduction, thresholdMinutes: Number(e.target.value) },
                          })
                        }
                      />
                    </div>
                    <div>
                      <label htmlFor="lates-half" className="block text-[11px] text-muted-foreground mb-1">
                        Lates / Half-Day
                      </label>
                      <Input
                        id="lates-half"
                        type="number"
                        min={1}
                        disabled={!canManage}
                        value={form.lateDeduction.latesPerHalfDay}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            lateDeduction: { ...form.lateDeduction, latesPerHalfDay: Number(e.target.value) },
                          })
                        }
                      />
                    </div>
                    <div>
                      <label htmlFor="lates-full" className="block text-[11px] text-muted-foreground mb-1">
                        Lates / Full-Day
                      </label>
                      <Input
                        id="lates-full"
                        type="number"
                        min={1}
                        disabled={!canManage}
                        value={form.lateDeduction.latesPerFullDay}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            lateDeduction: { ...form.lateDeduction, latesPerFullDay: Number(e.target.value) },
                          })
                        }
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {canManage && (
            <div className="flex justify-end">
              <Button type="submit" size="sm" loading={saving}>
                Save Attendance Policy Settings
              </Button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
