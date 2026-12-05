'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { FileEdit, Plus, Check, X, ArrowLeft, Clock } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrApi, AttendanceCorrectionItem } from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

export default function AttendanceCorrectionsPage() {
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const canCreate = hasPermission('attendance.create');
  const canApprove = hasPermission('attendance.approve');

  const [requests, setRequests] = useState<AttendanceCorrectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [openModal, setOpenModal] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [form, setForm] = useState({
    targetDate: new Date().toISOString().slice(0, 10),
    checkInTime: '09:00',
    checkOutTime: '18:00',
    workMode: 'ON_SITE',
    reason: '',
  });

  const notify = (type: 'success' | 'error', text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 4000);
  };

  const loadCorrections = useCallback(async () => {
    if (!activeWorkspaceId) {
      setRequests([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const list = await hrApi.listCorrections(activeWorkspaceId, {
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
      });
      setRequests(Array.isArray(list) ? list : []);
    } catch {
      setRequests([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch, statusFilter]);

  useEffect(() => {
    loadCorrections();
  }, [loadCorrections]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !form.reason.trim()) return;
    try {
      setSubmitting(true);
      await hrApi.submitCorrection(activeWorkspaceId, {
        targetDate: form.targetDate,
        requestedCheckInAt: `${form.targetDate}T${form.checkInTime}:00`,
        requestedCheckOutAt: `${form.targetDate}T${form.checkOutTime}:00`,
        workMode: form.workMode,
        reason: form.reason.trim(),
      });
      setOpenModal(false);
      setForm((prev) => ({ ...prev, reason: '' }));
      await loadCorrections();
      notify('success', 'Regularization request submitted for approval.');
    } catch (err: any) {
      notify('error', err?.message || 'Failed to submit regularization request');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecide = async (id: string, decision: 'APPROVE' | 'REJECT') => {
    if (!activeWorkspaceId) return;
    try {
      await hrApi.decideCorrection(activeWorkspaceId, id, { decision });
      await loadCorrections();
      notify('success', `Correction ${decision === 'APPROVE' ? 'approved and attendance recalculated' : 'rejected'}.`);
    } catch (err: any) {
      notify('error', err?.message || 'Failed to process decision');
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
            <span className="text-foreground">Corrections</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2.5">
            <FileEdit className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <span>Attendance Corrections & Regularizations</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Unified regularization workflow synced with Approval Engine, raw punch audit history, and Payroll retro adjustments.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="corr-status-filter" className="sr-only">
            Filter status
          </label>
          <select
            id="corr-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs text-foreground"
          >
            <option value="ALL">All Requests</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
          </select>

          {canCreate && (
            <Button size="sm" onClick={() => setOpenModal(true)} className="gap-1.5 text-xs">
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              <span>Request Correction</span>
            </Button>
          )}
        </div>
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

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <CardTitle className="text-base">Regularization Queue</CardTitle>
          <CardDescription className="text-xs">
            Approving a regularization automatically recalculates work hours, overtime, and payroll payable days without erasing original punch evidence.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-10 text-center text-xs text-muted-foreground">Loading regularization requests...</div>
          ) : requests.length === 0 ? (
            <div className="p-10 text-center text-xs text-muted-foreground">
              No attendance regularization requests found for this filter.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {requests.map((c) => {
                const payload = c.payload || {};
                const reqIn = payload.checkInAt || payload.requestedCheckInAt;
                const reqOut = payload.checkOutAt || payload.requestedCheckOutAt;
                return (
                  <div key={c.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-muted/20">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">
                          {c.employee?.fullName || 'Workspace Member'}
                        </span>
                        {c.employee?.employeeCode && (
                          <span className="text-[11px] font-mono text-muted-foreground">{c.employee.employeeCode}</span>
                        )}
                        <Badge
                          variant={
                            c.status === 'APPROVED' ? 'default' : c.status === 'PENDING' ? 'warning' : 'destructive'
                          }
                          className="text-[10px]"
                        >
                          {c.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-3">
                        <span className="inline-flex items-center gap-1 font-mono text-foreground">
                          <Clock className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
                          {String(c.targetDate || '').slice(0, 10)}
                        </span>
                        {reqIn && (
                          <span className="font-mono">
                            Requested: {new Date(reqIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            {reqOut ? ` – ${new Date(reqOut).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                          </span>
                        )}
                        {c.workMode && <span>Mode: {c.workMode}</span>}
                      </p>
                      <p className="text-xs text-foreground">{c.reason || c.title}</p>
                    </div>

                    {c.status === 'PENDING' && canApprove && (
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleDecide(c.id, 'REJECT')}
                          className="h-8 gap-1 text-xs"
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                          <span>Reject</span>
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => handleDecide(c.id, 'APPROVE')}
                          className="h-8 gap-1 text-xs"
                        >
                          <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                          <span>Approve</span>
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={openModal} onClose={() => setOpenModal(false)} title="Submit Attendance Regularization">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="corr-date" className="block text-xs font-medium text-foreground mb-1">
                Attendance Date <span aria-hidden="true">*</span>
              </label>
              <Input
                id="corr-date"
                type="date"
                required
                value={form.targetDate}
                onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="corr-mode" className="block text-xs font-medium text-foreground mb-1">
                Work Mode
              </label>
              <select
                id="corr-mode"
                value={form.workMode}
                onChange={(e) => setForm({ ...form, workMode: e.target.value })}
                className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="ON_SITE">On-site</option>
                <option value="REMOTE">Remote / WFH</option>
                <option value="FIELD">Field</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="corr-in" className="block text-xs font-medium text-foreground mb-1">
                Check-In Time
              </label>
              <Input
                id="corr-in"
                type="time"
                value={form.checkInTime}
                onChange={(e) => setForm({ ...form, checkInTime: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="corr-out" className="block text-xs font-medium text-foreground mb-1">
                Check-Out Time
              </label>
              <Input
                id="corr-out"
                type="time"
                value={form.checkOutTime}
                onChange={(e) => setForm({ ...form, checkOutTime: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label htmlFor="corr-reason" className="block text-xs font-medium text-foreground mb-1">
              Reason <span aria-hidden="true">*</span>
            </label>
            <Input
              id="corr-reason"
              required
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder="Missed check-out punch / field visit / network outage..."
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpenModal(false)}>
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
