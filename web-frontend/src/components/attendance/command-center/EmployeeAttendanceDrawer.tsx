'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  Coffee,
  FileEdit,
  Laptop,
  Lock,
  MapPin,
  Shield,
  ShieldCheck,
  User,
} from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/Badge';
import { useAttendanceTimezone } from '@/lib/attendance/useAttendanceTimezone';
import { wallTimeOf } from '@/lib/attendance/wallTime';
import { Button } from '@/components/ui/Button';
import { AttendanceCalendarDayDetailResponse, hrApi } from '@/lib/api/hr.api';
import { formatClockTime, formatMinutesShort } from '../calendar/calendarStatusConfig';

interface Props {
  workspaceId: string;
  employeeId: string | null;
  dateKey?: string;
  open: boolean;
  onClose: () => void;
  onMutated?: () => void;
}

const TIMELINE_KIND_LABEL: Record<string, string> = {
  SHIFT_SEGMENT: 'Shift segment',
  SHIFT_GAP: 'Scheduled gap',
  WORK_SESSION: 'Work session',
  PAID_BREAK: 'Paid break',
  UNPAID_BREAK: 'Unpaid break',
  PUNCH_EVENT: 'Punch event',
  MANUAL_ADJUSTMENT: 'Adjusted / Regularized',
  OVERTIME: 'Overtime',
  PARTIAL_LEAVE: 'Partial leave',
  MISSING_PUNCH: 'Missing punch',
  VERIFICATION_ISSUE: 'Verification check',
  OFFLINE_EVENT: 'Offline punch',
};

