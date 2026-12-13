'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { CalendarOff, Plus, Check, X } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useAuth } from '@/lib/auth/AuthContext';
import { hrApi, LeaveRequestItem } from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';

export default function LeavePage() {
  const { user } = useAuth();
  const { activeWorkspaceId, activeWorkspace, workspaceEpoch, hasPermission } = useWorkspace();
  const [requests, setRequests] = useState<LeaveRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [applyOpen, setApplyOpen] = useState(false);
  const [form, setForm] = useState({
    leaveType: 'CASUAL',
    durationMode: 'FULL_DAY',
    halfDaySlot: 'FIRST_HALF',
    startDate: new Date().toISOString().split('T')[0],
    endDate: new Date().toISOString().split('T')[0],
    reason: '',
  });
  // DEC-337: the HRMS leave link only for people who can open HRMS (not plain members).
  const hasHrms = Boolean(activeWorkspace?.enabledModules?.includes('hrms')) && hasPermission('hrms.view');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canCreate = hasPermission('leave.create');
  const canApprove = hasPermission('leave.approve');
  const canReject = hasPermission('leave.reject');

  const notify = (type: 'success' | 'error', text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 4000);
  };

  const loadRequests = useCallback(async () => {
    if (!activeWorkspaceId) {
      setRequests([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const list = await hrApi.listLeaveRequests(activeWorkspaceId);
      setRequests(list);
    } catch {
      setRequests([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      setSubmitting(true);
      await hrApi.createLeaveRequest(activeWorkspaceId, form);
      setApplyOpen(false);
      await loadRequests();
      notify('success', 'Leave request submitted.');
    } catch (err: any) {
      notify('error', err?.message || 'Failed to submit leave request');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAction = async (id: string, action: 'approve' | 'reject' | 'cancel') => {
    if (!activeWorkspaceId) return;
    try {
      if (action === 'approve') await hrApi.approveLeaveRequest(activeWorkspaceId, id);
      else if (action === 'reject') await hrApi.rejectLeaveRequest(activeWorkspaceId, id);
      else await hrApi.cancelLeaveRequest(activeWorkspaceId, id);
      await loadRequests();
      notify('success', `Leave request ${action}d.`);
    } catch (err: any) {
      notify('error', err?.message || `Failed to ${action} leave request`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
            <CalendarOff className="w-6 h-6 text-primary" />
            <span>Leave Management</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Apply for leave and manage approvals in {activeWorkspace?.name || 'your workspace'}.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {hasHrms && (
            <Link href="/hrms/leave">
              <Button size="sm" variant="outline" className="text-xs">
                Open HRMS Leave & Balances
              </Button>
            </Link>
          )}
          {canCreate && activeWorkspaceId && (
            <Button size="sm" onClick={() => setApplyOpen(true)} className="gap-1.5 text-xs">
              <Plus className="w-4 h-4" />
              <span>Apply for Leave</span>
            </Button>
          )}
        </div>
      </div>

      {msg && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            msg.type === 'success'
              ? 'bg-success/10 border-success/20 text-success'
              : 'bg-destructive/10 border-destructive/20 text-destructive'
          }`}
        >
          {msg.text}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Leave Requests</CardTitle>
          <CardDescription>Scope-filtered according to your workspace role and permissions.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-xs text-muted-foreground">Loading leave requests...</div>
          ) : requests.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">No leave requests found.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-muted-foreground">
                <thead className="bg-muted/50 text-foreground font-semibold border-b border-border uppercase text-[11px]">
                  <tr>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Dates</th>
                    <th className="px-4 py-3">Days</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {requests.map((lr) => (
                    <tr key={lr.id} className="hover:bg-surface-hover">
                      <td className="px-4 py-3">
                        <div className="font-bold text-foreground">
                          {lr.employee?.fullName || lr.user?.displayName || 'Employee'}
                        </div>
                        <div className="text-[11px]">{lr.employee?.employeeCode}</div>
                      </td>
                      <td className="px-4 py-3 font-semibold">{lr.leaveType}</td>
                      <td className="px-4 py-3">
                        {new Date(lr.startDate).toLocaleDateString()} &rarr;{' '}
                        {new Date(lr.endDate).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 font-mono">{lr.totalDays}</td>
                      <td className="px-4 py-3 max-w-xs truncate">{lr.reason || '—'}</td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            lr.status === 'APPROVED'
                              ? 'default'
                              : lr.status === 'REJECTED' || lr.status === 'CANCELLED'
                              ? 'destructive'
                              : 'warning'
                          }
                        >
                          {lr.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {lr.status === 'PENDING' && canApprove && (
                            <Button
                              size="sm"
                              onClick={() => handleAction(lr.id, 'approve')}
                              className="h-7 px-2 text-[11px] gap-1"
                            >
                              <Check className="w-3 h-3" />
                              <span>Approve</span>
                            </Button>
                          )}
                          {lr.status === 'PENDING' && canReject && (
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => handleAction(lr.id, 'reject')}
                              className="h-7 px-2 text-[11px] gap-1"
                            >
                              <X className="w-3 h-3" />
                              <span>Reject</span>
                            </Button>
                          )}
                          {(lr.status === 'PENDING' || lr.status === 'APPROVED') &&
                            (lr.userId === user?.id || hasPermission('leave.manage')) && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleAction(lr.id, 'cancel')}
                                className="h-7 px-2 text-[11px]"
                              >
                                Cancel
                              </Button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        isOpen={applyOpen}
        onClose={() => setApplyOpen(false)}
        title="Apply for Leave"
        description="Submit a leave request for manager review."
      >
        <form onSubmit={handleApply} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Leave Type</label>
              <select
                value={form.leaveType}
                onChange={(e) => setForm({ ...form, leaveType: e.target.value })}
                className="w-full h-9 px-3 text-xs bg-input border border-border rounded-xl"
              >
                <option value="CASUAL">Casual Leave</option>
                <option value="SICK">Sick Leave</option>
                <option value="EARNED">Earned / Annual Leave</option>
                <option value="PAID">Paid Time Off</option>
                <option value="UNPAID">Unpaid Leave</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Duration Mode</label>
              <select
                value={form.durationMode}
                onChange={(e) => setForm({ ...form, durationMode: e.target.value })}
                className="w-full h-9 px-3 text-xs bg-input border border-border rounded-xl"
              >
                <option value="FULL_DAY">Full Day(s)</option>
                <option value="HALF_DAY">Half Day</option>
                <option value="HOURLY">Hourly</option>
              </select>
            </div>
          </div>
          {form.durationMode === 'HALF_DAY' && (
            <div>
              <label className="block text-xs font-semibold mb-1">Half-Day Slot</label>
              <select
                value={form.halfDaySlot}
                onChange={(e) => setForm({ ...form, halfDaySlot: e.target.value })}
                className="w-full h-9 px-3 text-xs bg-input border border-border rounded-xl"
              >
                <option value="FIRST_HALF">First Half (Morning)</option>
                <option value="SECOND_HALF">Second Half (Afternoon)</option>
              </select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Start Date"
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              required
            />
            <Input
              label="End Date"
              type="date"
              value={form.endDate}
              onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Reason</label>
            <textarea
              rows={3}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              className="w-full p-2.5 text-xs bg-input border border-border rounded-xl"
              placeholder="Optional reason or handover note"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={() => setApplyOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={submitting}>
              Submit Request
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
