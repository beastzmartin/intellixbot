'use client';

import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Table2,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  AttendanceCommandCapabilities,
  AttendancePaginatedRecordsResponse,
} from '@/lib/api/hr.api';

interface Props {
  data: AttendancePaginatedRecordsResponse | null | undefined;
  capabilities?: AttendanceCommandCapabilities | null;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  pageSize: number;
  loading?: boolean;
  onSortChange: (sortBy: string) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onInspectEmployee: (employeeId: string, dateKey: string) => void;
  onApproveRecord?: (recordId: string) => Promise<void>;
}

const STATUS_BADGE: Record<string, 'success' | 'warning' | 'destructive' | 'secondary' | 'outline'> = {
  PRESENT: 'success',
  REMOTE: 'success',
  LATE: 'warning',
  HALF_DAY: 'warning',
  ABSENT: 'destructive',
  ON_LEAVE: 'outline',
  HOLIDAY: 'secondary',
  WEEKLY_OFF: 'secondary',
};

function formatDuration(mins: number): string {
  const safe = Math.max(0, Math.round(mins || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function AttendanceRecordsTableWidget({
  data,
  capabilities,
  sortBy,
  sortOrder,
  pageSize,
  loading,
  onSortChange,
  onPageChange,
  onPageSizeChange,
  onInspectEmployee,
  onApproveRecord,
}: Props) {
  const items = data?.items || [];
  const pagination = data?.pagination;

  const SortHeader = ({
    column,
    label,
    align = 'left',
  }: {
    column: string;
    label: string;
    align?: 'left' | 'right';
  }) => {
    const active = sortBy === column;
    const ariaSort = active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none';
    return (
      <th
        scope="col"
        aria-sort={ariaSort}
        className={`py-2.5 px-3 font-medium whitespace-nowrap ${align === 'right' ? 'text-right' : 'text-left'}`}
      >
        <button
          type="button"
          onClick={() => onSortChange(column)}
          className={`inline-flex items-center gap-1 hover:text-foreground transition-colors ${
            active ? 'text-foreground font-semibold' : 'text-muted-foreground'
          }`}
        >
          <span>{label}</span>
          {active ? (
            sortOrder === 'asc' ? (
              <ArrowUp className="w-3 h-3" />
            ) : (
              <ArrowDown className="w-3 h-3" />
            )
          ) : (
            <ArrowUpDown className="w-3 h-3 opacity-50" />
          )}
        </button>
      </th>
    );
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Table2 className="w-4 h-4 text-primary" />
              Attendance Records Ledger
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
              {pagination ? `${pagination.total} matching records (${data?.range?.fromKey} to ${data?.range?.toKey})` : 'Server-paginated ledger'}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="att-page-size" className="text-muted-foreground">Rows:</label>
            <select
              id="att-page-size"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-8 px-2 bg-background border border-border rounded-lg text-foreground tabular-nums"
            >
              {[10, 25, 50, 100].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 pt-0">
        {items.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-border rounded-lg text-xs text-muted-foreground">
            {loading ? 'Loading attendance records...' : 'No attendance records found for the selected filters.'}
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="Detailed attendance records table"
            className="overflow-x-auto max-h-[520px] border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-muted/95 backdrop-blur-xs border-b border-border z-10">
                <tr>
                  <SortHeader column="date" label="Date" />
                  <SortHeader column="employeeName" label="Employee" />
                  <SortHeader column="status" label="Status" />
                  <th scope="col" className="py-2.5 px-3 font-medium text-muted-foreground whitespace-nowrap">Mode</th>
                  <SortHeader column="checkInAt" label="Check in" align="right" />
                  <SortHeader column="checkOutAt" label="Check out" align="right" />
                  <SortHeader column="workMinutes" label="Work hrs" align="right" />
                  <SortHeader column="lateMinutes" label="Late" align="right" />
                  <SortHeader column="overtimeMinutes" label="Overtime" align="right" />
                  <SortHeader column="verificationStatus" label="Verification" />
                  <th scope="col" className="py-2.5 px-3 font-medium text-right text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {items.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-hover/70 transition-colors">
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap font-medium text-foreground">
                      {r.dateKey || String(r.date).slice(0, 10)}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-foreground truncate max-w-[180px]">
                        {r.employee?.fullName || 'Employee'}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate max-w-[180px]">
                        {r.employee?.employeeCode ? `${r.employee.employeeCode} · ` : ''}
                        {r.employee?.department?.name || 'No dept'}
                        {r.employee?.branch?.name ? ` · ${r.employee.branch.name}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="flex flex-col gap-0.5 items-start">
                        <Badge variant={STATUS_BADGE[r.status] || 'default'}>{r.status}</Badge>
                        {r.discrepancyStatus === 'OPEN' && (
                          <span className="text-[10px] text-destructive font-medium">
                            {r.discrepancyCode || 'Discrepancy'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-muted-foreground">
                      {r.workMode || 'ON_SITE'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                      {r.checkInAt ? new Date(r.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                      {r.checkOutAt ? new Date(r.checkOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-medium">
                      {formatDuration(r.workMinutes)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-warning">
                      {r.lateMinutes > 0 ? `${r.lateMinutes}m` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                      {r.approvedOvertimeMinutes > 0 ? (
                        <span className="text-success font-medium">{r.approvedOvertimeMinutes}m</span>
                      ) : r.overtimeMinutes > 0 ? (
                        <span className="text-muted-foreground">{r.overtimeMinutes}m raw</span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <Badge
                        variant={
                          r.verificationStatus === 'VERIFIED'
                            ? 'success'
                            : r.verificationStatus === 'FLAGGED' || r.verificationStatus === 'FAILED'
                              ? 'destructive'
                              : r.verificationStatus === 'REVIEW_REQUIRED'
                                ? 'warning'
                                : 'outline'
                        }
                      >
                        {r.verificationStatus || 'NONE'}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {capabilities?.canApproveAttendance && !r.approvedAt && onApproveRecord && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onApproveRecord(r.id)}
                            aria-label={`Approve record for ${r.employee?.fullName || 'employee'}`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onInspectEmployee(r.employeeId, r.dateKey || String(r.date).slice(0, 10))}
                          aria-label={`Inspect ${r.employee?.fullName || 'employee'} details`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Inspect
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pagination && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
            <span className="tabular-nums">
              Showing page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pagination.page <= 1 || loading}
                onClick={() => onPageChange(pagination.page - 1)}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pagination.page >= pagination.totalPages || loading}
                onClick={() => onPageChange(pagination.page + 1)}
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
