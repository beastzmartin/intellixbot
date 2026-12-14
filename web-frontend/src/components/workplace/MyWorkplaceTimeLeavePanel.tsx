'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarClock, CalendarDays, CalendarOff, Clock, Plus } from 'lucide-react';
import { myWorkplaceApi } from '@/lib/api/my-workplace.api';
import { Button } from '@/components/ui/Button';

export function MyWorkplaceTimeLeavePanel({
  workspaceId,
  section,
  canApplyLeave,
  canSubmitCorrection,
}: {
  workspaceId: string;
  section: 'attendance' | 'shifts' | 'leave' | 'holidays';
  canApplyLeave: boolean;
  canSubmitCorrection: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Correction form
  const [corrDate, setCorrDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [corrReason, setCorrReason] = useState('');

  // Leave form
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [leaveCode, setLeaveCode] = useState('CASUAL');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveReason, setLeaveReason] = useState('');
  const [isHalfDay, setIsHalfDay] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (section === 'attendance') setData(await myWorkplaceApi.getAttendance(workspaceId));
      else if (section === 'shifts') setData(await myWorkplaceApi.getShifts(workspaceId));
      else if (section === 'leave') {
        const res = await myWorkplaceApi.getLeave(workspaceId);
        setData(res);
        if (res.mode === 'HRMS_LEAVE' && res.leaveTypes?.[0]?.id && !leaveTypeId) {
          setLeaveTypeId(res.leaveTypes[0].id);
        }
      } else setData(await myWorkplaceApi.getHolidays(workspaceId));
    } catch (e: any) {
      setError(e?.message || `Unable to load ${section} details.`);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, section, leaveTypeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrReason.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await myWorkplaceApi.submitAttendanceCorrection(workspaceId, {
        targetDate: corrDate,
        reason: corrReason.trim(),
      });
      setCorrReason('');
      setNotice('Attendance regularization request submitted.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit correction.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await myWorkplaceApi.applyLeave(workspaceId, {
        ...(data?.mode === 'HRMS_LEAVE' && leaveTypeId ? { leaveTypeId } : { leaveType: leaveCode }),
        startDate,
        endDate,
        durationMode: isHalfDay ? 'HALF_DAY' : 'FULL_DAY',
        isHalfDay,
        halfDaySlot: isHalfDay ? 'FIRST_HALF' : undefined,
        reason: leaveReason.trim() || undefined,
      });
      setLeaveReason('');
      setNotice('Leave application submitted.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit leave request.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelLeave = async (id: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await myWorkplaceApi.cancelLeave(workspaceId, id, 'Cancelled in My Workplace');
      setNotice('Leave application cancelled.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to cancel leave request.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading...</div>;
  }

  return (
    <div className="space-y-5">
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-600">
          {error}
        </div>
      )}

      {section === 'attendance' && (
        <>
          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" />
                My Attendance
              </h3>
              <Link href="/attendance" className="text-xs font-medium text-primary hover:underline">
                Open Check-In Terminal
              </Link>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded-xl border border-border bg-background p-3">
                <div className="text-muted-foreground">Today&apos;s Status</div>
                <div className="mt-1 font-semibold text-foreground">{data?.todayRecord?.status || 'Not punched yet'}</div>
              </div>
              <div className="rounded-xl border border-border bg-background p-3">
                <div className="text-muted-foreground">Work Hours Hint</div>
                <div className="mt-1 font-semibold text-foreground">
                  {data?.scheduleHint?.workStartTime} — {data?.scheduleHint?.workEndTime}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-background p-3">
                <div className="text-muted-foreground">Recent Logs</div>
                <div className="mt-1 font-semibold text-foreground">{data?.recentRecords?.length || 0} recorded days</div>
              </div>
            </div>
          </section>

          {canSubmitCorrection && (
            <form onSubmit={handleSubmitCorrection} className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <h4 className="text-xs font-semibold text-foreground">Request Attendance Regularization</h4>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="mw-att-date" className="block text-xs font-medium text-foreground">Date</label>
                  <input
                    id="mw-att-date"
                    type="date"
                    value={corrDate}
                    onChange={(e) => setCorrDate(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="mw-att-reason" className="block text-xs font-medium text-foreground">Reason</label>
                  <input
                    id="mw-att-reason"
                    value={corrReason}
                    onChange={(e) => setCorrReason(e.target.value)}
                    placeholder="Missed punch / outdoor work justification"
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={busy}>Submit Correction</Button>
              </div>
            </form>
          )}

          <section className="rounded-2xl border border-border bg-card p-5">
            <h4 className="text-xs font-semibold text-muted-foreground mb-3">Recent Attendance History</h4>
            {!data?.recentRecords?.length ? (
              <p className="text-xs text-muted-foreground">No attendance records in the last 30 days.</p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {data.recentRecords.slice(0, 15).map((r: any) => (
                  <div key={r.id} className="flex items-center justify-between py-2">
                    <div>
                      <span className="font-medium text-foreground">{String(r.date).slice(0, 10)}</span>
                      <span className="ml-2 text-muted-foreground">{r.workMode || 'ON_SITE'}</span>
                    </div>
                    <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium">{r.status}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {section === 'shifts' && (
        <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-primary" />
            My Shifts & Published Personal Schedule
          </h3>
          {Array.isArray(data?.assignments) && data.assignments.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {data.assignments.map((a: any) => (
                <div key={a.id} className="rounded-xl border border-border bg-background p-3 text-xs">
                  <div className="font-semibold text-foreground">{a.shift?.name}</div>
                  <div className="mt-1 text-muted-foreground">
                    {a.shift?.startTime} — {a.shift?.endTime} ({a.shift?.shiftType})
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">Upcoming Published Schedule</h4>
            {!data?.rosterEntries?.length ? (
              <p className="text-xs text-muted-foreground">No published shift entries assigned to your schedule.</p>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border text-xs">
                {data.rosterEntries.map((entry: any) => (
                  <div key={entry.id} className="flex items-center justify-between px-3 py-2">
                    <div>
                      <span className="font-medium text-foreground">{String(entry.date).slice(0, 10)}</span>
                      <span className="ml-2 text-muted-foreground">
                        {entry.shift ? `${entry.shift.name} (${entry.shift.startTime}-${entry.shift.endTime})` : entry.status}
                      </span>
                    </div>
                    <span className="rounded bg-muted px-2 py-0.5 text-[11px]">{entry.workMode}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {section === 'holidays' && (
        <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-primary" />
            Company Holiday Calendar
          </h3>
          {!data?.holidays?.length ? (
            <p className="text-xs text-muted-foreground">
              No holiday dates published yet. Standard weekly off-days apply.
            </p>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border text-xs">
              {data.holidays.map((h: any) => (
                <div key={h.id} className="flex items-center justify-between px-3 py-2.5">
                  <div>
                    <div className="font-semibold text-foreground">{h.name}</div>
                    <div className="text-muted-foreground">{h.calendarName} · {h.holidayType}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-medium text-foreground">{String(h.date).slice(0, 10)}</div>
                    {h.isOptional && <span className="text-[11px] text-amber-600">Optional</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {section === 'leave' && (
        <>
          {Array.isArray(data?.balances) && data.balances.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {data.balances.map((b: any) => (
                <div key={b.id} className="rounded-2xl border border-border bg-card p-4 text-xs">
                  <div className="font-semibold text-foreground">{b.leaveType?.name || 'Leave'}</div>
                  <div className="mt-2 text-xl font-bold text-primary">{Number(b.available || 0).toFixed(1)}d</div>
                  <div className="mt-1 text-muted-foreground">
                    Used {Number(b.used || 0).toFixed(1)} · Pending {Number(b.pending || 0).toFixed(1)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {canApplyLeave && (
            <form onSubmit={handleApplyLeave} className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" />
                Apply for Leave
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="mw-leave-type" className="block text-xs font-medium text-foreground">Leave Type</label>
                  {data?.mode === 'HRMS_LEAVE' ? (
                    <select
                      id="mw-leave-type"
                      value={leaveTypeId}
                      onChange={(e) => setLeaveTypeId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                    >
                      {(data?.leaveTypes || []).map((lt: any) => (
                        <option key={lt.id} value={lt.id}>{lt.name}</option>
                      ))}
                    </select>
                  ) : (
                    <select
                      id="mw-leave-type"
                      value={leaveCode}
                      onChange={(e) => setLeaveCode(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                    >
                      <option value="CASUAL">Casual Leave</option>
                      <option value="SICK">Sick Leave</option>
                      <option value="EARNED">Earned Leave</option>
                      <option value="UNPAID">Unpaid Leave</option>
                    </select>
                  )}
                </div>
                <div>
                  <label htmlFor="mw-leave-start" className="block text-xs font-medium text-foreground">Start Date</label>
                  <input
                    id="mw-leave-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="mw-leave-end" className="block text-xs font-medium text-foreground">End Date</label>
                  <input
                    id="mw-leave-end"
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isHalfDay}
                      onChange={(e) => setIsHalfDay(e.target.checked)}
                    />
                    <span>Request half-day (first half)</span>
                  </label>
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="mw-leave-reason" className="block text-xs font-medium text-foreground">Reason</label>
                  <input
                    id="mw-leave-reason"
                    value={leaveReason}
                    onChange={(e) => setLeaveReason(e.target.value)}
                    required
                    placeholder="Reason for leave"
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={busy}>Submit Leave Application</Button>
              </div>
            </form>
          )}

          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h4 className="text-xs font-semibold text-muted-foreground flex items-center gap-2">
              <CalendarOff className="h-3.5 w-3.5" />
              My Leave Applications
            </h4>
            {!data?.requests?.length ? (
              <p className="text-xs text-muted-foreground">No leave applications submitted.</p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {data.requests.map((l: any) => (
                  <div key={l.id} className="flex items-center justify-between py-2.5 gap-3">
                    <div>
                      <div className="font-semibold text-foreground">
                        {l.leaveType} · {String(l.startDate).slice(0, 10)} → {String(l.endDate).slice(0, 10)}
                      </div>
                      {l.reason && <div className="text-muted-foreground">{l.reason}</div>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium">{l.status}</span>
                      {['PENDING', 'APPROVED'].includes(l.status) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void handleCancelLeave(l.id)}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
