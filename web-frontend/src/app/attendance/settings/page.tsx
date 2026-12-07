'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { SlidersHorizontal, ArrowLeft, Check, AlertCircle } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrApi, AttendancePrivacyOverview, AttendanceSettingsData } from '@/lib/api/hr.api';
import { AttendancePoliciesHub } from '@/components/attendance/policies/AttendancePoliciesHub';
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
  const [privacy, setPrivacy] = useState<AttendancePrivacyOverview | null>(null);
  const [busyPrivacy, setBusyPrivacy] = useState(false);
  const [busySweep, setBusySweep] = useState(false);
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
    paidBreakMinutes: 0,
    selfieVerificationMode: 'OFF',
    qrVerificationMode: 'OFF',
    gpsMode: 'OPTIONAL',
    allowedWorkModes: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'],
    allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'],
    allowOfflineCheckIn: true,
    offlineMaxAgeHours: 72,
    lateDeduction: {
      enabled: false,
      thresholdMinutes: 15,
      latesPerHalfDay: 3,
      latesPerFullDay: 6,
    },
    approvalChainConfig: {
      regularizationAutoCreateFlow: true,
      overtimeAutoApproveBelowMinutes: null,
      closingRequiresApproval: true,
    },
    locationPolicy: {
      consentRequired: true,
      captureMode: 'PUNCH_ONLY',
      storeRawCoordinates: true,
      retentionDays: 30,
      coordinateViewerRoles: ['OWNER', 'ADMIN', 'HR_ADMIN'],
    },
    activePolicyVersion: null,
  });

  useEffect(() => {
    if (!activeWorkspaceId) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      hrApi.getAttendanceSettings(activeWorkspaceId),
      hrApi.getPrivacyOverview(activeWorkspaceId).catch(() => null),
    ])
      .then(([data, priv]) => {
        if (!cancelled && data) setForm(data);
        if (!cancelled && priv) setPrivacy(priv);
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

  const toggleAllowedMethod = (method: string) => {
    setForm((prev) => {
      const cur = prev.allowedMethods || ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'];
      const next = cur.includes(method) ? cur.filter((x) => x !== method) : [...cur, method];
      return { ...prev, allowedMethods: next };
    });
  };

  const toggleViewerRole = (role: string) => {
    setForm((prev) => {
      const lp = prev.locationPolicy || { consentRequired: true, captureMode: 'PUNCH_ONLY' as const, storeRawCoordinates: true, retentionDays: 30, coordinateViewerRoles: ['OWNER', 'ADMIN', 'HR_ADMIN'] };
      const nextRoles = lp.coordinateViewerRoles.includes(role)
        ? lp.coordinateViewerRoles.filter((r) => r !== role)
        : [...lp.coordinateViewerRoles, role];
      return { ...prev, locationPolicy: { ...lp, coordinateViewerRoles: nextRoles } };
    });
  };

  const handleToggleMyConsent = async (granted: boolean) => {
    if (!activeWorkspaceId) return;
    setBusyPrivacy(true);
    try {
      await hrApi.updateLocationConsent(activeWorkspaceId, granted);
      const priv = await hrApi.getPrivacyOverview(activeWorkspaceId);
      setPrivacy(priv);
      setNotice({ type: 'success', text: granted ? 'Location collection consent granted.' : 'Location collection consent withdrawn.' });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to update consent.' });
    } finally {
      setBusyPrivacy(false);
    }
  };

  const handlePurgeLocations = async () => {
    if (!activeWorkspaceId || !canManage) return;
    setBusyPrivacy(true);
    try {
      const res = await hrApi.purgeExpiredLocations(activeWorkspaceId);
      const priv = await hrApi.getPrivacyOverview(activeWorkspaceId);
      setPrivacy(priv);
      setNotice({
        type: 'success',
        text: `Purged expired coordinates (${res.punchEventsPurged} punch events, ${res.stampsPurged} stamps older than ${res.retentionDays} days).`,
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to purge expired coordinates.' });
    } finally {
      setBusyPrivacy(false);
    }
  };

  const handleRunSweep = async () => {
    if (!activeWorkspaceId || !canManage) return;
    setBusySweep(true);
    try {
      const res = await hrApi.runAutomationSweep(activeWorkspaceId);
      setNotice({
        type: 'success',
        text: `Automation sweep completed: ${res.shiftRemindersEmitted} shift reminder(s), ${res.flaggedMissingPunches} missing-punch flag(s), ${res.repeatedExceptionsEmitted} repeated-exception alert(s).`,
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to run attendance automation sweep.' });
    } finally {
      setBusySweep(false);
    }
  };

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

      {activeWorkspaceId ? (
        <AttendancePoliciesHub
          workspaceId={activeWorkspaceId}
          canManage={canManage}
          fallbackTabContent={
            loading ? (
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

                <div className="grid grid-cols-3 gap-3">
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
                    <label htmlFor="paid-break-mins" className="block font-medium text-foreground mb-1">
                      Paid Break Allowance (mins)
                    </label>
                    <Input
                      id="paid-break-mins"
                      type="number"
                      min={0}
                      max={240}
                      disabled={!canManage}
                      value={form.paidBreakMinutes ?? 0}
                      onChange={(e) => setForm({ ...form, paidBreakMinutes: Number(e.target.value) })}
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

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Attendance Methods, Verification & Offline Sync</CardTitle>
              <CardDescription className="text-xs">
                Control allowed work modes, office QR code verification, selfie proof, GPS requirements, and mobile offline queues.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div>
                <span className="block font-medium text-foreground mb-2">Allowed Work Modes</span>
                <div className="flex flex-wrap gap-2">
                  {['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'].map((wm) => {
                    const currentModes = form.allowedWorkModes || ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'];
                    const active = currentModes.includes(wm);
                    return (
                      <button
                        key={wm}
                        type="button"
                        disabled={!canManage}
                        aria-pressed={active}
                        onClick={() => {
                          const next = active
                            ? currentModes.filter((x) => x !== wm)
                            : [...currentModes, wm];
                          setForm({ ...form, allowedWorkModes: next.length ? next : ['ON_SITE'] });
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                          active
                            ? 'border-foreground bg-foreground text-background'
                            : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {wm.replace('_', ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="qr-mode" className="block font-medium text-foreground mb-1">
                    Office QR Check-In
                  </label>
                  <select
                    id="qr-mode"
                    disabled={!canManage}
                    value={form.qrVerificationMode || 'OFF'}
                    onChange={(e) => setForm({ ...form, qrVerificationMode: e.target.value as any })}
                    className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
                  >
                    <option value="OFF">Disabled</option>
                    <option value="OPTIONAL">Optional</option>
                    <option value="REQUIRED_ON_SITE">Required for On-Site</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="selfie-mode" className="block font-medium text-foreground mb-1">
                    Camera Selfie Proof
                  </label>
                  <select
                    id="selfie-mode"
                    disabled={!canManage}
                    value={form.selfieVerificationMode || 'OFF'}
                    onChange={(e) => setForm({ ...form, selfieVerificationMode: e.target.value as any })}
                    className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
                  >
                    <option value="OFF">Disabled</option>
                    <option value="OPTIONAL">Optional</option>
                    <option value="REQUIRED_ON_SITE">Required for On-Site</option>
                    <option value="REQUIRED_ALL">Required for All Punches</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="gps-mode" className="block font-medium text-foreground mb-1">
                    GPS Coordinate Mode
                  </label>
                  <select
                    id="gps-mode"
                    disabled={!canManage}
                    value={form.gpsMode || 'OPTIONAL'}
                    onChange={(e) => setForm({ ...form, gpsMode: e.target.value as any })}
                    className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
                  >
                    <option value="OFF">Disabled</option>
                    <option value="OPTIONAL">Optional</option>
                    <option value="REQUIRED_ON_SITE">Required for On-Site</option>
                    <option value="REQUIRED_ALL">Required for All Punches</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="font-medium text-foreground">Allow Offline Mobile Check-In/Out Queue</span>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={form.allowOfflineCheckIn !== false}
                    onChange={(e) => setForm({ ...form, allowOfflineCheckIn: e.target.checked })}
                  />
                </label>
                <div>
                  <label htmlFor="offline-age-hrs" className="block font-medium text-foreground mb-1">
                    Max Offline Sync Window (hours, cap {form.platformPolicy?.defaultOfflineMaxHours ?? 72}h)
                  </label>
                  <Input
                    id="offline-age-hrs"
                    type="number"
                    min={1}
                    max={form.platformPolicy?.defaultOfflineMaxHours ?? 336}
                    disabled={!canManage || form.allowOfflineCheckIn === false}
                    value={form.offlineMaxAgeHours ?? 72}
                    onChange={(e) => setForm({ ...form, offlineMaxAgeHours: Number(e.target.value) })}
                  />
                </div>
              </div>

              <fieldset className="rounded-lg border border-border p-3 space-y-2">
                <legend className="px-1 text-xs font-medium text-foreground">Workspace Allowed Punch Methods</legend>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'] as const).map((m) => {
                    const platformAllowed = !form.platformPolicy?.allowedMethods?.length || form.platformPolicy.allowedMethods.includes(m);
                    const checked = (form.allowedMethods || []).includes(m) && platformAllowed;
                    return (
                      <label key={m} htmlFor={`ws-method-${m}`} className={`flex items-center gap-2 text-xs ${platformAllowed ? 'cursor-pointer text-foreground' : 'opacity-50 cursor-not-allowed text-muted-foreground'}`}>
                        <input
                          id={`ws-method-${m}`}
                          type="checkbox"
                          disabled={!canManage || !platformAllowed}
                          checked={checked}
                          onChange={() => toggleAllowedMethod(m)}
                        />
                        <span>{m.replace('_', ' ')}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Location Privacy, Consent & Retention</CardTitle>
              <CardDescription className="text-xs">
                Control employee location consent requirements, raw coordinate storage, viewer access, and automated coordinate purging.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 cursor-pointer">
                  <span>
                    <span className="block font-medium text-foreground">Require Explicit Location Consent</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {form.locationPolicy?.platformConsentEnforced
                        ? 'Locked ON by Super Admin platform privacy policy.'
                        : 'Strip raw coordinates unless the employee consented.'}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    disabled={!canManage || Boolean(form.locationPolicy?.platformConsentEnforced)}
                    checked={Boolean(form.locationPolicy?.consentRequired)}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        locationPolicy: { ...(prev.locationPolicy || { captureMode: 'PUNCH_ONLY', storeRawCoordinates: true, retentionDays: 30, coordinateViewerRoles: ['OWNER', 'ADMIN', 'HR_ADMIN'] }), consentRequired: e.target.checked },
                      }))
                    }
                  />
                </label>

                <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 cursor-pointer">
                  <span>
                    <span className="block font-medium text-foreground">Store Raw Coordinates</span>
                    <span className="block text-[11px] text-muted-foreground">
                      When off, geofence verification still runs in memory while latitude/longitude are redacted at rest.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={form.locationPolicy?.storeRawCoordinates !== false}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        locationPolicy: { ...(prev.locationPolicy || { consentRequired: true, captureMode: 'PUNCH_ONLY', retentionDays: 30, coordinateViewerRoles: ['OWNER', 'ADMIN', 'HR_ADMIN'] }), storeRawCoordinates: e.target.checked },
                      }))
                    }
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="capture-mode" className="block font-medium text-foreground mb-1">
                    Location Capture Mode
                  </label>
                  <select
                    id="capture-mode"
                    disabled={!canManage}
                    value={form.locationPolicy?.captureMode || 'PUNCH_ONLY'}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        locationPolicy: { ...(prev.locationPolicy || { consentRequired: true, storeRawCoordinates: true, retentionDays: 30, coordinateViewerRoles: ['OWNER', 'ADMIN', 'HR_ADMIN'] }), captureMode: e.target.value as any },
                      }))
                    }
                    className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
                  >
                    <option value="PUNCH_ONLY">Punch-Only (Check-In / Check-Out only)</option>
                    <option value="CONTINUOUS_POLICY_ONLY">Continuous Tracking Policy Only (with Location Intel)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="loc-retention-days" className="block font-medium text-foreground mb-1">
                    Coordinate Retention Days (max {form.locationPolicy?.maxPlatformRetentionDays ?? 90})
                  </label>
                  <Input
                    id="loc-retention-days"
                    type="number"
                    min={1}
                    max={form.locationPolicy?.maxPlatformRetentionDays ?? 90}
                    disabled={!canManage}
                    value={form.locationPolicy?.retentionDays ?? 30}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        locationPolicy: { ...(prev.locationPolicy || { consentRequired: true, captureMode: 'PUNCH_ONLY', storeRawCoordinates: true, coordinateViewerRoles: ['OWNER', 'ADMIN', 'HR_ADMIN'] }), retentionDays: Number(e.target.value) },
                      }))
                    }
                  />
                </div>
              </div>

              <fieldset className="rounded-lg border border-border p-3 space-y-2">
                <legend className="px-1 text-xs font-medium text-foreground">Authorized Raw Coordinate Viewer Roles</legend>
                <div className="flex flex-wrap gap-3">
                  {(['OWNER', 'ADMIN', 'HR_ADMIN', 'LOCATION_VIEWER'] as const).map((role) => (
                    <label key={role} htmlFor={`coord-role-${role}`} className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                      <input
                        id={`coord-role-${role}`}
                        type="checkbox"
                        disabled={!canManage}
                        checked={(form.locationPolicy?.coordinateViewerRoles || []).includes(role)}
                        onChange={() => toggleViewerRole(role)}
                      />
                      <span>{role.replace('_', ' ')}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {privacy && (
                <div className="rounded-lg border border-border bg-muted/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-foreground">
                      Your Location Consent: <span className="tabular-nums">{privacy.myConsent.status}</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {privacy.disclosure.text} ({privacy.unpurgedCoordinatesCount} unpurged punch coordinate record(s))
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    {privacy.myConsent.status === 'GRANTED' ? (
                      <Button type="button" size="sm" variant="secondary" disabled={busyPrivacy} onClick={() => void handleToggleMyConsent(false)}>
                        Withdraw My Consent
                      </Button>
                    ) : (
                      <Button type="button" size="sm" variant="secondary" disabled={busyPrivacy} onClick={() => void handleToggleMyConsent(true)}>
                        Grant My Consent
                      </Button>
                    )}
                    {canManage && (
                      <Button type="button" size="sm" variant="ghost" disabled={busyPrivacy} onClick={() => void handlePurgeLocations()}>
                        Purge Expired Coordinates
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Approval Chains, Closing & Automation Studio</CardTitle>
              <CardDescription className="text-xs">
                Connect attendance regularizations, overtime approvals, monthly closing, and Automation Studio triggers.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 cursor-pointer">
                  <span className="font-medium text-foreground">Auto-route Regularizations via Approval Chains</span>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={form.approvalChainConfig?.regularizationAutoCreateFlow !== false}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        approvalChainConfig: { ...(prev.approvalChainConfig || {}), regularizationAutoCreateFlow: e.target.checked },
                      }))
                    }
                  />
                </label>
                <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 cursor-pointer">
                  <span className="font-medium text-foreground">Require Approval Lock for Monthly Attendance Closing</span>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={form.approvalChainConfig?.closingRequiresApproval !== false}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        approvalChainConfig: { ...(prev.approvalChainConfig || {}), closingRequiresApproval: e.target.checked },
                      }))
                    }
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href="/automations">
                  <Button type="button" size="sm" variant="secondary">Open Automation Studio</Button>
                </Link>
                <Link href="/billing?tab=wallet">
                  <Button type="button" size="sm" variant="secondary">Spend & Channel Wallet Caps</Button>
                </Link>
                {canManage && (
                  <Button type="button" size="sm" variant="ghost" loading={busySweep} onClick={() => void handleRunSweep()}>
                    Run Attendance Automation Sweep
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {canManage && (
            <div className="flex justify-end">
              <Button type="submit" size="sm" loading={saving}>
                Save Attendance Policy Settings
              </Button>
            </div>
          )}
        </form>
            )
          }
        />
      ) : null}
    </div>
  );
}
