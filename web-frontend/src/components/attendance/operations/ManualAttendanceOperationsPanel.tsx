'use client';

import React, { useState } from 'react';
import { Plus, Trash2, Eye, Check, Shield } from 'lucide-react';
import {
  hrApi,
  type EmployeeProfile,
  type ManualAttendancePreviewResponse,
} from '@/lib/api/hr.api';
import { TIMEZONE_NOT_LOADED, useAttendanceTimezone } from '@/lib/attendance/useAttendanceTimezone';
import { wallTimeToUtcIso } from '@/lib/attendance/wallTime';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { BeforeAfterComparisonCard } from './BeforeAfterComparisonCard';

interface SegmentRow {
  sessionType: 'WORK' | 'BREAK' | 'REMOTE' | 'FIELD';
  startTime: string;
  endTime: string;
  isPaidBreak: boolean;
  breakCategory: string;
}

export interface ManualAttendanceOperationsPanelProps {
  workspaceId: string;
  employees: EmployeeProfile[];
  canEdit: boolean;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

export function ManualAttendanceOperationsPanel({
  workspaceId,
  employees,
  canEdit,
  onSuccess,
  onError,
}: ManualAttendanceOperationsPanelProps) {
  const [employeeId, setEmployeeId] = useState(employees[0]?.id || '');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState('PRESENT');
  const [workMode, setWorkMode] = useState('ON_SITE');
  const [notes, setNotes] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [submitForApproval, setSubmitForApproval] = useState(false);
  const [allowRetroAdjustment, setAllowRetroAdjustment] = useState(false);
  const [segments, setSegments] = useState<SegmentRow[]>([
    { sessionType: 'WORK', startTime: '09:00', endTime: '13:00', isPaidBreak: false, breakCategory: '' },
    { sessionType: 'BREAK', startTime: '13:00', endTime: '14:00', isPaidBreak: false, breakCategory: 'LUNCH' },
    { sessionType: 'WORK', startTime: '14:00', endTime: '18:00', isPaidBreak: false, breakCategory: '' },
  ]);

  const [previewData, setPreviewData] = useState<ManualAttendancePreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const selectedEmpId = employeeId || employees[0]?.id || '';

  const timezone = useAttendanceTimezone(workspaceId);

  const buildPayload = () => {
    if (!timezone) throw new Error(TIMEZONE_NOT_LOADED);
    // Each time follows the one before it, so a night shift moves to the next day by itself
    let previous: string | undefined;
    const at = (hhmm: string) => {
      const iso = wallTimeToUtcIso(date, hhmm, timezone, previous ? new Date(Date.parse(previous) - 1).toISOString() : undefined);
      if (!iso) throw new Error('Enter every start time as hours and minutes.');
      previous = iso;
      return iso;
    };
    const mappedSessions = segments.map((s) => ({
      sessionType: s.sessionType,
      startedAt: at(s.startTime),
      endedAt: s.endTime ? at(s.endTime) : null,
      isPaidBreak: s.sessionType === 'BREAK' ? s.isPaidBreak : false,
      breakCategory: s.sessionType === 'BREAK' ? s.breakCategory || 'REST' : undefined,
      workMode,
    }));
    const workSegs = mappedSessions.filter((s) => s.sessionType !== 'BREAK');
    const checkInAt = workSegs[0]?.startedAt;
    const checkOutAt = workSegs[workSegs.length - 1]?.endedAt || undefined;

    return {
      employeeId: selectedEmpId,
      date,
      status,
      workMode,
      checkInAt,
      checkOutAt,
      sessions: mappedSessions,
      notes: notes.trim() || undefined,
      submitForApproval,
      allowRetroAdjustment,
      evidenceUrls: evidenceUrl.trim() ? [evidenceUrl.trim()] : [],
    };
  };

  const handlePreview = async () => {
    if (!selectedEmpId) {
      onError('Select an employee before previewing.');
      return;
    }
    setLoadingPreview(true);
    try {
      const res = await hrApi.previewManualAttendanceV3(workspaceId, buildPayload());
      setPreviewData(res);
    } catch (err: any) {
      onError(err?.message || 'Unable to compute preview.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmpId) {
      onError('Select an employee first.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await hrApi.submitManualAttendanceV3(workspaceId, buildPayload());
      if (res.status === 'PENDING_APPROVAL') {
        onSuccess('Manual attendance adjustment submitted into the maker-checker approval queue.');
      } else {
        onSuccess('Manual attendance adjustment applied and recorded in the adjustment ledger.');
      }
      setPreviewData(null);
    } catch (err: any) {
      onError(err?.message || 'Failed to save manual attendance adjustment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      <Card className="xl:col-span-7">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Manual Attendance Entry & Sessions</CardTitle>
              <CardDescription>
                Author multi-segment work and break windows. Live calculations preserve raw punches and respect maker-checker rules.
              </CardDescription>
            </div>
            <Badge variant="outline">v3 Authoritative</Badge>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="man-emp" className="block font-medium mb-1">Employee</label>
                <select
                  id="man-emp"
                  value={selectedEmpId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
                >
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode}){!emp.userId ? ' — No App Account' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="man-date" className="block font-medium mb-1">Date (UTC Operational)</label>
                <Input id="man-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </div>
              <div>
                <label htmlFor="man-status" className="block font-medium mb-1">Target Status</label>
                <select
                  id="man-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="PRESENT">Present</option>
                  <option value="LATE">Late</option>
                  <option value="HALF_DAY">Half Day</option>
                  <option value="ABSENT">Absent</option>
                  <option value="REMOTE">Remote / WFH</option>
                  <option value="ON_DUTY">On Duty</option>
                  <option value="ON_LEAVE">On Leave</option>
                  <option value="HOLIDAY">Holiday</option>
                  <option value="WEEKLY_OFF">Weekly Off</option>
                </select>
              </div>
              <div>
                <label htmlFor="man-mode" className="block font-medium mb-1">Work Mode</label>
                <select
                  id="man-mode"
                  value={workMode}
                  onChange={(e) => setWorkMode(e.target.value)}
                  className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="ON_SITE">On Site</option>
                  <option value="REMOTE">Remote</option>
                  <option value="HYBRID">Hybrid</option>
                  <option value="FIELD">Field</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">Work &amp; Break Segments</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setSegments((prev) => [
                      ...prev,
                      { sessionType: 'WORK', startTime: '14:00', endTime: '18:00', isPaidBreak: false, breakCategory: '' },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Add Segment
                </Button>
              </div>
              <div className="space-y-2">
                {segments.map((seg, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-md border border-border p-2 bg-muted/10 text-xs"
                  >
                    <select
                      aria-label={`Segment ${idx + 1} type`}
                      value={seg.sessionType}
                      onChange={(e) =>
                        setSegments((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, sessionType: e.target.value as any } : x)),
                        )
                      }
                      className="sm:col-span-3 h-8 rounded border border-input bg-background px-2 text-xs"
                    >
                      <option value="WORK">Work Session</option>
                      <option value="BREAK">Break</option>
                      <option value="REMOTE">Remote Segment</option>
                      <option value="FIELD">Field Segment</option>
                    </select>
                    <Input
                      aria-label={`Segment ${idx + 1} start`}
                      type="time"
                      className="sm:col-span-3 h-8"
                      value={seg.startTime}
                      onChange={(e) =>
                        setSegments((prev) => prev.map((x, i) => (i === idx ? { ...x, startTime: e.target.value } : x)))
                      }
                    />
                    <Input
                      aria-label={`Segment ${idx + 1} end`}
                      type="time"
                      className="sm:col-span-3 h-8"
                      value={seg.endTime}
                      onChange={(e) =>
                        setSegments((prev) => prev.map((x, i) => (i === idx ? { ...x, endTime: e.target.value } : x)))
                      }
                    />
                    {seg.sessionType === 'BREAK' ? (
                      <label className="sm:col-span-2 inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={seg.isPaidBreak}
                          onChange={(e) =>
                            setSegments((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, isPaidBreak: e.target.checked } : x)),
                            )
                          }
                        />
                        <span>Paid</span>
                      </label>
                    ) : (
                      <span className="sm:col-span-2 text-muted-foreground">Regular</span>
                    )}
                    <div className="sm:col-span-1 flex justify-end">
                      {segments.length > 1 && (
                        <button
                          type="button"
                          aria-label="Remove segment"
                          onClick={() => setSegments((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="man-notes" className="block font-medium mb-1">Audit Reason / Notes</label>
                <Input
                  id="man-notes"
                  placeholder="Describe adjustment justification..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="man-proof" className="block font-medium mb-1">Supporting Evidence URL (Optional)</label>
                <Input
                  id="man-proof"
                  placeholder="https://..."
                  value={evidenceUrl}
                  onChange={(e) => setEvidenceUrl(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-5 text-xs pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={submitForApproval}
                  onChange={(e) => setSubmitForApproval(e.target.checked)}
                />
                <span>Ask for a review even if the policy does not require one</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowRetroAdjustment}
                  onChange={(e) => setAllowRetroAdjustment(e.target.checked)}
                />
                <span>Allow Retro Adjustment if Period Locked</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <Button type="button" variant="outline" onClick={handlePreview} disabled={loadingPreview || !selectedEmpId}>
                <Eye className="h-4 w-4 mr-1.5" />
                {loadingPreview ? 'Simulating...' : 'Preview Calculation & Policy'}
              </Button>
              {canEdit && (
                <Button type="submit" disabled={submitting || !selectedEmpId}>
                  {submitForApproval ? <Shield className="h-4 w-4 mr-1.5" /> : <Check className="h-4 w-4 mr-1.5" />}
                  {submitting
                    ? 'Saving...'
                    : submitForApproval || previewData?.makerChecker?.requiresApproval
                      ? 'Submit for Approval'
                      : 'Apply Adjustment'}
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="xl:col-span-5">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Before &amp; After Simulation</CardTitle>
          <CardDescription>
            Side-effect-free calculation preview showing hour deltas, payable units, and maker-checker requirements.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BeforeAfterComparisonCard
            before={previewData?.preview.diff.before}
            after={previewData?.preview.diff.after}
            deltas={previewData?.preview.diff.deltas}
            period={previewData?.preview.period}
            makerChecker={previewData?.makerChecker}
          />
        </CardContent>
      </Card>
    </div>
  );
}
