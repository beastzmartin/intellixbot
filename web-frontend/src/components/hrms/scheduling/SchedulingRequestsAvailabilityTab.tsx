'use client';

import React, { useEffect, useState } from 'react';
import { Check, Plus, RefreshCw, X } from 'lucide-react';
import { hrmsApi } from '@/lib/api/hrms.api';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

const WEEKDAYS = [
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' },
  { id: 6, label: 'Sat' },
  { id: 7, label: 'Sun' },
];

export interface SchedulingRequestsAvailabilityTabProps {
  workspaceId: string;
  requests: any[];
  shifts: any[];
  employees: any[];
  myAvailability: any | null;
  teamAvailability: any[];
  canApprove: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function SchedulingRequestsAvailabilityTab({
  workspaceId,
  requests,
  shifts,
  employees,
  myAvailability,
  teamAvailability,
  canApprove,
  onRefresh,
  onNotify,
}: SchedulingRequestsAvailabilityTabProps) {
  const [reqOpen, setReqOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reqForm, setReqForm] = useState({
    requestType: 'SHIFT_EXCHANGE',
    targetDate: new Date().toISOString().slice(0, 10),
    targetEmployeeId: '',
    shiftId: '',
    workMode: 'ON_SITE',
    reason: '',
  });

  const [availForm, setAvailForm] = useState({
    preferredShiftIds: (myAvailability?.preferredShiftIds || []) as string[],
    availableDays: (myAvailability?.availableDays || [1, 2, 3, 4, 5]) as number[],
    unavailableDays: (myAvailability?.unavailableDays || []) as number[],
    preferredOffDays: (myAvailability?.preferredOffDays || [6, 7]) as number[],
    overtimeOptIn: Boolean(myAvailability?.overtimeOptIn),
    notes: myAvailability?.notes || '',
  });

  useEffect(() => {
    if (!myAvailability) return;
    setAvailForm({
      preferredShiftIds: Array.isArray(myAvailability.preferredShiftIds) ? myAvailability.preferredShiftIds : [],
      availableDays: Array.isArray(myAvailability.availableDays) ? myAvailability.availableDays : [1, 2, 3, 4, 5],
      unavailableDays: Array.isArray(myAvailability.unavailableDays) ? myAvailability.unavailableDays : [],
      preferredOffDays: Array.isArray(myAvailability.preferredOffDays) ? myAvailability.preferredOffDays : [6, 7],
      overtimeOptIn: Boolean(myAvailability.overtimeOptIn),
      notes: myAvailability.notes || '',
    });
  }, [myAvailability]);

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await hrmsApi.createWorkforceRequest(workspaceId, {
        requestType: reqForm.requestType,
        targetDate: reqForm.targetDate,
        targetEmployeeId: reqForm.targetEmployeeId || undefined,
        shiftId: reqForm.shiftId || undefined,
        workMode: reqForm.workMode,
        reason: reqForm.reason,
      });
      setReqOpen(false);
      onNotify('success', 'Workforce request submitted.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not submit request');
    } finally {
      setSaving(false);
    }
  };

  const saveAvailability = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await hrmsApi.saveMyAvailability(workspaceId, availForm);
      onNotify('success', 'Availability & shift preferences updated.');
      await onRefresh();
    } catch (err: any) {
      onNotify('error', err?.message || 'Could not save preferences');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Workforce & Swap Requests */}
      <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Shift Swaps, Replacements, Open Claims &amp; Schedule Requests</h3>
            <p className="text-xs text-muted-foreground">Supports peer acknowledgment before manager approval, conflict checks, and atomic swaps.</p>
          </div>
          <Button size="sm" onClick={() => setReqOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> New Request
          </Button>
        </div>

        <div className="space-y-2">
          {requests.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background p-3 text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-foreground">
                  {r.title}{' '}
                  <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">{r.requestType.replace(/_/g, ' ')}</span>
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {r.employee?.fullName}
                  {r.targetEmployee ? ` ↔ ${r.targetEmployee.fullName}` : ''}
                  {r.targetDate ? ` · ${String(r.targetDate).slice(0, 10)}` : ''}
                  {r.peerStatus && r.peerStatus !== 'NOT_REQUIRED' ? ` · Peer: ${r.peerStatus}` : ''}
                  {r.reason ? ` · "${r.reason}"` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">{r.status}</span>
                {r.status === 'PENDING' && r.peerStatus === 'PENDING' && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await hrmsApi.peerRespondWorkforceRequest(workspaceId, r.id, 'ACCEPT');
                          await onRefresh();
                        } catch (err: any) {
                          onNotify('error', err?.message || 'Peer accept failed');
                        }
                      }}
                    >
                      Peer Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await hrmsApi.peerRespondWorkforceRequest(workspaceId, r.id, 'DECLINE');
                          await onRefresh();
                        } catch (err: any) {
                          onNotify('error', err?.message || 'Peer decline failed');
                        }
                      }}
                    >
                      Peer Decline
                    </Button>
                  </>
                )}
                {r.status === 'PENDING' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await hrmsApi.withdrawWorkforceRequest(workspaceId, r.id, 'Withdrawn').catch(() => null);
                      await onRefresh();
                    }}
                    className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    Withdraw
                  </button>
                )}
                {canApprove && r.status === 'PENDING' && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await hrmsApi.approveWorkforceRequest(workspaceId, r.id);
                          onNotify('success', 'Request approved & roster synchronized.');
                          await onRefresh();
                        } catch (err: any) {
                          onNotify('error', err?.message || 'Approval blocked');
                        }
                      }}
                    >
                      <Check className="h-3 w-3" /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await hrmsApi.rejectWorkforceRequest(workspaceId, r.id);
                        await onRefresh();
                      }}
                    >
                      <X className="h-3 w-3" /> Reject
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
          {requests.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">No schedule or workforce requests yet.</p>}
        </div>
      </div>

      {/* My Availability & Preferences */}
      <form onSubmit={saveAvailability} className="space-y-4 rounded-xl border border-border bg-surface p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">My Availability &amp; Shift Preferences</h3>
            <p className="text-xs text-muted-foreground">Soft hints displayed to planners and used to score candidate suggestions cleanly.</p>
          </div>
          <Button type="submit" size="sm" loading={saving}>
            Save Preferences
          </Button>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <p className="mb-1.5 font-medium text-foreground">Preferred shifts</p>
            <div className="space-y-1">
              {shifts.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={availForm.preferredShiftIds.includes(s.id)}
                    onChange={(e) =>
                      setAvailForm((p) => ({
                        ...p,
                        preferredShiftIds: e.target.checked
                          ? [...p.preferredShiftIds, s.id]
                          : p.preferredShiftIds.filter((x) => x !== s.id),
                      }))
                    }
                  />
                  <span>
                    {s.name} ({s.startTime}–{s.endTime})
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 font-medium text-foreground">Available weekdays</p>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((d) => (
                <label key={d.id} className="flex items-center gap-1 rounded border border-border bg-background px-2 py-1">
                  <input
                    type="checkbox"
                    checked={availForm.availableDays.includes(d.id)}
                    onChange={(e) =>
                      setAvailForm((p) => ({
                        ...p,
                        availableDays: e.target.checked
                          ? [...p.availableDays, d.id]
                          : p.availableDays.filter((x) => x !== d.id),
                      }))
                    }
                  />
                  {d.label}
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <label className="flex items-center gap-2 font-medium text-foreground">
              <input
                type="checkbox"
                checked={availForm.overtimeOptIn}
                onChange={(e) => setAvailForm((p) => ({ ...p, overtimeOptIn: e.target.checked }))}
              />
              Opt in for overtime &amp; open shift callouts
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-foreground">Availability notes</span>
              <input
                value={availForm.notes}
                onChange={(e) => setAvailForm((p) => ({ ...p, notes: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>
        </div>

        {teamAvailability.length > 0 && (
          <div className="border-t border-border pt-3">
            <p className="mb-2 font-medium text-foreground">Team Availability Snapshot ({teamAvailability.length})</p>
            <div className="flex flex-wrap gap-2">
              {teamAvailability.slice(0, 12).map((ta: any) => (
                <span key={ta.id} className="rounded border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground">
                  <strong className="text-foreground">{ta.employee?.fullName}</strong> · Avail {ta.availableDays?.length || 0}d {ta.overtimeOptIn ? '· OT Opt-in' : ''}
                </span>
              ))}
            </div>
          </div>
        )}
      </form>

      {/* New Request Dialog */}
      <Dialog open={reqOpen} onOpenChange={setReqOpen} title="Submit Schedule / Shift Request">
        <form onSubmit={submitRequest} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium">Request Type</span>
              <select
                value={reqForm.requestType}
                onChange={(e) => setReqForm((p) => ({ ...p, requestType: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="SHIFT_EXCHANGE">Shift Swap (Exchange)</option>
                <option value="SHIFT_REPLACEMENT">Shift Replacement</option>
                <option value="SHIFT_CHANGE">Shift Change</option>
                <option value="EMERGENCY_SHIFT_CHANGE">Emergency Shift Change</option>
                <option value="WORK_FROM_HOME">Remote / WFH</option>
                <option value="ON_DUTY">On Duty</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium">Target Date</span>
              <input
                type="date"
                required
                value={reqForm.targetDate}
                onChange={(e) => setReqForm((p) => ({ ...p, targetDate: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              />
            </label>
          </div>
          {['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(reqForm.requestType) && (
            <label className="block space-y-1">
              <span className="font-medium">Peer Employee</span>
              <select
                required={reqForm.requestType === 'SHIFT_EXCHANGE'}
                value={reqForm.targetEmployeeId}
                onChange={(e) => setReqForm((p) => ({ ...p, targetEmployeeId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="">Select peer...</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} ({e.employeeCode})
                  </option>
                ))}
              </select>
            </label>
          )}
          {['SHIFT_CHANGE', 'EMERGENCY_SHIFT_CHANGE'].includes(reqForm.requestType) && (
            <label className="block space-y-1">
              <span className="font-medium">Requested Shift</span>
              <select
                required
                value={reqForm.shiftId}
                onChange={(e) => setReqForm((p) => ({ ...p, shiftId: e.target.value }))}
                className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
              >
                <option value="">Select shift...</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block space-y-1">
            <span className="font-medium">Reason</span>
            <input
              required
              value={reqForm.reason}
              onChange={(e) => setReqForm((p) => ({ ...p, reason: e.target.value }))}
              className="h-8 w-full rounded border border-border bg-background px-2 text-foreground"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setReqOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Submit Request
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
