'use client';

import React, { useState } from 'react';
import {
  BarChart3,
  Download,
  Calendar,
  FileSpreadsheet,
  FileText,
  Printer,
  TrendingUp,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Filter,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';

export default function AttendanceReportsPage() {
  const { activeWorkspace } = useWorkspace();
  const [selectedMonth, setSelectedMonth] = useState('2026-11');
  const [reportType, setReportType] = useState('timesheet');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const handleExport = (format: 'CSV' | 'Excel' | 'PDF') => {
    setExportNotice(`Preparing ${format} export for ${selectedMonth}... Download will start shortly.`);
    setTimeout(() => {
      setExportNotice(null);
    }, 4000);
  };

  const sampleReportRows = [
    { code: 'EMP-001', name: 'System Administrator', daysPresent: 22, lateCount: 1, totalHours: '176h 20m', overtime: '8h 30m', leaveTaken: 0, punctuality: '98%' },
    { code: 'EMP-002', name: 'Operations Lead', daysPresent: 21, lateCount: 2, totalHours: '168h 45m', overtime: '4h 15m', leaveTaken: 1, punctuality: '95%' },
    { code: 'EMP-003', name: 'Software Engineer', daysPresent: 22, lateCount: 0, totalHours: '180h 10m', overtime: '12h 00m', leaveTaken: 0, punctuality: '100%' },
    { code: 'EMP-004', name: 'Product Designer', daysPresent: 20, lateCount: 3, totalHours: '160h 00m', overtime: '2h 30m', leaveTaken: 2, punctuality: '92%' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
              <BarChart3 className="w-6 h-6 text-primary" />
              <span>HR & Attendance Reports</span>
            </h1>
            <Badge variant="outline" className="text-[10px] font-semibold text-primary border-primary/30 bg-primary/10">
              Analytics Hub
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Monthly payroll timesheets, overtime audit, punctuality analysis, and exportable reports for {activeWorkspace?.name || 'your workspace'}.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button
            size="sm"
            variant="outline"
            onClick={() => handleExport('CSV')}
            className="gap-1.5 text-xs font-semibold"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>Export CSV</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => handleExport('Excel')}
            className="gap-1.5 text-xs font-semibold"
          >
            <Download className="w-4 h-4 text-primary" />
            <span>Excel</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => handleExport('PDF')}
            className="gap-1.5 text-xs font-semibold"
          >
            <Printer className="w-4 h-4" />
            <span>Print / PDF</span>
          </Button>
        </div>
      </div>

      {exportNotice && (
        <div className="p-3 rounded-xl border border-primary/20 bg-primary/10 text-xs text-primary font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-primary" />
          <span>{exportNotice}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 border-border/70 hover:border-emerald-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Average Punctuality</span>
            <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">96.3%</span>
            <span className="text-[11px] text-muted-foreground">on-time rate</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-primary/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Total Work Hours</span>
            <Clock className="w-4 h-4 text-primary" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-foreground">685h 15m</span>
            <span className="text-[11px] text-muted-foreground">logged this month</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-amber-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Total Overtime</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-amber-600 dark:text-amber-400">27h 15m</span>
            <span className="text-[11px] text-muted-foreground">approved overtime</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-purple-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Leave Utilization</span>
            <Calendar className="w-4 h-4 text-purple-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-purple-600 dark:text-purple-400">3 days</span>
            <span className="text-[11px] text-muted-foreground">across all teams</span>
          </div>
        </Card>
      </div>

      {/* Report Type Selector & Month Filter */}
      <div className="rounded-2xl border border-border bg-card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {[
            { id: 'timesheet', label: 'Monthly Timesheet' },
            { id: 'overtime', label: 'Overtime Summary' },
            { id: 'punctuality', label: 'Late In / Early Out' },
            { id: 'leave', label: 'Leave & Absences' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setReportType(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                reportType === tab.id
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

      {/* Report Data Preview Table */}
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base capitalize">{reportType.replace(/_/g, ' ')} Report Preview</CardTitle>
              <CardDescription className="text-xs">
                Generated from recorded check-ins and verified biometric logs for period {selectedMonth}.
              </CardDescription>
            </div>
            <Badge variant="secondary" className="text-[10px] self-start sm:self-auto">
              Ready for Payroll Export
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-muted-foreground">
              <thead className="bg-muted/40 text-foreground font-semibold border-b border-border uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Days Present</th>
                  <th className="px-4 py-3">Late Count</th>
                  <th className="px-4 py-3">Total Work Hours</th>
                  <th className="px-4 py-3">Overtime</th>
                  <th className="px-4 py-3">Leaves</th>
                  <th className="px-4 py-3 text-right">Punctuality</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sampleReportRows.map((row) => (
                  <tr key={row.code} className="hover:bg-muted/40 transition-colors">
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
                    <td className="px-4 py-3 font-mono font-medium text-foreground">{row.totalHours}</td>
                    <td className="px-4 py-3 font-mono text-emerald-600 dark:text-emerald-400 font-medium">
                      +{row.overtime}
                    </td>
                    <td className="px-4 py-3">{row.leaveTaken}</td>
                    <td className="px-4 py-3 text-right">
                      <Badge variant="outline" className="text-[10px] font-semibold">
                        {row.punctuality}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
