'use client';

import React from 'react';
import { AlertTriangle, Building2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { AttendanceOrgBreakdownResponse } from '@/lib/api/hr.api';

interface Props {
  data: AttendanceOrgBreakdownResponse | null | undefined;
  groupBy: 'DEPARTMENT' | 'BRANCH' | 'TEAM';
  loading?: boolean;
  onGroupByChange: (next: 'DEPARTMENT' | 'BRANCH' | 'TEAM') => void;
  onSelectUnit?: (unitId: string, groupBy: 'DEPARTMENT' | 'BRANCH' | 'TEAM') => void;
}

export function OrgBreakdownWidget({ data, groupBy, loading, onGroupByChange, onSelectUnit }: Props) {
  const items = data?.items || [];

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Building2 className="w-4 h-4 text-primary" />
            Organizational Coverage &amp; Comparison
          </CardTitle>

          <div role="tablist" aria-label="Group breakdown by unit type" className="inline-flex rounded-lg border border-border p-0.5 bg-background">
            {(['DEPARTMENT', 'BRANCH', 'TEAM'] as const).map((g) => {
              const selected = groupBy === g;
              return (
                <button
                  key={g}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onGroupByChange(g)}
                  className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors ${
                    selected ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {g === 'DEPARTMENT' ? 'Departments' : g === 'BRANCH' ? 'Branches' : 'Teams'}
                </button>
              );
            })}
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-0">
        {items.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-border rounded-lg text-xs text-muted-foreground">
            {loading ? 'Loading organizational breakdown...' : `No active ${groupBy.toLowerCase()} records in scope.`}
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="Organizational attendance comparison table"
            className="overflow-x-auto max-h-[340px] border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-muted/90 backdrop-blur-xs text-muted-foreground border-b border-border z-10">
                <tr>
                  <th scope="col" className="py-2.5 px-3 font-medium">Unit</th>
                  <th scope="col" className="py-2.5 px-2.5 font-medium text-right tabular-nums">Staff</th>
                  <th scope="col" className="py-2.5 px-2.5 font-medium text-right tabular-nums">Present</th>
                  <th scope="col" className="py-2.5 px-2.5 font-medium text-right tabular-nums">Working</th>
                  <th scope="col" className="py-2.5 px-2.5 font-medium text-right tabular-nums">Late</th>
                  <th scope="col" className="py-2.5 px-2.5 font-medium text-right tabular-nums">Absent / Leave</th>
                  <th scope="col" className="py-2.5 px-2.5 font-medium text-right tabular-nums">Actual / Target</th>
                  <th scope="col" className="py-2.5 px-3 font-medium text-right tabular-nums">Att. Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {items.map((u) => {
                  const actualHrs = Math.round((u.actualWorkMinutes / 60) * 10) / 10;
                  const targetHrs = Math.round((u.expectedWorkMinutes / 60) * 10) / 10;
                  return (
                    <tr
                      key={u.id}
                      onClick={() => onSelectUnit?.(u.id, groupBy)}
                      className={onSelectUnit ? 'hover:bg-surface-hover cursor-pointer transition-colors' : undefined}
                    >
                      <td className="py-2.5 px-3 font-medium text-foreground">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate max-w-[160px]">{u.name}</span>
                          {u.understaffedShiftsCount != null && u.understaffedShiftsCount > 0 && (
                            <Badge variant="destructive" className="gap-1">
                              <AlertTriangle className="w-3 h-3" /> {u.understaffedShiftsCount} short
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums text-muted-foreground">
                        {u.scheduledCount} / {u.totalEmployees}
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums font-medium text-foreground">
                        {u.presentCount}
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums text-success font-medium">
                        {u.currentlyWorkingCount}
                        {u.onBreakCount > 0 && (
                          <span className="text-warning text-[11px] ml-1">({u.onBreakCount} brk)</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums text-warning">
                        {u.lateArrivalsCount}
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums text-muted-foreground">
                        {u.absentCount} / {u.approvedLeaveCount}
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums text-muted-foreground">
                        {actualHrs}h / {targetHrs}h
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-medium">
                        {u.attendanceRate != null ? (
                          <span className={u.attendanceRate >= 90 ? 'text-success' : u.attendanceRate >= 75 ? 'text-warning' : 'text-destructive'}>
                            {u.attendanceRate}%
                          </span>
                        ) : (
                          <span className="text-muted-foreground">N/A</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
