'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Coffee,
  LogIn,
  LogOut,
  MapPin,
  Play,
  QrCode,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Badge } from '@/components/ui/Badge';
import { AttendanceCommandCenterOverviewResponse } from '@/lib/api/hr.api';

interface Props {
  selfService: AttendanceCommandCenterOverviewResponse['selfService'] | null | undefined;
  workMode: string;
  submittingAction?: boolean;
  onWorkModeChange: (mode: string) => void;
  onCheckIn: () => void;
  onCheckOut: () => void;
  onStartBreak: (category: string) => void;
  onEndBreak: () => void;
  onOpenQrScanner?: () => void;
  onOpenSelfieModal?: () => void;
  onOpenRegularization?: () => void;
}

function formatElapsed(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function EmployeeSelfServiceCommandWidget({
  selfService,
  workMode,
  submittingAction,
  onWorkModeChange,
  onCheckIn,
  onCheckOut,
  onStartBreak,
  onEndBreak,
  onOpenQrScanner,
  onOpenSelfieModal,
  onOpenRegularization,
}: Props) {
  const { hasPermission, isModuleEnabled } = useWorkspace();
  // DEC-337: the shift planner lives in HRMS; plain members (no hrms.view) do not get the link.
  const canOpenHrmsSchedule = isModuleEnabled('hrms') && hasPermission('hrms.view');
  const [breakCategory, setBreakCategory] = useState('LUNCH');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Compute server offset once whenever selfService.serverTimestamp updates so elapsed timers match server clock
  const serverOffsetMs = useMemo(() => {
    if (!selfService?.serverTimestamp) return 0;
    const srv = Date.parse(selfService.serverTimestamp);
    return Number.isNaN(srv) ? 0 : srv - Date.now();
  }, [selfService?.serverTimestamp]);

  const liveState = selfService?.liveState || 'NOT_CHECKED_IN';
  // A punch waiting for review does not stop the shift: the person still has to be able to check out
  const isPendingOpen =
    liveState === 'PENDING_VERIFICATION' && Boolean(selfService?.todayRecord?.checkInAt) && !selfService?.todayRecord?.checkOutAt;
  const isActiveTicker = liveState === 'WORKING' || liveState === 'ON_BREAK' || isPendingOpen;

  useEffect(() => {
    if (!isActiveTicker) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isActiveTicker]);

  if (!selfService) {
    return (
      <div className="bg-surface border border-border rounded-xl p-5 shadow-xs">
        <div className="h-16 bg-muted/40 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (!selfService.hasEmployeeProfile || !selfService.employee) {
    return (
      <div className="bg-surface border border-border rounded-xl p-5 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Personal Attendance Control</h2>
          <p className="text-xs text-muted-foreground mt-1">
            Your user account does not have an active employee profile in this workspace yet. Contact HR to link your employee profile.
          </p>
        </div>
        <Badge variant="outline">No employee profile</Badge>
      </div>
    );
  }

  const syncedNow = nowMs + serverOffsetMs;
  const activeStartStr =
    liveState === 'ON_BREAK'
      ? selfService.activeBreakSession?.startedAt
      : selfService.activeSession?.startedAt || selfService.todayRecord?.checkInAt;
  const activeElapsedMs = activeStartStr ? Math.max(0, syncedNow - Date.parse(activeStartStr)) : 0;

  const workMinutesToday = selfService.todayRecord?.workMinutes || 0;
  const expectedMins = selfService.schedule?.shift?.expectedMinutes || 480;
  const remainingMins = Math.max(0, expectedMins - workMinutesToday);
  const payrollLocked = Boolean(selfService.todayRecord?.payrollLockedAt);

  const verificationRules = selfService.effectivePolicy?.verification;
  const reqGps = Boolean(verificationRules?.requireGpsOnSite && workMode === 'ON_SITE');
  const reqQr = Boolean(verificationRules?.requireQr);
  const reqSelfie = Boolean(verificationRules?.requireSelfie);

  const statusBadgeVariant =
    liveState === 'WORKING'
      ? 'success'
      : liveState === 'ON_BREAK'
        ? 'warning'
        : liveState === 'CHECKED_OUT'
          ? 'secondary'
          : liveState === 'MISSING_PUNCH'
            ? 'destructive'
            : liveState === 'PENDING_VERIFICATION'
              ? 'warning'
              : 'outline';

  const statusLabel =
    liveState === 'WORKING'
      ? 'Working now'
      : liveState === 'ON_BREAK'
        ? `On break (${selfService.activeBreakSession?.breakCategory || 'Break'})`
        : liveState === 'CHECKED_OUT'
          ? 'Checked out'
          : liveState === 'MISSING_PUNCH'
            ? 'Check-out missing'
            : liveState === 'PENDING_VERIFICATION'
              ? 'Pending verification'
              : 'Not checked in';

  return (
    <section
      aria-label="Personal attendance self-service control"
      className="bg-surface border border-border rounded-xl p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        {/* Identity + Shift + Live Timer */}
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-foreground truncate">
              {selfService.employee.fullName}
            </h2>
            <Badge variant={statusBadgeVariant} className="gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  liveState === 'WORKING'
                    ? 'bg-success'
                    : liveState === 'ON_BREAK'
                      ? 'bg-warning'
                      : 'bg-muted-foreground'
                }`}
              />
              {statusLabel}
            </Badge>
            {selfService.schedule?.isHoliday && (
              <Badge variant="outline">Holiday: {selfService.schedule.holidayName || 'Scheduled'}</Badge>
            )}
            {selfService.schedule?.isWeeklyOff && <Badge variant="secondary">Weekly off</Badge>}
            {selfService.effectivePolicy?.policyName && (
              <Badge variant="outline">{selfService.effectivePolicy.policyName}</Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Shift: <strong className="text-foreground font-medium">{selfService.schedule?.shift?.name || 'Standard'}</strong>
              <span className="tabular-nums">
                ({selfService.schedule?.shift?.startTime || '09:00'}–{selfService.schedule?.shift?.endTime || '18:00'} {selfService.timezone})
              </span>
            </span>
            <span className="tabular-nums">
              Grace: <strong className="text-foreground">{selfService.effectivePolicy?.graceMinutes ?? 15}m</strong>
            </span>
            <span className="tabular-nums">
              Worked: <strong className="text-foreground">{Math.floor(workMinutesToday / 60)}h {workMinutesToday % 60}m</strong>
              {' · '}Remaining: <strong className="text-foreground">{Math.floor(remainingMins / 60)}h {remainingMins % 60}m</strong>
            </span>
            {selfService.trustedDevicesCount > 0 && (
              <span className="inline-flex items-center gap-1 text-success">
                <ShieldCheck className="w-3.5 h-3.5" />
                {selfService.trustedDevicesCount} trusted device{selfService.trustedDevicesCount > 1 ? 's' : ''}
              </span>
            )}
          </div>

          {/* Policy Proof Readiness Strip */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
            <span className="text-muted-foreground">Active requirements:</span>
            <Badge variant={reqGps ? 'warning' : 'outline'} className="gap-1">
              <MapPin className="w-3 h-3" /> GPS {reqGps ? 'Required' : 'Optional'}
            </Badge>
            <Badge variant={reqQr ? 'warning' : 'outline'} className="gap-1">
              <QrCode className="w-3 h-3" /> QR {reqQr ? 'Required' : 'Optional'}
            </Badge>
            <Badge variant={reqSelfie ? 'warning' : 'outline'} className="gap-1">
              <Camera className="w-3 h-3" /> Selfie {reqSelfie ? 'Required' : 'Optional'}
            </Badge>
          </div>
        </div>

        {/* Live Session Clock + Punch Controls */}
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {isActiveTicker && (
            <div className="px-3.5 py-2 rounded-lg bg-muted/50 border border-border text-right">
              <div className="text-[11px] text-muted-foreground">
                {liveState === 'ON_BREAK' ? 'Current break' : 'Active session'}
              </div>
              <div className="text-lg font-semibold text-foreground tabular-nums leading-tight">
                {formatElapsed(activeElapsedMs)}
              </div>
            </div>
          )}

          {liveState === 'MISSING_PUNCH' && onOpenRegularization && (
            <Button type="button" variant="primary" onClick={onOpenRegularization}>
              <Clock className="w-4 h-4" />
              Enter the missing time
            </Button>
          )}

          {liveState !== 'WORKING' && liveState !== 'ON_BREAK' && liveState !== 'MISSING_PUNCH' && !isPendingOpen && (
            <div className="flex items-center gap-2">
              <label htmlFor="att-self-mode" className="sr-only">Work mode</label>
              <select
                id="att-self-mode"
                value={workMode}
                onChange={(e) => onWorkModeChange(e.target.value)}
                disabled={payrollLocked}
                className="h-9 px-2.5 text-xs bg-background border border-border rounded-lg text-foreground"
              >
                <option value="ON_SITE">On-site</option>
                <option value="REMOTE">Remote / WFH</option>
                <option value="HYBRID">Hybrid</option>
                <option value="FIELD">Field visit</option>
              </select>
              <Button
                type="button"
                variant="primary"
                onClick={onCheckIn}
                loading={submittingAction}
                disabled={payrollLocked}
              >
                <LogIn className="w-4 h-4" />
                {liveState === 'CHECKED_OUT' ? 'Check in again' : 'Check in'}
              </Button>
            </div>
          )}

          {(liveState === 'WORKING' || isPendingOpen) && (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="att-break-cat" className="sr-only">Break category</label>
              <select
                id="att-break-cat"
                value={breakCategory}
                onChange={(e) => setBreakCategory(e.target.value)}
                disabled={payrollLocked}
                className="h-9 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
              >
                <option value="LUNCH">Lunch</option>
                <option value="TEA">Tea / Coffee</option>
                <option value="REST">Short rest</option>
                <option value="PERSONAL">Personal</option>
              </select>
              <Button
                type="button"
                variant="outline"
                onClick={() => onStartBreak(breakCategory)}
                disabled={submittingAction || payrollLocked}
              >
                <Coffee className="w-4 h-4" />
                Start break
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={onCheckOut}
                loading={submittingAction}
                disabled={payrollLocked}
              >
                <LogOut className="w-4 h-4" />
                Check out
              </Button>
            </div>
          )}

          {liveState === 'ON_BREAK' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                onClick={onEndBreak}
                loading={submittingAction}
                disabled={payrollLocked}
              >
                <Play className="w-4 h-4" />
                Resume work
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={onCheckOut}
                disabled={submittingAction || payrollLocked}
              >
                <Square className="w-3.5 h-3.5" />
                Check out
              </Button>
            </div>
          )}
        </div>
      </div>

      {payrollLocked && (
        <div className="text-xs text-warning bg-warning/10 border border-warning/25 rounded-lg px-3 py-2">
          Today&apos;s attendance record is finalized and locked for payroll. Submit a regularization request if adjustments are needed.
        </div>
      )}

      {/* Personal 7-day strip + Holidays + Quick Actions */}
      <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-muted-foreground">
          {selfService.weekSummary && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-success" />
                7-day summary:{' '}
                <strong className="text-foreground tabular-nums">{selfService.weekSummary.presentDays} present</strong>
                <span className="tabular-nums">({selfService.weekSummary.workHours}h logged)</span>
              </span>
              {selfService.weekSummary.lateDays > 0 && (
                <span className="text-warning tabular-nums">{selfService.weekSummary.lateDays} late days</span>
              )}
            </>
          )}
          {selfService.upcomingHolidays.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-primary" />
              Next holiday:{' '}
              <strong className="text-foreground">{selfService.upcomingHolidays[0].name}</strong>
              <span className="tabular-nums">({selfService.upcomingHolidays[0].dateKey})</span>
            </span>
          )}
          <span className="tabular-nums">
            Pending requests: <strong className="text-foreground">{selfService.pendingMyRequestsCount}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenQrScanner && (
            <Button type="button" variant="ghost" size="sm" onClick={onOpenQrScanner}>
              <QrCode className="w-3.5 h-3.5" />
              Scan QR
            </Button>
          )}
          {onOpenSelfieModal && (
            <Button type="button" variant="ghost" size="sm" onClick={onOpenSelfieModal}>
              <Camera className="w-3.5 h-3.5" />
              Selfie check
            </Button>
          )}
          {onOpenRegularization && (
            <Button type="button" variant="ghost" size="sm" onClick={onOpenRegularization}>
              Request regularization
            </Button>
          )}
          <Link
            href="/attendance/leave"
            className="inline-flex items-center h-8 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground rounded-lg hover:bg-surface-hover"
          >
            Apply leave
          </Link>
          {canOpenHrmsSchedule && (
            <Link
              href="/hrms/shifts"
              className="inline-flex items-center h-8 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground rounded-lg hover:bg-surface-hover"
            >
              My schedule
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
