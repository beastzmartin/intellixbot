'use client';

import React, { useState } from 'react';
import {
  FileEdit,
  Plus,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Search,
  Filter,
  Calendar,
  Sparkles,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useAuth } from '@/lib/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

interface CorrectionRequest {
  id: string;
  employeeName: string;
  date: string;
  type: 'MISSED_CHECK_IN' | 'MISSED_CHECK_OUT' | 'WRONG_TIME' | 'HALF_DAY_ADJUSTMENT';
  requestedCheckIn?: string;
  requestedCheckOut?: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  submittedAt: string;
}

export default function AttendanceCorrectionsPage() {
  const { user } = useAuth();
  const { activeWorkspace, activeWorkspaceId, hasPermission } = useWorkspace();

  const [activeTab, setActiveTab] = useState<'all' | 'pending' | 'mine'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    date: new Date().toISOString().split('T')[0],
    type: 'MISSED_CHECK_IN',
    requestedTime: '09:00',
    reason: '',
  });
  const [msg, setMsg] = useState<{ type: 'success' | 'info'; text: string } | null>(null);

  // Initial mock requests to provide immediate interactive feedback
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([
    {
      id: 'corr-01',
      employeeName: user?.displayName || 'Current Employee',
      date: new Date(Date.now() - 86400000).toISOString().split('T')[0],
      type: 'MISSED_CHECK_OUT',
      requestedCheckOut: '18:15',
      reason: 'Biometric device offline during evening departure',
      status: 'PENDING',
      submittedAt: new Date(Date.now() - 3600000 * 4).toISOString(),
    },
  ]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.reason.trim()) return;

    const newReq: CorrectionRequest = {
      id: `corr-${Date.now()}`,
      employeeName: user?.displayName || 'Current Employee',
      date: form.date,
      type: form.type as any,
      requestedCheckIn: form.type === 'MISSED_CHECK_IN' ? form.requestedTime : undefined,
      requestedCheckOut: form.type === 'MISSED_CHECK_OUT' ? form.requestedTime : undefined,
      reason: form.reason.trim(),
      status: 'PENDING',
      submittedAt: new Date().toISOString(),
    };

    setCorrections([newReq, ...corrections]);
    setModalOpen(false);
    setForm({ date: new Date().toISOString().split('T')[0], type: 'MISSED_CHECK_IN', requestedTime: '09:00', reason: '' });
    setMsg({ type: 'success', text: 'Attendance correction request submitted for supervisor approval.' });
    setTimeout(() => setMsg(null), 4000);
  };

  const handleAction = (id: string, action: 'APPROVED' | 'REJECTED') => {
    setCorrections((prev) =>
      prev.map((c) => (c.id === id ? { ...c, status: action } : c)),
    );
    setMsg({ type: 'info', text: `Correction request marked as ${action.toLowerCase()}.` });
    setTimeout(() => setMsg(null), 3000);
  };

  const pendingCount = corrections.filter((c) => c.status === 'PENDING').length;
  const approvedCount = corrections.filter((c) => c.status === 'APPROVED').length;
  const rejectedCount = corrections.filter((c) => c.status === 'REJECTED').length;

  const filteredCorrections = corrections.filter((c) => {
    if (activeTab === 'pending') return c.status === 'PENDING';
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
              <FileEdit className="w-6 h-6 text-primary" />
              <span>Attendance Corrections</span>
            </h1>
            <Badge variant="outline" className="text-[10px] font-semibold text-primary border-primary/30 bg-primary/10">
              Module Feature
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Submit and review punch correction requests, missed biometric scans, and manual time adjustments.
          </p>
        </div>

        <Button size="sm" onClick={() => setModalOpen(true)} className="gap-1.5 text-xs font-semibold self-start sm:self-auto">
          <Plus className="w-4 h-4" />
          <span>Request Correction</span>
        </Button>
      </div>

      {msg && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            msg.type === 'success'
              ? 'bg-success/10 border-success/20 text-success'
              : 'bg-primary/10 border-primary/20 text-primary'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 border-border/70 hover:border-primary/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Pending Review</span>
            <AlertCircle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-amber-600 dark:text-amber-400">{pendingCount}</span>
            <span className="text-[11px] text-muted-foreground">requests</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-emerald-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Approved</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">{approvedCount}</span>
            <span className="text-[11px] text-muted-foreground">adjusted</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-destructive/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Rejected</span>
            <XCircle className="w-4 h-4 text-destructive" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-destructive">{rejectedCount}</span>
            <span className="text-[11px] text-muted-foreground">declined</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-primary/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Total Filed</span>
            <Clock className="w-4 h-4 text-primary" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-foreground">{corrections.length}</span>
            <span className="text-[11px] text-muted-foreground">history logs</span>
          </div>
        </Card>
      </div>

      {/* Main Table Card */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <CardTitle className="text-base">Correction Requests</CardTitle>
            <CardDescription className="text-xs">
              Review missed punches and supervisor approval audit trail.
            </CardDescription>
          </div>

          <div className="flex items-center gap-1.5 bg-muted/60 p-1 rounded-xl border border-border">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                activeTab === 'all'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              All Requests
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pending')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                activeTab === 'pending'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Pending ({pendingCount})
            </button>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filteredCorrections.length === 0 ? (
            <div className="p-12 text-center text-xs text-muted-foreground">
              <FileEdit className="w-8 h-8 text-muted-foreground mx-auto mb-2 opacity-40" />
              <p className="font-semibold text-foreground">No attendance corrections found</p>
              <p className="mt-1">Employees can submit correction requests if a punch was missed or recorded incorrectly.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-muted-foreground">
                <thead className="bg-muted/40 text-foreground font-semibold border-b border-border uppercase text-[11px]">
                  <tr>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Correction Type</th>
                    <th className="px-4 py-3">Requested Time</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredCorrections.map((item) => (
                    <tr key={item.id} className="hover:bg-muted/40 transition-colors">
                      <td className="px-4 py-3 font-semibold text-foreground">{item.employeeName}</td>
                      <td className="px-4 py-3">{new Date(item.date).toLocaleDateString()}</td>
                      <td className="px-4 py-3">
                        <Badge variant="outline" className="text-[10px]">
                          {item.type.replace(/_/g, ' ')}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-foreground">
                        {item.requestedCheckIn || item.requestedCheckOut || 'Full Day'}
                      </td>
                      <td className="px-4 py-3 max-w-xs truncate">{item.reason}</td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            item.status === 'APPROVED'
                              ? 'default'
                              : item.status === 'PENDING'
                              ? 'warning'
                              : 'destructive'
                          }
                          className="text-[10px]"
                        >
                          {item.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {item.status === 'PENDING' ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleAction(item.id, 'APPROVED')}
                              className="h-7 text-[11px] text-emerald-600 hover:text-emerald-700"
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleAction(item.id, 'REJECTED')}
                              className="h-7 text-[11px] text-destructive hover:text-destructive"
                            >
                              Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Request Correction Modal */}
      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Request Attendance Correction"
        description="Submit a missed or adjusted punch for supervisor verification."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">Date</label>
            <Input
              type="date"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">Adjustment Type</label>
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
            >
              <option value="MISSED_CHECK_IN">Missed Check-In</option>
              <option value="MISSED_CHECK_OUT">Missed Check-Out</option>
              <option value="WRONG_TIME">Wrong Timestamp Scanned</option>
              <option value="HALF_DAY_ADJUSTMENT">Half-Day Adjustment</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">Corrected Time</label>
            <Input
              type="time"
              value={form.requestedTime}
              onChange={(e) => setForm({ ...form, requestedTime: e.target.value })}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">Reason / Explanation</label>
            <textarea
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder="e.g. Device connectivity error, client meeting offsite..."
              rows={3}
              className="w-full rounded-xl border border-border bg-input p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
              required
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="ghost" size="sm" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="font-semibold">
              Submit Request
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
