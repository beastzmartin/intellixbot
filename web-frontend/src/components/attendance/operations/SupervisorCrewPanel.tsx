'use client';

import React, { useEffect, useState } from 'react';
import { Users, Clock, Coffee } from 'lucide-react';
import { hrApi, type SupervisorCrewMember } from '@/lib/api/hr.api';
import { TIMEZONE_NOT_LOADED, useAttendanceTimezone } from '@/lib/attendance/useAttendanceTimezone';
import { wallTimeOf, wallTimeToUtcIso } from '@/lib/attendance/wallTime';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';

export interface SupervisorCrewPanelProps {
  workspaceId: string;
  canEdit: boolean;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export function SupervisorCrewPanel({ workspaceId, canEdit, onSuccess, onError }: SupervisorCrewPanelProps) {
  const timezone = useAttendanceTimezone(workspaceId);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [crew, setCrew] = useState<SupervisorCrewMember[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [action, setAction] = useState<'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END' | 'MARK_STATUS'>('CHECK_IN');
  const [time, setTime] = useState('09:00');
  const [workMode, setWorkMode] = useState('FIELD');
  const [status, setStatus] = useState('PRESENT');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadRoster = async () => {
    setLoading(true);
    try {
      const res = await hrApi.getSupervisorRoster(workspaceId, { date });
      setCrew(res.crew || []);
    } catch (err: any) {
      onError(err?.message || 'Unable to load crew roster.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRoster();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, date]);

  const toggleSelect = (id: string) => {
    setSelectedIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  const handleMark = async () => {
    if (selectedIds.length === 0) {
      onError('Select one or more crew members first.');
      return;
    }
    if (!reason.trim()) {
      onError('Provide a mandatory supervisor attribution reason.');
      return;
    }
    setSubmitting(true);
    try {
      const occurredAt = wallTimeToUtcIso(date, time, timezone);
      if (!occurredAt) {
        onError(timezone ? 'Enter the time as hours and minutes.' : TIMEZONE_NOT_LOADED);
        return;
      }
      const res = await hrApi.markSupervisorCrew(workspaceId, {
        employeeIds: selectedIds,
        date,
        action,
        occurredAt,
        workMode,
        status,
        reason: reason.trim(),
      });
      const rows: Array<{ status: string; employeeCode: string }> = res.results || [];
      const pending = rows.filter((r) => r.status === 'PENDING_APPROVAL').length;
      const skipped = rows.filter((r) => ['LOCKED_SKIPPED', 'NO_ACTIVE_CHECKIN', 'NO_ACTIVE_BREAK', 'BREAK_ALREADY_ACTIVE'].includes(r.status));
      onSuccess(
        [
          `${rows.length - pending - skipped.length} recorded`,
          pending ? `${pending} sent for approval` : null,
          skipped.length ? `${skipped.length} skipped (${skipped.map((r) => r.employeeCode).join(', ')})` : null,
        ]
          .filter(Boolean)
          .join(', ') + '.',
      );
      setSelectedIds([]);
      await loadRoster();
    } catch (err: any) {
      onError(err?.message || 'Failed to record crew attendance.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Users className="h-4 w-4" />
              Supervisor &amp; Crew Attendance Roll Call
            </CardTitle>
            <CardDescription>
              Record batch check-ins, check-outs, and breaks for field teams and accountless workers with supervisor attribution.
            </CardDescription>
          </div>
          <Input type="date" className="w-40 h-9 text-xs" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
          <div>
            <label htmlFor="crew-act" className="block font-medium mb-1">Crew Action</label>
            <select
              id="crew-act"
              value={action}
              onChange={(e) => setAction(e.target.value as any)}
              className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="CHECK_IN">Batch Check-In</option>
              <option value="CHECK_OUT">Batch Check-Out</option>
              <option value="BREAK_START">Start Crew Break</option>
              <option value="BREAK_END">End Crew Break</option>
              <option value="MARK_STATUS">Mark Day Status</option>
            </select>
          </div>
          <div>
            <label htmlFor="crew-time" className="block font-medium mb-1">Timestamp (UTC)</label>
            <Input id="crew-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
          <div>
            <label htmlFor="crew-mode" className="block font-medium mb-1">Work Mode</label>
            <select
              id="crew-mode"
              value={workMode}
              onChange={(e) => setWorkMode(e.target.value)}
              className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="FIELD">Field</option>
              <option value="ON_SITE">On Site</option>
              <option value="REMOTE">Remote</option>
            </select>
          </div>
          {action === 'MARK_STATUS' && (
            <div>
              <label htmlFor="crew-status" className="block font-medium mb-1">Status</label>
              <select
                id="crew-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="PRESENT">Present</option>
                <option value="HALF_DAY">Half Day</option>
                <option value="ABSENT">Absent</option>
                <option value="ON_DUTY">On Duty</option>
              </select>
            </div>
          )}
          <div className={action === 'MARK_STATUS' ? '' : 'md:col-span-2'}>
            <label htmlFor="crew-reason" className="block font-medium mb-1">Supervisor Remark</label>
            <Input
              id="crew-reason"
              placeholder="Site shift start / foreman sign-off..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSelectedIds(selectedIds.length === crew.length ? [] : crew.map((c) => c.id))}
            >
              {selectedIds.length === crew.length ? 'Deselect All' : 'Select All Scoped'}
            </Button>
            <span className="text-muted-foreground">{selectedIds.length} selected</span>
          </div>
          {canEdit && (
            <Button type="button" onClick={handleMark} disabled={submitting || selectedIds.length === 0}>
              {action.includes('BREAK') ? <Coffee className="h-4 w-4 mr-1.5" /> : <Clock className="h-4 w-4 mr-1.5" />}
              {submitting ? 'Recording...' : 'Record Crew Entry'}
            </Button>
          )}
        </div>

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-xs tabular-nums">
            <thead className="bg-muted/40 border-b border-border text-left">
              <tr>
                <th className="py-2 px-3 w-10">Pick</th>
                <th className="py-2 px-3 font-medium">Worker</th>
                <th className="py-2 px-3 font-medium">Account Type</th>
                <th className="py-2 px-3 font-medium">Status</th>
                <th className="py-2 px-3 font-medium">Check-In / Out</th>
                <th className="py-2 px-3 font-medium">Minutes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-muted-foreground">Loading crew roster...</td>
                </tr>
              ) : crew.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-muted-foreground">No crew workers visible in scope.</td>
                </tr>
              ) : (
                crew.map((member) => (
                  <tr key={member.id} className="hover:bg-muted/20">
                    <td className="py-2 px-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${member.fullName}`}
                        checked={selectedIds.includes(member.id)}
                        onChange={() => toggleSelect(member.id)}
                      />
                    </td>
                    <td className="py-2 px-3 font-medium">
                      {member.fullName} <span className="text-muted-foreground">({member.employeeCode})</span>
                    </td>
                    <td className="py-2 px-3">
                      <Badge variant="outline">{member.isAccountless ? 'Accountless' : 'Standard User'}</Badge>
                    </td>
                    <td className="py-2 px-3">
                      {member.attendance ? (
                        <Badge variant="secondary">
                          {member.attendance.status}{member.attendance.onBreak ? ' · ON BREAK' : ''}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">Not logged</span>
                      )}
                    </td>
                    <td className="py-2 px-3">
                      {member.attendance?.checkInAt ? wallTimeOf(member.attendance.checkInAt, timezone) : '--:--'} →{' '}
                      {member.attendance?.checkOutAt ? wallTimeOf(member.attendance.checkOutAt, timezone) : '--:--'}
                    </td>
                    <td className="py-2 px-3">{member.attendance?.workMinutes ?? 0}m</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