export function EmployeeAttendanceDrawer({
  workspaceId,
  employeeId,
  dateKey,
  open,
  onClose,
  onMutated,
}: Props) {
  const timezone = useAttendanceTimezone(open ? workspaceId : null);
  const [detail, setDetail] = useState<AttendanceCalendarDayDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [discNote, setDiscNote] = useState('');
  const [activeTab, setActiveTab] = useState<'overview' | 'timeline'>('overview');

  const fetchDetail = async (targetEmpId: string, targetDate?: string) => {
    return hrApi.getAttendanceCalendarDayDetail(workspaceId, {
      employeeId: targetEmpId,
      ...(targetDate ? { date: targetDate } : {}),
    });
  };

  useEffect(() => {
    if (!open || !workspaceId || !employeeId) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetchDetail(employeeId, dateKey)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Unable to load employee attendance detail.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, workspaceId, employeeId, dateKey]);

  const handleApprove = async () => {
    if (!detail?.record?.id || !employeeId) return;
    setActionBusy(true);
    try {
      await hrApi.approveAttendance(workspaceId, detail.record.id);
      const fresh = await fetchDetail(employeeId, dateKey);
      setDetail(fresh);
      onMutated?.();
    } catch (err: any) {
      setError(err?.message || 'Approval failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleResolveDiscrepancy = async (resolutionStatus: 'RESOLVED' | 'WAIVED') => {
    if (!detail?.record?.id || !employeeId) return;
    setActionBusy(true);
    try {
      await hrApi.resolveDiscrepancy(workspaceId, detail.record.id, {
        resolutionStatus,
        note: discNote.trim() || `Marked ${resolutionStatus} from attendance detail drawer`,
      });
      setDiscNote('');
      const fresh = await fetchDetail(employeeId, dateKey);
      setDetail(fresh);
      onMutated?.();
    } catch (err: any) {
      setError(err?.message || 'Discrepancy resolution failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const cell = detail?.calendarCell;
  const suggestedCategory =
    cell?.primaryStatus === 'MISSING_PUNCH'
      ? 'MISSING_CHECK_OUT'
      : cell?.primaryStatus === 'ABSENT'
        ? 'MISSING_CHECK_IN'
        : 'WORKING_HOURS';

  const correctionHref = detail
    ? `/attendance/corrections?open=1&date=${encodeURIComponent(detail.dateKey)}&employeeId=${encodeURIComponent(detail.employee.id)}&category=${encodeURIComponent(suggestedCategory)}&workMode=${encodeURIComponent(cell?.workMode || detail.employee.workMode || 'ON_SITE')}${detail.record?.checkInAt ? `&checkIn=${encodeURIComponent(wallTimeOf(detail.record.checkInAt, timezone))}` : ''}${detail.record?.checkOutAt ? `&checkOut=${encodeURIComponent(wallTimeOf(detail.record.checkOutAt, timezone))}` : ''}`
    : '/attendance/corrections';

  return (
    <Dialog
      open={open}
      onClose={onClose}
      variant="side"
      title={detail?.employee?.fullName || 'Employee Attendance Detail'}
      description={
        detail
          ? `${detail.employee.employeeCode || ''} · ${detail.employee.departmentName || 'No department'} · ${detail.dateKey}`
          : 'Loading employee operational record...'
      }
      className="max-w-xl"
    >
      <div className="space-y-4 text-xs">
        {loading && !detail && (
          <div className="space-y-3">
            <div className="h-20 bg-muted/40 rounded-lg animate-pulse" />
            <div className="h-32 bg-muted/40 rounded-lg animate-pulse" />
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/25 text-destructive">
            {error}
          </div>
        )}

        {detail && (
          <>
            {/* Profile, Status, Origin, Shift Version, Policy Version & Period Lock */}
            <div className="p-3.5 rounded-xl bg-muted/30 border border-border space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium text-foreground">
                  <User className="w-4 h-4 text-muted-foreground" />
                  <span>{detail.employee.designation || detail.employee.employmentType}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{cell?.primaryStatus || detail.record?.status || 'NO_RECORD'}</Badge>
                  {cell?.dataOrigin && (
                    <Badge variant="secondary" className="text-[10px]">
                      {cell.dataOrigin === 'PERSISTED' ? 'Recorded' : cell.dataOrigin.replace(/_/g, ' ')}
                    </Badge>
                  )}
                  {detail.contextualActions?.isPeriodLocked && (
                    <Badge variant="outline" className="gap-1 border-amber-500/40 text-amber-700 dark:text-amber-300">
                      <Lock className="w-3 h-3" /> Period Locked
                    </Badge>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-muted-foreground">
                <div>
                  Branch: <strong className="text-foreground">{detail.employee.branchName || 'Unassigned'}</strong>
                </div>
                <div>
                  Manager: <strong className="text-foreground">{detail.employee.primaryManager?.fullName || '—'}</strong>
                </div>
                <div>
                  Shift:{' '}
                  <strong className="text-foreground tabular-nums">
                    {cell?.shift?.name || detail.schedule?.shift?.name || 'Standard'} (
                    {cell?.shift?.startTime || '09:00'}–{cell?.shift?.endTime || '18:00'}
                    {cell?.shift?.version ? ` · v${cell.shift.version}` : ''})
                  </strong>
                </div>
                <div>
                  Policy:{' '}
                  <strong className="text-foreground">
                    {detail.effectivePolicy?.policyName || 'Default'}
                    {cell?.policy?.versionNumber ? ` · v${cell.policy.versionNumber}` : ''}
                  </strong>
                </div>
                <div>
                  Payroll Period:{' '}
                  <strong className="text-foreground">
                    {detail.payrollPeriod?.periodKey || detail.dateKey.slice(0, 7)} ({detail.payrollPeriod?.status || 'OPEN'})
                  </strong>
                </div>
                <div>
                  Payable Units:{' '}
                  <strong className="text-foreground tabular-nums">{cell?.payroll?.payableUnits ?? 0} day(s)</strong>
                </div>
              </div>
            </div>

            {/* Section Switcher: Overview vs Interactive Daily Timeline */}
            <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
              <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  className={`h-7 px-3 rounded-md font-medium transition-colors ${activeTab === 'overview' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  Daily Breakdown
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('timeline')}
                  className={`h-7 px-3 rounded-md font-medium transition-colors ${activeTab === 'timeline' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  Interactive Timeline ({detail.timeline?.length || 0})
                </button>
              </div>

              {detail.contextualActions?.canRequestCorrection ? (
                <Link
                  href={correctionHref}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-border bg-surface hover:bg-muted/40 font-medium text-foreground"
                >
                  <FileEdit className="w-3.5 h-3.5 text-muted-foreground" />
                  Request Correction
                </Link>
              ) : (
                <span className="text-[11px] text-muted-foreground">
                  {detail.contextualActions?.isPeriodLocked
                    ? 'Locked period'
                    : detail.correctionPolicy?.hasPendingCorrection
                      ? 'Pending correction open'
                      : cell?.isFuture
                        ? 'Future schedule'
                        : ''}
                </span>
              )}
            </div>

            {activeTab === 'timeline' ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>
                    Chronological raw &amp; derived events for {detail.dateKey}
                    {detail.crossesMidnight ? ' (extends past midnight under operational date)' : ''}
                  </span>
                  {!detail.canViewRawCoordinates && <span>Coordinates privacy-masked</span>}
                </div>

                {(!detail.timeline || detail.timeline.length === 0) ? (
                  <div className="p-4 rounded-lg border border-dashed border-border text-muted-foreground text-center">
                    No timeline events or sessions recorded on {detail.dateKey}.
                  </div>
                ) : (
                  <ol className="space-y-2 border-l-2 border-border pl-3 ml-1.5">
                    {detail.timeline.map((evt) => (
                      <li key={evt.id} className="relative p-2.5 rounded-lg border border-border bg-surface space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                {TIMELINE_KIND_LABEL[evt.kind] || evt.kind}
                              </span>
                              <span className="font-medium text-foreground">{evt.label}</span>
                              {evt.crossesMidnight && (
                                <Badge variant="secondary" className="text-[10px]">Next-day span</Badge>
                              )}
                            </div>
                          </div>
                          {evt.durationMinutes > 0 && (
                            <span className="tabular-nums text-muted-foreground shrink-0">
                              {formatMinutesShort(evt.durationMinutes)}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
                          <span>
                            Window: {formatClockTime(evt.startAt)}
                            {evt.endAt ? ` – ${formatClockTime(evt.endAt)}` : ''}
                          </span>
                          {(evt.rawStartAt && evt.rawStartAt !== evt.startAt) || (evt.rawEndAt && evt.rawEndAt !== evt.endAt) ? (
                            <span className="text-foreground">
                              Raw: {formatClockTime(evt.rawStartAt)}
                              {evt.rawEndAt ? ` – ${formatClockTime(evt.rawEndAt)}` : ''}
                            </span>
                          ) : null}
                          {evt.source && <span>Source: {evt.source}</span>}
                          {evt.method && <span>Method: {evt.method}</span>}
                          {evt.workMode && <span>Mode: {evt.workMode}</span>}
                          {evt.status && <span>Status: {evt.status}</span>}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ) : (
              <>
                {/* Comprehensive Daily Metrics & Contextual Actions */}
                <div className="p-3.5 rounded-xl border border-border bg-surface space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 tabular-nums">
                    <div>
                      <div className="text-[11px] text-muted-foreground">Check In / Out (Raw)</div>
                      <div className="font-medium text-foreground">
                        {formatClockTime(cell?.punches.firstCheckInAt)} – {formatClockTime(cell?.punches.lastCheckOutAt)}
                      </div>
                      {(cell?.punches.rawCheckInAt || cell?.punches.rawCheckOutAt) && (
                        <div className="text-[10px] text-muted-foreground">
                          Raw: {formatClockTime(cell.punches.rawCheckInAt)} – {formatClockTime(cell.punches.rawCheckOutAt)}
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Net / Gross / Expected</div>
                      <div className="font-medium text-foreground">
                        {formatMinutesShort(cell?.hours.workMinutes)} / {formatMinutesShort(cell?.hours.grossMinutes)} /{' '}
                        {formatMinutesShort(cell?.hours.expectedMinutes)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Paid / Unpaid Breaks</div>
                      <div className="font-medium text-foreground">
                        {cell?.hours.paidBreakMinutes ?? 0}m paid · {cell?.hours.unpaidBreakMinutes ?? 0}m unpaid
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Late / Early Departure</div>
                      <div className="font-medium text-foreground">
                        {cell?.hours.lateMinutes ?? 0}m late · {cell?.hours.earlyDepartureMinutes ?? 0}m early
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Overtime (Raw / Appr) &amp; UT</div>
                      <div className="font-medium text-foreground">
                        {formatMinutesShort(cell?.hours.rawOvertimeMinutes)} / {formatMinutesShort(cell?.hours.approvedOvertimeMinutes)} · UT{' '}
                        {formatMinutesShort(cell?.hours.undertimeMinutes)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Verification &amp; Risk</div>
                      <div className="font-medium text-foreground">
                        {cell?.verification.status || 'NONE'} (Score {cell?.verification.riskScore ?? 0})
                      </div>
                    </div>
                  </div>

                  {cell?.leave?.hasLeave && (
                    <div className="p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-800 dark:text-sky-200 flex items-center justify-between gap-2">
                      <span>
                        Leave: <strong>{cell.leave.leaveType}</strong> ({cell.leave.durationMode} · {cell.leave.status})
                      </span>
                      <span className="tabular-nums">{cell.leave.isPaid ? 'Paid' : 'Unpaid'}</span>
                    </div>
                  )}

                  {detail.contextualActions?.canApproveRecord && (
                    <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Record awaiting manager approval</span>
                      <Button type="button" size="sm" onClick={handleApprove} loading={actionBusy}>
                        <Check className="w-3.5 h-3.5" />
                        Approve record
                      </Button>
                    </div>
                  )}

                  {detail.contextualActions?.canResolveDiscrepancy && detail.openDiscrepancy && (
                    <div className="pt-2 border-t border-border space-y-2">
                      <div className="flex items-center gap-1.5 text-destructive font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Open Discrepancy: {detail.openDiscrepancy.code || 'OPEN'}
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={discNote}
                          onChange={(e) => setDiscNote(e.target.value)}
                          placeholder="Resolution audit note..."
                          className="flex-1 h-8 px-2.5 bg-background border border-border rounded-lg"
                        />
                        <Button type="button" size="sm" onClick={() => handleResolveDiscrepancy('RESOLVED')} loading={actionBusy}>
                          Resolve
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => handleResolveDiscrepancy('WAIVED')} loading={actionBusy}>
                          Waive
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Sessions (Work & Breaks) */}
                <div className="space-y-2">
                  <h4 className="font-semibold text-foreground flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-muted-foreground" /> Work &amp; Break Sessions
                  </h4>
                  {!(detail.record?.sessions?.length > 0) ? (
                    <div className="p-3 rounded-lg border border-dashed border-border text-muted-foreground">
                      No sessions recorded on {detail.dateKey}.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {detail.record.sessions.map((s: any) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-border bg-surface"
                        >
                          <div className="flex items-center gap-2">
                            {s.sessionType === 'BREAK' ? (
                              <Coffee className="w-3.5 h-3.5 text-amber-600" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 text-emerald-600" />
                            )}
                            <span className="font-medium text-foreground">
                              {s.sessionType} {s.breakCategory ? `(${s.breakCategory})` : ''}
                            </span>
                            <Badge variant="outline">{s.workMode}</Badge>
                            {s.isPaidBreak !== undefined && s.sessionType === 'BREAK' && (
                              <Badge variant="secondary">{s.isPaidBreak ? 'Paid' : 'Unpaid'}</Badge>
                            )}
                          </div>
                          <div className="tabular-nums text-muted-foreground">
                            {formatClockTime(s.startedAt)} – {s.endedAt ? formatClockTime(s.endedAt) : 'Active'}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Correction & Approval History */}
                {detail.workforceRequests?.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="font-semibold text-foreground flex items-center gap-1.5">
                      <FileEdit className="w-3.5 h-3.5 text-muted-foreground" /> Correction &amp; Workforce Requests
                    </h4>
                    <div className="space-y-1">
                      {detail.workforceRequests.slice(0, 5).map((req: any) => (
                        <div key={req.id} className="p-2 rounded-lg border border-border bg-surface flex items-center justify-between gap-2">
                          <div className="truncate">
                            <span className="font-medium text-foreground">{req.title || req.requestType}</span>
                            {req.reason && <span className="text-muted-foreground ml-1.5">· {req.reason}</span>}
                          </div>
                          <Badge variant={req.status === 'APPROVED' ? 'success' : req.status === 'REJECTED' ? 'destructive' : 'outline'}>
                            {req.status}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Raw Punch Trail & Coordinate Redaction */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-foreground flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-muted-foreground" /> Verification &amp; Punch Trail
                    </h4>
                    {!detail.canViewRawCoordinates && (
                      <span className="text-[11px] text-muted-foreground">Coordinates privacy-masked</span>
                    )}
                  </div>
                  {detail.punchEvents.length === 0 ? (
                    <div className="p-3 rounded-lg border border-dashed border-border text-muted-foreground">
                      No raw punch events recorded for this date.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {detail.punchEvents.map((p: any) => (
                        <div key={p.id} className="p-2.5 rounded-lg border border-border bg-surface space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-foreground">
                              {p.eventType} · {p.method}
                            </span>
                            <span className="tabular-nums text-muted-foreground">
                              {new Date(p.occurredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            {p.locationData?.placeName && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3" /> {p.locationData.placeName}
                              </span>
                            )}
                            {p.geofenceStatus && <span>Geofence: {p.geofenceStatus}</span>}
                            {p.deviceTrustStatus && <span>Device: {p.deviceTrustStatus}</span>}
                            {p.networkStatus && <span>Network: {p.networkStatus}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Trusted Devices & 14-Day History */}
                {detail.trustedDevices.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="font-semibold text-foreground flex items-center gap-1.5">
                      <Laptop className="w-3.5 h-3.5 text-muted-foreground" /> Registered Devices
                    </h4>
                    <div className="flex flex-wrap gap-1.5">
                      {detail.trustedDevices.map((d: any) => (
                        <Badge key={d.id} variant={d.status === 'TRUSTED' ? 'success' : 'outline'} className="gap-1">
                          <ShieldCheck className="w-3 h-3" />
                          {d.deviceLabel || d.platform} ({d.status})
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {detail.recentHistory.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="font-semibold text-foreground flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-muted-foreground" /> Recent 14-Day History
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {detail.recentHistory.map((h) => (
                        <div key={h.id} className="p-2 rounded-lg border border-border bg-surface tabular-nums">
                          <div className="font-medium text-foreground">{h.dateKey}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {h.status} · {Math.round((h.workMinutes / 60) * 10) / 10}h
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="pt-2 border-t border-border flex items-center justify-between text-[11px]">
              <Link href="/attendance/calendar" className="text-primary hover:underline">
                Open Full Attendance Calendar
              </Link>
              <div className="flex items-center gap-3">
                <Link href="/attendance/settings" className="text-primary hover:underline">
                  Policy rules
                </Link>
                <Link href="/hrms/shifts" className="text-primary hover:underline">
                  Shift roster
                </Link>
              </div>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
