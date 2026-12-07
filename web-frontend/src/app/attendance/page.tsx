'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  Clock,
  LogIn,
  LogOut,
  Coffee,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Users,
  CalendarOff,
  FileEdit,
  BarChart3,
  Activity,
  SlidersHorizontal,
  Search,
  MapPin,
  QrCode,
  Camera,
  ShieldCheck,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useAuth } from '@/lib/auth/AuthContext';
import { hrApi, AttendanceRecord } from '@/lib/api/hr.api';
import { dashboardsApi, DashboardOverviewResponse } from '@/lib/api/dashboards.api';
import { HrAttendanceOverviewView } from '@/components/dashboards/DashboardRoleViews';
import { EmployeePolicySummaryCards } from '@/components/attendance/policies/EmployeePolicySummaryCards';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

function formatWorkspaceTodayKey(tz?: string | null): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export default function AttendancePage() {
  const { user } = useAuth();
  const { activeWorkspaceId, activeWorkspace, workspaceEpoch, hasPermission, dashboardContext } = useWorkspace();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [hrOverview, setHrOverview] = useState<DashboardOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [workMode, setWorkMode] = useState<'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD'>('ON_SITE');
  const [qrTokenInput, setQrTokenInput] = useState('');
  const [selfieAssetId, setSelfieAssetId] = useState<string | null>(null);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [showProofOptions, setShowProofOptions] = useState(false);
  const [breakCategory, setBreakCategory] = useState('LUNCH');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [discrepancyOnly, setDiscrepancyOnly] = useState(false);
  const [resolvingRecord, setResolvingRecord] = useState<AttendanceRecord | null>(null);
  const [resolveNote, setResolveNote] = useState('');
  const [resolveStatus, setResolveStatus] = useState<'RESOLVED' | 'WAIVED'>('RESOLVED');
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canCreate = hasPermission('attendance.create');
  const canApprove = hasPermission('attendance.approve');
  const canManage = hasPermission('attendance.manage');
  const hasHrms = Boolean(activeWorkspace?.enabledModules?.includes('hrms'));

  const notify = (type: 'success' | 'error', text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 4500);
  };

  const isHrDashboardEligible = Boolean(
    dashboardContext?.eligibleDashboards?.some((d) => d.key === 'HR_ATTENDANCE_OVERVIEW'),
  );

  const loadAttendance = useCallback(async () => {
    if (!activeWorkspaceId) {
      setRecords([]);
      setHrOverview(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [list, ov] = await Promise.all([
        hrApi.listAttendance(activeWorkspaceId),
        isHrDashboardEligible
          ? dashboardsApi
              .getOverview(activeWorkspaceId, { perspective: 'HR_ATTENDANCE_OVERVIEW', fresh: true })
              .catch(() => null)
          : Promise.resolve(null),
      ]);
      setRecords(Array.isArray(list) ? list : []);
      setHrOverview(ov);
    } catch {
      setRecords([]);
      setHrOverview(null);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch, isHrDashboardEligible]);

  useEffect(() => {
    loadAttendance();
  }, [loadAttendance]);

  const myOpenRecord = useMemo(() => {
    if (!user?.id) return null;
    return (
      records.find((r) => {
        if (r.userId !== user.id) return false;
        if (r.liveState === 'WORKING' || r.liveState === 'ON_BREAK' || r.liveState === 'PENDING_VERIFICATION') {
          return true;
        }
        if (r.sessions?.some((s) => !s.endedAt)) {
          return true;
        }
        return Boolean(r.checkInAt && !r.checkOutAt && r.discrepancyCode !== 'MISSING_PUNCH');
      }) || null
    );
  }, [records, user?.id]);

  const activeBreak = useMemo(() => {
    return myOpenRecord?.sessions?.find((s) => s.sessionType === 'BREAK' && !s.endedAt) || null;
  }, [myOpenRecord]);

  const handleAttachGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      notify('error', 'Browser geolocation unavailable.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          acc: pos.coords.accuracy,
        });
        notify('success', `GPS coordinates attached (±${Math.round(pos.coords.accuracy)}m).`);
      },
      (err) => notify('error', err?.message || 'Unable to read GPS location.'),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const handleUploadSelfieFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeWorkspaceId) return;
    try {
      setActionLoading(true);
      const uploaded = await hrApi.uploadSelfie(activeWorkspaceId, file);
      setSelfieAssetId(uploaded.assetId);
      notify('success', `Selfie uploaded (${uploaded.originalFileName}).`);
    } catch (err: any) {
      notify('error', err?.message || 'Selfie upload failed.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleCheckIn = async () => {
    if (!activeWorkspaceId) return;
    try {
      setActionLoading(true);
      await hrApi.checkIn(activeWorkspaceId, {
        workMode,
        qrToken: qrTokenInput.trim() || undefined,
        selfieAssetId: selfieAssetId || undefined,
        latitude: gpsCoords?.lat,
        longitude: gpsCoords?.lng,
        accuracyMeters: gpsCoords?.acc,
      });
      setQrTokenInput('');
      setSelfieAssetId(null);
      setShowProofOptions(false);
      await loadAttendance();
      notify('success', `Checked in (${workMode.replace('_', ' ')}).`);
    } catch (err: any) {
      notify('error', err?.message || 'Check-in failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleCheckOut = async () => {
    if (!activeWorkspaceId) return;
    try {
      setActionLoading(true);
      await hrApi.checkOut(activeWorkspaceId, {
        qrToken: qrTokenInput.trim() || undefined,
        selfieAssetId: selfieAssetId || undefined,
        latitude: gpsCoords?.lat,
        longitude: gpsCoords?.lng,
        accuracyMeters: gpsCoords?.acc,
      });
      setQrTokenInput('');
      setSelfieAssetId(null);
      setShowProofOptions(false);
      await loadAttendance();
      notify('success', 'Checked out cleanly.');
    } catch (err: any) {
      notify('error', err?.message || 'Check-out failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleSweepMissing = async () => {
    if (!activeWorkspaceId) return;
    try {
      setActionLoading(true);
      const res = await hrApi.sweepMissingPunches(activeWorkspaceId);
      await loadAttendance();
      notify('success', `Scanned ${res.evaluated} open shifts: ${res.flaggedMissingPunch} missing punch flag(s).`);
    } catch (err: any) {
      notify('error', err?.message || 'Sweep failed.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleBreak = async () => {
    if (!activeWorkspaceId) return;
    try {
      setActionLoading(true);
      if (activeBreak) {
        await hrApi.endBreak(activeWorkspaceId);
        notify('success', 'Break ended and logged.');
      } else {
        await hrApi.startBreak(activeWorkspaceId, undefined, breakCategory);
        notify('success', `${breakCategory.toLowerCase()} break started.`);
      }
      await loadAttendance();
    } catch (err: any) {
      notify('error', err?.message || 'Break update failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleApprove = async (id: string) => {
    if (!activeWorkspaceId) return;
    try {
      await hrApi.approveAttendance(activeWorkspaceId, id);
      await loadAttendance();
      notify('success', 'Attendance record approved.');
    } catch (err: any) {
      notify('error', err?.message || 'Approval failed');
    }
  };

  const handleResolveDiscrepancy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !resolvingRecord || !resolveNote.trim()) return;
    try {
      setActionLoading(true);
      await hrApi.resolveDiscrepancy(activeWorkspaceId, resolvingRecord.id, {
        resolutionStatus: resolveStatus,
        note: resolveNote.trim(),
      });
      setResolvingRecord(null);
      setResolveNote('');
      await loadAttendance();
      notify('success', 'Attendance discrepancy resolved.');
    } catch (err: any) {
      notify('error', err?.message || 'Could not resolve discrepancy');
    } finally {
      setActionLoading(false);
    }
  };

  const stats = useMemo(() => {
    const todayStr = formatWorkspaceTodayKey(activeWorkspace?.timezone);
    const todayRecords = records.filter((r) => r.date?.startsWith(todayStr));
    const presentCount = todayRecords.filter((r) => ['PRESENT', 'LATE', 'REMOTE'].includes(r.status)).length;
    const lateCount = todayRecords.filter((r) => r.status === 'LATE' || (r.lateMinutes || 0) > 0).length;
    const onLeaveCount = todayRecords.filter((r) => r.status === 'ON_LEAVE').length;
    const openDiscrepancyCount = records.filter((r) => r.discrepancyStatus === 'OPEN').length;

    return {
      present: presentCount,
      late: lateCount,
      onLeave: onLeaveCount,
      openDiscrepancy: openDiscrepancyCount,
    };
  }, [records, activeWorkspace?.timezone]);

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      const empName = r.employee?.fullName || r.user?.displayName || '';
      const empCode = r.employee?.employeeCode || '';
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!empName.toLowerCase().includes(q) && !empCode.toLowerCase().includes(q)) return false;
      }
      if (statusFilter && r.status !== statusFilter) return false;
      if (discrepancyOnly && r.discrepancyStatus !== 'OPEN') return false;
      return true;
    });
  }, [records, searchQuery, statusFilter, discrepancyOnly]);

  return (
    <div className="space-y-6">
      {/* Header & Clock Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2.5">
              <Clock className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
              <span>Attendance Dashboard</span>
            </h1>
            {hasHrms && (
              <Link
                href="/hrms/shifts"
                className="text-[11px] font-medium px-2 py-0.5 rounded border border-border bg-surface text-muted-foreground hover:text-foreground transition-colors"
              >
                HRMS Sync Active
              </Link>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Shift-aware time tracking, break sessions, leave sync, and discrepancy management for {activeWorkspace?.name || 'your workspace'}.
          </p>
        </div>

        {canCreate && activeWorkspaceId && (
          <div className="flex flex-col items-start sm:items-end gap-2 self-start sm:self-auto">
            <div className="flex flex-wrap items-center gap-2">
              {canManage && (
                <Button size="sm" variant="ghost" onClick={handleSweepMissing} disabled={actionLoading} className="text-xs">
                  Scan Missing Punches
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowProofOptions((v) => !v)}
                className="gap-1.5 text-xs"
              >
                <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>{showProofOptions ? 'Hide Proof' : 'QR / Selfie / GPS'}</span>
              </Button>
              {!myOpenRecord ? (
                <>
                  <label htmlFor="attendance-work-mode" className="sr-only">
                    Work mode
                  </label>
                  <select
                    id="attendance-work-mode"
                    value={workMode}
                    onChange={(e) => setWorkMode(e.target.value as 'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD')}
                    className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs text-foreground"
                  >
                    <option value="ON_SITE">On-site</option>
                    <option value="HYBRID">Hybrid</option>
                    <option value="REMOTE">Remote / WFH</option>
                    <option value="FIELD">Field</option>
                  </select>
                  <Button size="sm" onClick={handleCheckIn} loading={actionLoading} className="gap-1.5 text-xs font-medium">
                    <LogIn className="w-4 h-4" strokeWidth={1.5} />
                    <span>Check In</span>
                  </Button>
                </>
              ) : (
                <>
                  <Badge variant={activeBreak ? 'warning' : 'success'} className="text-[11px] h-7 px-2">
                    {activeBreak
                      ? 'On Break'
                      : myOpenRecord.liveState === 'PENDING_VERIFICATION'
                        ? 'Pending Verification'
                        : 'Working'}
                  </Badge>
                  {!activeBreak && (
                    <>
                      <label htmlFor="attendance-break-category" className="sr-only">Break Category</label>
                      <select
                        id="attendance-break-category"
                        value={breakCategory}
                        onChange={(e) => setBreakCategory(e.target.value)}
                        className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
                      >
                        <option value="LUNCH">Lunch</option>
                        <option value="TEA">Tea / Coffee</option>
                        <option value="PERSONAL">Personal</option>
                        <option value="REST">Rest</option>
                      </select>
                    </>
                  )}
                  <Button
                    size="sm"
                    variant={activeBreak ? 'secondary' : 'outline'}
                    onClick={handleToggleBreak}
                    loading={actionLoading}
                    className="gap-1.5 text-xs font-medium"
                  >
                    <Coffee className="w-4 h-4" strokeWidth={1.5} />
                    <span>{activeBreak ? 'End Break' : 'Start Break'}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={handleCheckOut}
                    loading={actionLoading}
                    disabled={myOpenRecord.canCheckOut === false}
                    className="gap-1.5 text-xs font-medium"
                  >
                    <LogOut className="w-4 h-4" strokeWidth={1.5} />
                    <span>Check Out</span>
                  </Button>
                </>
              )}
            </div>

            {showProofOptions && (
              <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-border bg-surface text-xs">
                <div className="inline-flex items-center gap-1.5">
                  <QrCode className="w-3.5 h-3.5 text-muted-foreground" />
                  <Input
                    aria-label="Office QR token"
                    placeholder="Paste Office QR token..."
                    value={qrTokenInput}
                    onChange={(e) => setQrTokenInput(e.target.value)}
                    className="h-7 w-44 text-[11px]"
                  />
                </div>
                <label className="inline-flex items-center gap-1 px-2.5 h-7 rounded-md border border-border bg-background hover:bg-muted cursor-pointer text-[11px]">
                  <Camera className="w-3.5 h-3.5" />
                  <span>{selfieAssetId ? 'Selfie Ready' : 'Upload Selfie'}</span>
                  <input type="file" accept="image/*" capture="user" className="sr-only" onChange={handleUploadSelfieFile} />
                </label>
                <Button type="button" size="sm" variant="outline" onClick={handleAttachGps} className="h-7 gap-1 text-[11px]">
                  <MapPin className="w-3 h-3" />
                  <span>{gpsCoords ? 'GPS Ready' : 'Attach GPS'}</span>
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {msg && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3 rounded-lg border text-xs ${
            msg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
              : 'bg-destructive/10 border-destructive/20 text-destructive'
          }`}
        >
          {msg.text}
        </div>
      )}

      {hrOverview && activeWorkspaceId ? (
        <HrAttendanceOverviewView data={hrOverview} workspaceId={activeWorkspaceId} onRefresh={loadAttendance} />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="p-4 border-border">
            <div className="flex items-center justify-between text-muted-foreground mb-1.5">
              <span className="text-xs font-medium">Present Today</span>
              <Users className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold text-foreground tabular-nums">{stats.present}</span>
              <span className="text-xs text-muted-foreground">checked in</span>
            </div>
          </Card>

          <Card className="p-4 border-border">
            <div className="flex items-center justify-between text-muted-foreground mb-1.5">
              <span className="text-xs font-medium">Late Arrivals</span>
              <AlertCircle className="w-4 h-4 text-amber-500" strokeWidth={1.5} />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold text-amber-600 dark:text-amber-400 tabular-nums">{stats.late}</span>
              <span className="text-xs text-muted-foreground">beyond grace</span>
            </div>
          </Card>

          <Card className="p-4 border-border">
            <div className="flex items-center justify-between text-muted-foreground mb-1.5">
              <span className="text-xs font-medium">On Leave</span>
              <CalendarOff className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold text-foreground tabular-nums">{stats.onLeave}</span>
              <span className="text-xs text-muted-foreground">reconciled</span>
            </div>
          </Card>

          <Card className="p-4 border-border">
            <div className="flex items-center justify-between text-muted-foreground mb-1.5">
              <span className="text-xs font-medium">Open Discrepancies</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" strokeWidth={1.5} />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold text-foreground tabular-nums">{stats.openDiscrepancy}</span>
              <span className="text-xs text-muted-foreground">need review</span>
            </div>
          </Card>
        </div>
      )}

      {/* Quick Navigation Cards */}
      {activeWorkspaceId && (
        <EmployeePolicySummaryCards
          workspaceId={activeWorkspaceId}
          showTeamOverview={canApprove || canManage}
          refreshNonce={records.length}
        />
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { label: 'Leave Hub', href: hasHrms ? '/hrms/leave' : '/attendance/leave', icon: CalendarOff, desc: hasHrms ? 'Balances & policies' : 'Leave requests' },
          { label: 'Corrections', href: '/attendance/corrections', icon: FileEdit, desc: 'Regularization flow' },
          { label: 'Employees', href: hasHrms ? '/hrms/directory' : '/attendance/employees', icon: Users, desc: 'Shared workforce roster' },
          { label: 'HR Reports', href: '/attendance/reports', icon: BarChart3, desc: 'Timesheets & exports' },
          { label: 'Capture Sources', href: '/attendance/devices', icon: Activity, desc: 'GPS, tracker & sync' },
          { label: 'Settings', href: '/attendance/settings', icon: SlidersHorizontal, desc: 'Hours, grace & geofence' },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="p-3 rounded-lg border border-border bg-surface hover:bg-surface-hover transition-colors flex flex-col justify-between group"
            >
              <div className="flex items-center justify-between text-muted-foreground mb-1">
                <span className="text-xs font-semibold text-foreground">{item.label}</span>
                <Icon className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
              </div>
              <p className="text-[11px] text-muted-foreground truncate">{item.desc}</p>
            </Link>
          );
        })}
      </div>

      {/* Main Attendance Log Table */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <CardTitle id="attendance-log-caption" className="text-base flex items-center gap-2">
              <span>Attendance Log</span>
              <Badge variant="secondary" className="text-[11px] tabular-nums">
                {filteredRecords.length} records
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs">
              Calculated outcomes, shift context, breaks, leave reconciliation, and discrepancy flags.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <label htmlFor="att-search" className="sr-only">
                Search employee
              </label>
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" strokeWidth={1.5} />
              <input
                id="att-search"
                type="search"
                placeholder="Search employee..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 pl-8 pr-3 rounded-lg border border-border bg-input text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary w-40 sm:w-48"
              />
            </div>

            <label htmlFor="att-status-filter" className="sr-only">
              Filter by status
            </label>
            <select
              id="att-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
            >
              <option value="">All Statuses</option>
              <option value="PRESENT">Present</option>
              <option value="LATE">Late</option>
              <option value="REMOTE">Remote</option>
              <option value="HALF_DAY">Half Day</option>
              <option value="ON_LEAVE">On Leave</option>
              <option value="HOLIDAY">Holiday</option>
              <option value="WEEKLY_OFF">Weekly Off</option>
              <option value="ABSENT">Absent</option>
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer px-2">
              <input
                type="checkbox"
                checked={discrepancyOnly}
                onChange={(e) => setDiscrepancyOnly(e.target.checked)}
                className="rounded border-border"
              />
              <span>Discrepancies only</span>
            </label>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loading ? (
            <div className="p-12 text-center text-xs text-muted-foreground">Loading attendance records...</div>
          ) : filteredRecords.length === 0 ? (
            <div className="p-12 text-center text-xs text-muted-foreground">
              {searchQuery || statusFilter || discrepancyOnly
                ? 'No matching attendance records found.'
                : 'No attendance records logged yet.'}
            </div>
          ) : (
            <div tabIndex={0} role="region" aria-labelledby="attendance-log-caption" className="overflow-x-auto">
              <table className="w-full text-left text-xs text-muted-foreground border-collapse">
                <thead className="bg-muted/40 text-foreground font-medium border-b border-border text-[11px]">
                  <tr>
                    <th scope="col" className="px-4 py-3">Employee</th>
                    <th scope="col" className="px-3 py-3">Date & Shift</th>
                    <th scope="col" className="px-3 py-3">Status & Flags</th>
                    <th scope="col" className="px-3 py-3">In / Out</th>
                    <th scope="col" className="px-3 py-3 text-right">Work / Break</th>
                    <th scope="col" className="px-3 py-3 text-right">Payable</th>
                    <th scope="col" className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredRecords.map((r) => {
                    const stamp = r.locationStamps?.[0];
                    return (
                      <tr key={r.id} className="hover:bg-muted/30 transition-colors">
                        <th scope="row" className="px-4 py-3 font-normal">
                          <div className="font-medium text-foreground">
                            {r.employee?.fullName || r.user?.displayName || 'Employee'}
                          </div>
                          <div className="text-[11px] text-muted-foreground font-mono">
                            {r.employee?.employeeCode || '—'}
                            {r.employee?.department?.name ? ` · ${r.employee.department.name}` : ''}
                          </div>
                        </th>
                        <td className="px-3 py-3">
                          <div className="font-mono text-foreground">{String(r.date).slice(0, 10)}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {r.shift ? `${r.shift.name} (${r.shift.startTime}–${r.shift.endTime})` : 'Workspace hours'}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={
                                r.status === 'PRESENT' || r.status === 'REMOTE'
                                  ? 'default'
                                  : r.status === 'LATE' || r.status === 'HALF_DAY'
                                    ? 'warning'
                                    : r.status === 'ON_LEAVE' || r.status === 'HOLIDAY' || r.status === 'WEEKLY_OFF'
                                      ? 'secondary'
                                      : 'destructive'
                              }
                              className="text-[10px]"
                            >
                              {r.status}
                            </Badge>
                            {stamp && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground border border-border rounded px-1.5 py-0.5">
                                <MapPin className="w-3 h-3" strokeWidth={1.5} />
                                {stamp.insidePlace ? 'Inside' : stamp.insidePlace === false ? 'Outside' : 'GPS'}
                              </span>
                            )}
                            {r.discrepancyStatus === 'OPEN' && r.discrepancyCode && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400 border border-amber-500/30 rounded px-1.5 py-0.5">
                                <AlertTriangle className="w-3 h-3" strokeWidth={1.5} />
                                {r.discrepancyCode.replace(/_/g, ' ')}
                              </span>
                            )}
                            {r.payrollLockedAt && (
                              <span className="text-[10px] text-muted-foreground border border-border rounded px-1.5 py-0.5">
                                Locked
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums">
                          <div>
                            {r.checkInAt ? new Date(r.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                            {' → '}
                            {r.checkOutAt ? new Date(r.checkOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                          </div>
                          {(r.overtimeMinutes || 0) > 0 && (
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400">+{r.overtimeMinutes}m OT</div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <div>
                            {r.workMinutes > 0 ? `${Math.floor(r.workMinutes / 60)}h ${r.workMinutes % 60}m` : '—'}
                            {(r.expectedMinutes || 0) > 0 && (
                              <span className="text-[10px] text-muted-foreground">
                                {' '}/ {Math.floor((r.expectedMinutes || 0) / 60)}h {(r.expectedMinutes || 0) % 60}m
                              </span>
                            )}
                          </div>
                          {(r.breakMinutes || 0) > 0 && (
                            <div className="text-[10px] text-muted-foreground">
                              {r.breakMinutes}m break
                              {(r.paidBreakMinutes || 0) > 0 ? ` (${r.paidBreakMinutes}m paid)` : ''}
                            </div>
                          )}
                          {(r.undertimeMinutes || 0) > 0 && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400">-{r.undertimeMinutes}m undertime</div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-foreground">
                          {r.payableUnits !== undefined ? `${Number(r.payableUnits).toFixed(2)}d` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right space-x-1.5">
                          {r.discrepancyStatus === 'OPEN' && canApprove && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setResolvingRecord(r);
                                setResolveNote('');
                                setResolveStatus('RESOLVED');
                              }}
                              className="h-7 text-[11px]"
                            >
                              Resolve
                            </Button>
                          )}
                          {r.approvedAt ? (
                            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.5} /> Approved
                            </span>
                          ) : canApprove ? (
                            <Button size="sm" variant="secondary" onClick={() => handleApprove(r.id)} className="h-7 text-[11px]">
                              Approve
                            </Button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">Pending</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Discrepancy Resolution Dialog */}
      <Dialog
        open={Boolean(resolvingRecord)}
        onClose={() => setResolvingRecord(null)}
        title={`Resolve ${resolvingRecord?.discrepancyCode?.replace(/_/g, ' ') || 'Discrepancy'}`}
      >
        <form onSubmit={handleResolveDiscrepancy} className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Employee: <span className="text-foreground font-medium">{resolvingRecord?.employee?.fullName || 'Member'}</span> ·{' '}
            Date: <span className="font-mono text-foreground">{String(resolvingRecord?.date || '').slice(0, 10)}</span>
          </p>
          <div className="space-y-1.5">
            <label htmlFor="resolve-outcome" className="block text-xs font-medium text-foreground">
              Outcome
            </label>
            <select
              id="resolve-outcome"
              value={resolveStatus}
              onChange={(e) => setResolveStatus(e.target.value as 'RESOLVED' | 'WAIVED')}
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            >
              <option value="RESOLVED">Resolved (Verified & Corrected)</option>
              <option value="WAIVED">Waived by Authorized Reviewer</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="resolve-note" className="block text-xs font-medium text-foreground">
              Resolution Note <span aria-hidden="true">*</span>
            </label>
            <Input
              id="resolve-note"
              required
              value={resolveNote}
              onChange={(e) => setResolveNote(e.target.value)}
              placeholder="Explain verification or reason for waiver..."
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setResolvingRecord(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={actionLoading}>
              Save Resolution
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
