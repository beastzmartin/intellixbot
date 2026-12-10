'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BarChart3,
  Download,
  Calendar,
  FileSpreadsheet,
  Printer,
  TrendingUp,
  Clock,
  AlertTriangle,
  ArrowLeft,
  Loader2,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrApi,
  AttendanceRecord,
  EmployeeProfile,
  LeaveRequestItem,
} from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';

type AttendanceReportTab = 'timesheet' | 'overtime' | 'punctuality' | 'leave';

function monthDateBounds(ym: string): { from: string; to: string } {
  const [yStr, mStr] = ym.split('-');
  const year = Number(yStr) || new Date().getUTCFullYear();
  const month = Number(mStr) || new Date().getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

function formatDurationMinutes(totalMins: number): string {
  const safe = Math.max(0, Math.round(totalMins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function safeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[\s\u0000-\u001f\ufeff]*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export default function AttendanceReportsPage() {
  const { activeWorkspaceId, activeWorkspace, workspaceEpoch, hasPermission } = useWorkspace();
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [reportType, setReportType] = useState<AttendanceReportTab>('timesheet');
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const canExportAttendance =
    hasPermission('attendance.export') ||
    hasPermission('reports.export') ||
    hasPermission('reports.export_csv');
  const canViewAttendance = hasPermission('attendance.view');
  const canViewLeaves = hasPermission('leave.view');
  const canViewEmployees =
    hasPermission('employees.view') || hasPermission('hrms.directory.view');

  const loadData = useCallback(async () => {
    if (!activeWorkspaceId) {
      setEmployees([]);
      setAttendance([]);
      setLeaves([]);
      setLoading(false);
      return;
    }
    const { from, to } = monthDateBounds(selectedMonth);
    setLoading(true);
    setErrorMsg(null);
    try {
      const [empList, attList, leaveList] = await Promise.all([
        canViewEmployees
          ? hrApi.listEmployees(activeWorkspaceId).catch(() => [])
          : Promise.resolve([]),
        canViewAttendance
          ? hrApi.listAttendance(activeWorkspaceId, { from, to, limit: 5000 })
          : Promise.resolve([]),
        canViewLeaves
          ? hrApi.listLeaveRequests(activeWorkspaceId, { status: 'APPROVED' })
          : Promise.resolve([]),
      ]);
      setEmployees(Array.isArray(empList) ? empList : []);
      setAttendance(Array.isArray(attList) ? attList : []);
      setLeaves(Array.isArray(leaveList) ? leaveList : []);
    } catch (err: any) {
      setErrorMsg(err?.detail || err?.message || 'Unable to load HR & attendance records.');
      setAttendance([]);
      setLeaves([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, selectedMonth, canViewAttendance, canViewLeaves, canViewEmployees]);

  useEffect(() => {
    loadData();
  }, [loadData, workspaceEpoch]);

  const { from, to } = useMemo(() => monthDateBounds(selectedMonth), [selectedMonth]);

  const aggregated = useMemo(() => {
    const byUser = new Map<
      string,
      {
        userId: string;
        code: string;
        name: string;
        daysPresent: number;
        onTimeDays: number;
        lateCount: number;
        absentCount: number;
        workMinutes: number;
        expectedMinutes: number;
        undertimeMinutes: number;
        paidBreakMinutes: number;
        unpaidBreakMinutes: number;
        excessMinutes: number;
        leaveDays: number;
      }
    >();

    const ensureRow = (
      key: string,
      fallback?: { code?: string; name?: string },
    ) => {
      let row = byUser.get(key);
      if (!row) {
        const emp = employees.find((e) => e.id === key || e.userId === key);
        row = {
          userId: key,
          code: emp?.employeeCode || fallback?.code || key.slice(0, 8).toUpperCase(),
          name: emp?.fullName || fallback?.name || 'Workspace Member',
          daysPresent: 0,
          onTimeDays: 0,
          lateCount: 0,
          absentCount: 0,
          workMinutes: 0,
          expectedMinutes: 0,
          undertimeMinutes: 0,
          paidBreakMinutes: 0,
          unpaidBreakMinutes: 0,
          excessMinutes: 0,
          leaveDays: 0,
        };
        byUser.set(key, row);
      }
      return row;
    };

    for (const emp of employees) {
      if (emp.status === 'ACTIVE') {
        ensureRow(emp.id || emp.userId || '', { code: emp.employeeCode, name: emp.fullName });
      }
    }

    for (const rec of attendance) {
      const rowKey = rec.employeeId || rec.userId || rec.id;
      const row = ensureRow(rowKey, {
        code: rec.employee?.employeeCode,
        name: rec.employee?.fullName || rec.user?.displayName || undefined,
      });
      if (rec.status === 'PRESENT' || rec.status === 'REMOTE') {
        row.daysPresent += 1;
        row.onTimeDays += 1;
      } else if (rec.status === 'LATE') {
        row.daysPresent += 1;
        row.lateCount += 1;
      } else if (rec.status === 'HALF_DAY') {
        row.daysPresent += 0.5;
        row.onTimeDays += 0.5;
      } else if (rec.status === 'ABSENT') {
        row.absentCount += 1;
      }
      const mins = Math.max(0, Number(rec.workMinutes || 0));
      row.workMinutes += mins;
      row.expectedMinutes += Math.max(0, Number(rec.expectedMinutes || 0));
      row.undertimeMinutes += Math.max(0, Number(rec.undertimeMinutes || 0));
      row.paidBreakMinutes += Math.max(0, Number(rec.paidBreakMinutes || 0));
      row.unpaidBreakMinutes += Math.max(0, Number(rec.unpaidBreakMinutes || 0));
      const serverOt = Number(rec.overtimeMinutes || 0);
      if (serverOt > 0) {
        row.excessMinutes += serverOt;
      } else if (mins > 480 && rec.overtimeMinutes === undefined) {
        row.excessMinutes += mins - 480;
      }
    }

    const monthStartMs = Date.parse(`${from}T00:00:00Z`);
    const monthEndMs = Date.parse(`${to}T23:59:59Z`);
    for (const lv of leaves) {
      if (lv.status !== 'APPROVED') continue;
      const startMs = Date.parse(lv.startDate);
      const endMs = Date.parse(lv.endDate);
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;
      if (endMs < monthStartMs || startMs > monthEndMs) continue;
      const overlapStart = Math.max(startMs, monthStartMs);
      const overlapEnd = Math.min(endMs, monthEndMs);
      const overlapDays = Math.max(1, Math.round((overlapEnd - overlapStart) / 86_400_000) + 1);
      const row = ensureRow(lv.employeeId || lv.userId || lv.id, {
        code: lv.employee?.employeeCode,
        name: lv.employee?.fullName || lv.user?.displayName || undefined,
      });
      row.leaveDays += Math.min(Number(lv.totalDays || overlapDays), overlapDays);
    }

    const allRows = Array.from(byUser.values())
      .map((r) => {
        const checkInTotal = r.onTimeDays + r.lateCount;
        const punctualityPct =
          checkInTotal > 0 ? Math.round((r.onTimeDays / checkInTotal) * 1000) / 10 : null;
        return {
          ...r,
          punctualityPct,
          totalHoursFormatted: formatDurationMinutes(r.workMinutes),
          expectedHoursFormatted: formatDurationMinutes(r.expectedMinutes),
          undertimeFormatted: formatDurationMinutes(r.undertimeMinutes),
          paidBreakFormatted: formatDurationMinutes(r.paidBreakMinutes),
          unpaidBreakFormatted: formatDurationMinutes(r.unpaidBreakMinutes),
          excessHoursFormatted: formatDurationMinutes(r.excessMinutes),
        };
      })
      .filter((r) => {
        if (reportType === 'overtime') return r.excessMinutes > 0 || r.workMinutes > 0;
        if (reportType === 'punctuality') return r.lateCount > 0 || r.daysPresent > 0 || r.absentCount > 0;
        if (reportType === 'leave') return r.leaveDays > 0 || r.absentCount > 0;
        return r.daysPresent > 0 || r.workMinutes > 0 || r.lateCount > 0 || r.leaveDays > 0 || r.absentCount > 0;
      })
      .sort((a, b) => b.workMinutes - a.workMinutes || a.name.localeCompare(b.name));

    const totalWorkMinutes = allRows.reduce((s, r) => s + r.workMinutes, 0);
    const totalExcessMinutes = allRows.reduce((s, r) => s + r.excessMinutes, 0);
    const totalLeaveDays = allRows.reduce((s, r) => s + r.leaveDays, 0);
    const totalOnTime = allRows.reduce((s, r) => s + r.onTimeDays, 0);
    const totalCheckIns = allRows.reduce((s, r) => s + r.onTimeDays + r.lateCount, 0);
    const avgPunctualityPct =
      totalCheckIns > 0 ? Math.round((totalOnTime / totalCheckIns) * 1000) / 10 : null;

    return {
      rows: allRows,
      summary: {
        avgPunctualityPct,
        totalWorkMinutes,
        totalExcessMinutes,
        totalLeaveDays,
      },
    };
  }, [employees, attendance, leaves, from, to, reportType]);

  const handleExportCsv = () => {
    if (!canExportAttendance) {
      setErrorMsg('You do not have permission to export attendance reports.');
      return;
    }
    const headers = [
      'Employee Code',
      'Employee Name',
      'Period',
      'Days Present',
      'Late Count',
      'Absences',
      'Total Work Hours',
      'Expected Hours',
      'Undertime',
      'Paid Break',
      'Unpaid Break',
      'Excess (>8h/day)',
      'Approved Leave Days',
      'Punctuality %',
    ];
    const lines = [
      headers.map(safeCsvCell).join(','),
      ...aggregated.rows.map((r) =>
        [
          r.code,
          r.name,
          selectedMonth,
          r.daysPresent,
          r.lateCount,
          r.absentCount,
          r.totalHoursFormatted,
          r.expectedHoursFormatted,
          r.undertimeFormatted,
          r.paidBreakFormatted,
          r.unpaidBreakFormatted,
          r.excessHoursFormatted,
          r.leaveDays,
          r.punctualityPct === null ? 'N/A' : `${r.punctualityPct}%`,
        ]
          .map(safeCsvCell)
          .join(','),
      ),
    ];
    const csv = `\uFEFF${lines.join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `hr-attendance-${selectedMonth}-${reportType}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setExportNotice(`Downloaded ${aggregated.rows.length} HR attendance rows for ${selectedMonth} as CSV.`);
    setTimeout(() => setExportNotice(null), 4000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <Link
            href="/attendance"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Attendance
          </Link>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
              <BarChart3 className="w-6 h-6 text-primary" />
              <span>HR &amp; Attendance Reports</span>
            </h1>
            <Badge variant="outline" className="text-[10px] font-semibold text-primary border-primary/30 bg-primary/10">
              Live HR Data
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Attendance logs, shift punctuality, and approved leave summaries for {activeWorkspace?.name || 'your workspace'} (separate from task time logs).
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button
            size="sm"
            variant="outline"
            disabled={!canExportAttendance || aggregated.rows.length === 0}
            onClick={handleExportCsv}
            className="gap-1.5 text-xs font-semibold"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>Export CSV</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => window.print()}
            className="gap-1.5 text-xs font-semibold"
          >
            <Printer className="w-4 h-4" />
            <span>Print / Save PDF</span>
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-destructive/30 bg-destructive/10 text-xs text-destructive font-medium">
          {errorMsg}
        </div>
      )}

      {exportNotice && (
        <div className="p-3 rounded-xl border border-primary/20 bg-primary/10 text-xs text-primary font-medium flex items-center gap-2">
          <Download className="w-4 h-4 shrink-0 text-primary" />
          <span>{exportNotice}</span>
        </div>
      )}

      {/* KPI Cards computed strictly from real HR records */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 border-border/70">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Average Punctuality</span>
            <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
              {aggregated.summary.avgPunctualityPct === null
                ? 'N/A'
                : `${aggregated.summary.avgPunctualityPct}%`}
            </span>
            <span className="text-[11px] text-muted-foreground">on-time rate</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Total Work Hours</span>
            <Clock className="w-4 h-4 text-primary" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-foreground">
              {formatDurationMinutes(aggregated.summary.totalWorkMinutes)}
            </span>
            <span className="text-[11px] text-muted-foreground">recorded attendance</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Excess (&gt;8h/day)</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-amber-600 dark:text-amber-400">
              {formatDurationMinutes(aggregated.summary.totalExcessMinutes)}
            </span>
            <span className="text-[11px] text-muted-foreground">above 8h/day shifts</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Leave Utilization</span>
            <Calendar className="w-4 h-4 text-purple-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-purple-600 dark:text-purple-400">
              {aggregated.summary.totalLeaveDays} days
            </span>
            <span className="text-[11px] text-muted-foreground">approved leave</span>
          </div>
        </Card>
      </div>

      {/* Report Type Selector & Month Filter */}
      <div className="rounded-2xl border border-border bg-card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {[
            { id: 'timesheet', label: 'Monthly Timesheet' },
            { id: 'overtime', label: 'Excess Shift Hours' },
            { id: 'punctuality', label: 'Late In / Punctuality' },
            { id: 'leave', label: 'Leave & Absences' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setReportType(tab.id as AttendanceReportTab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${reportType === tab.id
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'bg-muted/60 text-muted-foreground hover:text-foreground hover:bg-muted'
                }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground font-medium">Period:</span>
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base capitalize">{reportType} Attendance Summary</CardTitle>
              <CardDescription className="text-xs">
                Computed from scope-filtered workspace check-ins and approved leaves ({from} to {to}).
              </CardDescription>
            </div>
            <Badge variant="secondary" className="text-[10px] self-start sm:self-auto">
              {loading ? 'Loading...' : `${aggregated.rows.length} employees`}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading attendance and leave records...</span>
            </div>
          ) : aggregated.rows.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              No attendance or approved leave records found for {selectedMonth}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-muted-foreground">
                <thead className="bg-muted/40 text-foreground font-semibold border-b border-border uppercase text-[11px]">
                  <tr>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Days Present</th>
                    <th className="px-4 py-3">Late Count</th>
                    <th scope="col" className="px-4 py-3">Total Work Hours</th>
                    <th scope="col" className="px-4 py-3">Expected</th>
                    <th scope="col" className="px-4 py-3">Breaks (Paid / Unpaid)</th>
                    <th scope="col" className="px-4 py-3">Undertime / OT</th>
                    <th scope="col" className="px-4 py-3">Approved Leaves</th>
                    <th className="px-4 py-3 text-right">Punctuality</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {aggregated.rows.map((row) => (
                    <tr key={row.userId} className="hover:bg-muted/40 transition-colors">
                      <td className="px-4 py-3 font-semibold text-foreground">
                        <div>{row.name}</div>
                        <div className="text-[11px] font-mono text-muted-foreground">{row.code}</div>
                      </td>
                      <td className="px-4 py-3 font-semibold text-foreground">{row.daysPresent} days</td>
                      <td className="px-4 py-3">
                        <span className={row.lateCount > 0 ? 'text-amber-500 font-semibold' : 'text-muted-foreground'}>
                          {row.lateCount}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-foreground">{row.totalHoursFormatted}</td>
                      <td className="px-4 py-3 font-mono text-muted-foreground">{row.expectedHoursFormatted}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                        {row.paidBreakFormatted} / {row.unpaidBreakFormatted}
                      </td>
                      <td className="px-4 py-3 font-mono font-medium">
                        {row.undertimeMinutes > 0 && (
                          <span className="text-amber-600 dark:text-amber-400 mr-2">-{row.undertimeFormatted}</span>
                        )}
                        <span className="text-emerald-600 dark:text-emerald-400">+{row.excessHoursFormatted}</span>
                      </td>
                      <td className="px-4 py-3">{row.leaveDays}</td>
                      <td className="px-4 py-3 text-right">
                        <Badge variant="outline" className="text-[10px] font-semibold">
                          {row.punctualityPct === null ? 'N/A' : `${row.punctualityPct}%`}
                        </Badge>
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
