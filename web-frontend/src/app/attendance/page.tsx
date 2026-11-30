'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  Clock,
  LogIn,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Users,
  CalendarOff,
  FileEdit,
  BarChart3,
  Fingerprint,
  SlidersHorizontal,
  Search,
  Filter,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useAuth } from '@/lib/auth/AuthContext';
import { hrApi, AttendanceRecord } from '@/lib/api/hr.api';
import { dashboardsApi, DashboardOverviewResponse } from '@/lib/api/dashboards.api';
import { HrAttendanceOverviewView } from '@/components/dashboards/DashboardRoleViews';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';

export default function AttendancePage() {
  const { user } = useAuth();
  const { activeWorkspaceId, activeWorkspace, workspaceEpoch, hasPermission, dashboardContext } = useWorkspace();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [hrOverview, setHrOverview] = useState<DashboardOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canCreate = hasPermission('attendance.create');
  const canApprove = hasPermission('attendance.approve');

  const notify = (type: 'success' | 'error', text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 4000);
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
      setRecords(list);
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

  const handleCheckIn = async () => {
    if (!activeWorkspaceId) return;
    try {
      setActionLoading(true);
      await hrApi.checkIn(activeWorkspaceId);
      await loadAttendance();
      notify('success', 'Checked in successfully.');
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
      await hrApi.checkOut(activeWorkspaceId);
      await loadAttendance();
      notify('success', 'Checked out successfully.');
    } catch (err: any) {
      notify('error', err?.message || 'Check-out failed');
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

  // KPI Calculations (accurately scoped to today's calendar records)
  const stats = useMemo(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    const todayRecords = records.filter((r) => r.date?.startsWith(todayStr));
    const presentCount = todayRecords.filter((r) => r.status === 'PRESENT' || r.status === 'LATE').length;
    const lateCount = todayRecords.filter((r) => r.status === 'LATE').length;
    const onLeaveCount = todayRecords.filter((r) => r.status === 'ON_LEAVE').length;
    const pendingApprovalCount = records.filter((r) => !r.approvedAt).length;

    return {
      present: presentCount,
      late: lateCount,
      onLeave: onLeaveCount,
      pendingApproval: pendingApprovalCount,
    };
  }, [records]);

  // Filtered Records
  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      const empName = r.employee?.fullName || r.user?.displayName || '';
      const empCode = r.employee?.employeeCode || '';
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!empName.toLowerCase().includes(q) && !empCode.toLowerCase().includes(q)) {
          return false;
        }
      }
      if (statusFilter && r.status !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [records, searchQuery, statusFilter]);

  return (
    <div className="space-y-6">
      {/* Header with Title and Punch Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
              <Clock className="w-6 h-6 text-primary" />
              <span>Attendance Dashboard</span>
            </h1>
            <Badge variant="outline" className="text-[10px] font-semibold text-primary border-primary/30 bg-primary/10">
              Live Module
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Real-time attendance tracking, punch records, and shift monitoring for {activeWorkspace?.name || 'your workspace'}.
          </p>
        </div>

        {canCreate && activeWorkspaceId && (
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <Button size="sm" onClick={handleCheckIn} loading={actionLoading} className="gap-1.5 text-xs font-semibold">
              <LogIn className="w-4 h-4" />
              <span>Check In</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={handleCheckOut}
              loading={actionLoading}
              className="gap-1.5 text-xs font-semibold"
            >
              <LogOut className="w-4 h-4" />
              <span>Check Out</span>
            </Button>
          </div>
        )}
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

      {/* Live HR Analytics & Leave Queue when authorized, otherwise personal attendance KPIs */}
      {hrOverview && activeWorkspaceId ? (
        <HrAttendanceOverviewView
          data={hrOverview}
          workspaceId={activeWorkspaceId}
          onRefresh={loadAttendance}
        />
      ) : (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 border-border/70 hover:border-primary/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Present Today</span>
            <Users className="w-4 h-4 text-primary" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-foreground">{stats.present}</span>
            <span className="text-[11px] text-muted-foreground">employees checked in</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-emerald-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">On Time</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
              {Math.max(0, stats.present - stats.late)}
            </span>
            <span className="text-[11px] text-muted-foreground">within grace period</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-amber-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Late / Delayed</span>
            <AlertCircle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-amber-600 dark:text-amber-400">{stats.late}</span>
            <span className="text-[11px] text-muted-foreground">late punches</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-purple-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">On Leave / Pending</span>
            <CalendarOff className="w-4 h-4 text-purple-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-purple-600 dark:text-purple-400">{stats.onLeave}</span>
            <span className="text-[11px] text-muted-foreground">approved leaves</span>
          </div>
        </Card>
      </div>
      )}

      {/* Quick Navigation Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { label: 'Leave Hub', href: '/attendance/leave', icon: CalendarOff, desc: 'Manage leaves' },
          { label: 'Corrections', href: '/attendance/corrections', icon: FileEdit, desc: 'Punch disputes' },
          { label: 'Employees', href: '/attendance/employees', icon: Users, desc: 'Roster & Shifts' },
          { label: 'HR Reports', href: '/attendance/reports', icon: BarChart3, desc: 'Timesheets & Exports' },
          { label: 'Biometric Devices', href: '/attendance/devices', icon: Fingerprint, desc: 'ZKTeco / Anviz' },
          { label: 'Settings', href: '/attendance/settings', icon: SlidersHorizontal, desc: 'Rules & Shifts' },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="p-3 rounded-xl border border-border bg-card/60 hover:bg-card hover:border-primary/50 transition-all flex flex-col justify-between group"
            >
              <div className="flex items-center justify-between text-muted-foreground mb-1">
                <span className="text-xs font-bold text-foreground group-hover:text-primary transition-colors">
                  {item.label}
                </span>
                <Icon className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
              </div>
              <p className="text-[10px] text-muted-foreground truncate">{item.desc}</p>
            </Link>
          );
        })}
      </div>

      {/* Main Attendance Log Table with Search & Filters */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <span>Attendance Log</span>
              <Badge variant="secondary" className="text-[10px]">
                {filteredRecords.length} records
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs">
              Daily check-in / check-out times, work durations, and approval status.
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search employee..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 pl-8 pr-3 rounded-lg border border-border bg-input text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary w-40 sm:w-48"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
            >
              <option value="">All Statuses</option>
              <option value="PRESENT">Present</option>
              <option value="LATE">Late</option>
              <option value="HALF_DAY">Half Day</option>
              <option value="ON_LEAVE">On Leave</option>
              <option value="ABSENT">Absent</option>
            </select>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loading ? (
            <div className="p-12 text-center text-xs text-muted-foreground">Loading attendance records...</div>
          ) : filteredRecords.length === 0 ? (
            <div className="p-12 text-center text-xs text-muted-foreground">
              {searchQuery || statusFilter ? 'No matching attendance records found.' : 'No attendance records logged yet today.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-muted-foreground">
                <thead className="bg-muted/40 text-foreground font-semibold border-b border-border uppercase text-[11px]">
                  <tr>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Check In</th>
                    <th className="px-4 py-3">Check Out</th>
                    <th className="px-4 py-3">Work Duration</th>
                    <th className="px-4 py-3 text-right">Approval</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredRecords.map((r) => (
                    <tr key={r.id} className="hover:bg-muted/40 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-bold text-foreground">
                          {r.employee?.fullName || r.user?.displayName || 'Employee'}
                        </div>
                        <div className="text-[11px] text-muted-foreground">{r.employee?.employeeCode || '—'}</div>
                      </td>
                      <td className="px-4 py-3">{new Date(r.date).toLocaleDateString()}</td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            r.status === 'PRESENT'
                              ? 'default'
                              : r.status === 'LATE'
                              ? 'warning'
                              : r.status === 'ON_LEAVE'
                              ? 'secondary'
                              : 'destructive'
                          }
                          className="text-[10px]"
                        >
                          {r.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono">
                        {r.checkInAt ? new Date(r.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                      </td>
                      <td className="px-4 py-3 font-mono">
                        {r.checkOutAt ? new Date(r.checkOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                      </td>
                      <td className="px-4 py-3 font-mono">
                        {r.workMinutes > 0 ? `${Math.floor(r.workMinutes / 60)}h ${r.workMinutes % 60}m` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {r.approvedAt ? (
                          <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approved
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
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
