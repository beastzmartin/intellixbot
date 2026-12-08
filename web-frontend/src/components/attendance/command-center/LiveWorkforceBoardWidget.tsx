'use client';

import React, { useMemo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Eye,
  Globe,
  MapPin,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  AttendanceLiveWorkforceBoardResponse,
  AttendanceLiveWorkforceRow,
} from '@/lib/api/hr.api';

interface Props {
  data: AttendanceLiveWorkforceBoardResponse | null | undefined;
  activeStatus: string;
  loading?: boolean;
  onStatusChange: (liveStatus: string) => void;
  onPageChange: (page: number) => void;
  onInspectEmployee: (employeeId: string) => void;
}

const LIVE_TABS = [
  { key: 'ALL', label: 'All', countKey: 'totalRows' },
  { key: 'WORKING', label: 'Working', countKey: 'workingCount' },
  { key: 'ON_BREAK', label: 'On break', countKey: 'onBreakCount' },
  { key: 'CHECKED_OUT', label: 'Checked out', countKey: 'checkedOutCount' },
  { key: 'LATE', label: 'Late', countKey: 'lateCount' },
  { key: 'NOT_CHECKED_IN', label: 'Not checked in', countKey: 'notCheckedInCount' },
  { key: 'ABSENT', label: 'Absent', countKey: 'absentCount' },
  { key: 'ON_LEAVE', label: 'On leave', countKey: 'onLeaveCount' },
  { key: 'REMOTE', label: 'Remote / WFH', countKey: 'remoteCount' },
  { key: 'FIELD', label: 'Field', countKey: 'fieldCount' },
  { key: 'EXCEPTION', label: 'Exceptions', countKey: 'exceptionCount' },
];

function liveBadge(row: AttendanceLiveWorkforceRow): { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary' | 'outline' } {
  if (row.liveState === 'WORKING') return { label: 'Working', variant: 'success' };
  if (row.liveState === 'ON_BREAK') return { label: 'On break', variant: 'warning' };
  if (row.liveState === 'CHECKED_OUT') return { label: 'Checked out', variant: 'secondary' };
  if (row.liveState === 'AWAITING_SHIFT') return { label: 'Awaiting shift', variant: 'outline' };
  if (row.liveState === 'MISSING_PUNCH') return { label: 'Missing punch', variant: 'destructive' };
  if (row.liveState === 'PENDING_VERIFICATION') return { label: 'Pending verification', variant: 'warning' };
  if (row.dailyStatus === 'ON_LEAVE') return { label: 'On leave', variant: 'outline' };
  if (row.dailyStatus === 'ABSENT') return { label: 'Absent', variant: 'destructive' };
  if (row.dailyStatus === 'HOLIDAY' || row.dailyStatus === 'WEEKLY_OFF') {
    return { label: row.dailyStatus === 'HOLIDAY' ? 'Holiday' : 'Weekly off', variant: 'secondary' };
  }
  return { label: 'Not checked in', variant: 'outline' };
}

function formatDuration(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function LiveWorkforceBoardWidget({
  data,
  activeStatus,
  loading,
  onStatusChange,
  onPageChange,
  onInspectEmployee,
}: Props) {
  const counts = data?.summary || {};
  const items = data?.items || [];
  const pagination = data?.pagination;

  const serverNowMs = useMemo(() => {
    const parsed = data?.serverTimestamp ? Date.parse(data.serverTimestamp) : NaN;
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }, [data?.serverTimestamp]);

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="pb-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <UserCheck className="w-4 h-4 text-primary" />
              Live Workforce Presence
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
              Operational date: {data?.dateKey || '—'} · {counts.totalRows ?? 0} scoped employees
            </p>
          </div>
          {loading && <span className="text-[11px] text-muted-foreground">Updating...</span>}
        </div>

        {/* Accessible non-wrapping scrollable status tabs */}
        <div
          role="tablist"
          aria-label="Filter live workforce by presence state"
          className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar"
        >
          {LIVE_TABS.map((tab) => {
            const selected = (activeStatus || 'ALL') === tab.key;
            const count = counts[tab.countKey] ?? 0;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onStatusChange(tab.key)}
                className={`shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                  selected
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background text-muted-foreground border-border hover:bg-surface-hover hover:text-foreground'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1 rounded text-[10px] tabular-nums ${
                    selected ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </CardHeader>

      <CardContent className="flex-1 flex flex-col justify-between gap-3 pt-0">
        {items.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-border rounded-lg text-xs text-muted-foreground">
            {loading ? 'Loading workforce roster...' : 'No employees match the selected live state and filters.'}
          </div>
        ) : (
          <div className="divide-y divide-border border border-border rounded-lg overflow-hidden">
            {items.map((row) => {
              const badge = liveBadge(row);
              const activeSessionMins =
                row.activeSessionStartedAt && (row.liveState === 'WORKING' || row.liveState === 'ON_BREAK')
                  ? Math.max(0, Math.round((serverNowMs - Date.parse(row.activeSessionStartedAt)) / 60_000))
                  : null;
              return (
                <div
                  key={row.employeeId}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 bg-surface hover:bg-surface-hover/70 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-foreground truncate">{row.fullName}</span>
                      {row.employeeCode && (
                        <span className="text-[11px] text-muted-foreground tabular-nums">{row.employeeCode}</span>
                      )}
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                      {row.lateMinutes > 0 && <Badge variant="warning">+{row.lateMinutes}m late</Badge>}
                      {(row.workMode === 'REMOTE' || row.workMode === 'HYBRID') && (
                        <Badge variant="outline" className="gap-1">
                          <Globe className="w-3 h-3" /> {row.workMode}
                        </Badge>
                      )}
                      {row.workMode === 'FIELD' && (
                        <Badge variant="outline" className="gap-1">
                          <MapPin className="w-3 h-3" /> Field
                        </Badge>
                      )}
                      {(row.openExceptionCount > 0 || row.verificationStatus === 'FLAGGED' || row.verificationStatus === 'REVIEW_REQUIRED') && (
                        <Badge variant="destructive" className="gap-1">
                          <ShieldAlert className="w-3 h-3" /> Review ({row.openExceptionCount || 1})
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span>{row.departmentName || 'No department'}</span>
                      {row.branchName && <span>· {row.branchName}</span>}
                      {row.assignedShift?.startTime && (
                        <span className="tabular-nums">
                          · {row.assignedShift.name} ({row.assignedShift.startTime}–{row.assignedShift.endTime})
                        </span>
                      )}
                      {row.managerName && <span>· Mgr: {row.managerName}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 justify-between sm:justify-end">
                    <div className="text-right text-[11px] text-muted-foreground tabular-nums space-y-0.5">
                      <div className="flex items-center gap-2 justify-end">
                        <span>
                          In:{' '}
                          <strong className="text-foreground font-medium">
                            {row.firstCheckInAt
                              ? new Date(row.firstCheckInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                              : '—'}
                          </strong>
                        </span>
                        <span>
                          Out:{' '}
                          <strong className="text-foreground font-medium">
                            {row.latestCheckOutAt
                              ? new Date(row.latestCheckOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                              : '—'}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2 justify-end">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatDuration(row.liveWorkMinutes)}
                          {activeSessionMins != null && row.liveState === 'WORKING' && ` (${formatDuration(activeSessionMins)} active)`}
                        </span>
                        {row.breakDurationMinutes > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <Coffee className="w-3 h-3" />
                            {row.breakDurationMinutes}m
                          </span>
                        )}
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onInspectEmployee(row.employeeId)}
                      aria-label={`Inspect ${row.fullName} attendance timeline`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Details
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
            <span className="tabular-nums">
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} employees)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pagination.page <= 1}
                onClick={() => onPageChange(pagination.page - 1)}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pagination.page >= pagination.totalPages}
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
