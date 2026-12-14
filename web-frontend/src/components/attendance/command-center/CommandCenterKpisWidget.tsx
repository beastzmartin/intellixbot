'use client';

import React from 'react';
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  Clock,
  Coffee,
  Globe,
  Info,
  MapPin,
  ShieldAlert,
  Timer,
  Users,
} from 'lucide-react';
import { AttendanceCommandCenterMetricsSummary } from '@/lib/api/hr.api';

interface Props {
  summary: AttendanceCommandCenterMetricsSummary | null | undefined;
  loading?: boolean;
  isSelfServiceOnly?: boolean;
  onSelectLiveFilter?: (liveStatus: string) => void;
}

function MetricCard({
  label,
  value,
  sublabel,
  tone = 'neutral',
  tooltip,
  onClick,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  tooltip?: string;
  onClick?: () => void;
}) {
  const toneStyle =
    tone === 'success'
      ? {
          card: 'border-emerald-200/80 from-emerald-50 dark:border-emerald-400/20 dark:from-emerald-500/[0.12]',
          bar: 'bg-emerald-500',
        }
      : tone === 'warning'
        ? {
            card: 'border-amber-200/80 from-amber-50 dark:border-amber-400/20 dark:from-amber-500/[0.12]',
            bar: 'bg-amber-500',
          }
        : tone === 'danger'
          ? {
              card: 'border-rose-200/80 from-rose-50 dark:border-rose-400/20 dark:from-rose-500/[0.12]',
              bar: 'bg-rose-500',
            }
          : tone === 'info'
            ? {
                card: 'border-indigo-200/80 from-indigo-50 dark:border-indigo-400/20 dark:from-indigo-500/[0.12]',
                bar: 'bg-indigo-500',
              }
            : {
                card: 'border-border from-muted/40 dark:from-surface-elevated/40',
                bar: 'bg-border-strong',
              };

  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`group relative overflow-hidden text-left bg-surface bg-gradient-to-br to-transparent border rounded-[14px] p-3.5 shadow-card ${toneStyle.card} ${
        onClick
          ? 'transition-[box-shadow,transform] duration-150 ease-unslop hover:-translate-y-px hover:shadow-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
          : ''
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-xs font-medium text-muted-foreground truncate">{label}</span>
        {tooltip && (
          <span title={tooltip} aria-label={tooltip} className="text-muted-foreground/70 hover:text-foreground shrink-0">
            <Info className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
      <div className="mt-1.5 text-xl font-bold text-foreground tabular-nums leading-tight">{value}</div>
      {sublabel && <div className="mt-1 text-[11px] text-muted-foreground tabular-nums truncate">{sublabel}</div>}
      <span aria-hidden className={`absolute inset-x-0 bottom-0 h-0.5 opacity-40 transition-opacity duration-150 group-hover:opacity-80 ${toneStyle.bar}`} />
    </Wrapper>
  );
}

export function CommandCenterKpisWidget({
  summary,
  loading,
  isSelfServiceOnly,
  onSelectLiveFilter,
}: Props) {
  if (loading && !summary) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-24 bg-muted/40 border border-border rounded-[14px] animate-pulse" />
        ))}
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4 text-xs text-muted-foreground">
        Attendance summary metrics are unavailable for the current selection.
      </div>
    );
  }

  const sem = summary.metricSemantics || {};
  const attRateStr = summary.attendanceRate != null ? `${summary.attendanceRate}%` : 'N/A';
  const adherenceStr = summary.scheduleAdherence != null ? `${summary.scheduleAdherence}%` : 'N/A';

  return (
    <div className="space-y-3">
      {/* Band 1: Core Workforce & Live Session Headcounts */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <MetricCard
          label={isSelfServiceOnly ? 'Scheduled Days' : 'Scheduled Workforce'}
          value={summary.scheduledWorkforce}
          sublabel={`${summary.totalActiveEmployees} active`}
          tooltip={sem.scheduledWorkforce?.definition || 'Eligible employees scheduled on date(s)'}
          onClick={onSelectLiveFilter ? () => onSelectLiveFilter('SCHEDULED') : undefined}
        />
        <MetricCard
          label="Attendance Rate"
          value={attRateStr}
          sublabel={
            summary.attendanceRateDenominator > 0
              ? `${summary.presentEmployees} / ${summary.attendanceRateDenominator} scheduled`
              : '0 scheduled (N/A)'
          }
          tone={
            summary.attendanceRate == null
              ? 'neutral'
              : summary.attendanceRate >= 90
                ? 'success'
                : summary.attendanceRate >= 75
                  ? 'warning'
                  : 'danger'
          }
          tooltip={sem.attendanceRate?.definition}
          onClick={onSelectLiveFilter ? () => onSelectLiveFilter('PRESENT') : undefined}
        />
        <MetricCard
          label="Currently Working"
          value={summary.currentlyWorking}
          sublabel={`${summary.checkedOutEmployees} checked out`}
          tone="success"
          tooltip={sem.currentlyWorking?.definition || 'Open non-break work sessions'}
          onClick={onSelectLiveFilter ? () => onSelectLiveFilter('WORKING') : undefined}
        />
        <MetricCard
          label="On Break"
          value={summary.employeesOnBreak}
          sublabel={`${summary.presentOnTime} on time`}
          tone={summary.employeesOnBreak > 0 ? 'warning' : 'neutral'}
          tooltip={sem.employeesOnBreak?.definition}
          onClick={onSelectLiveFilter ? () => onSelectLiveFilter('ON_BREAK') : undefined}
        />
        <MetricCard
          label="Late Arrivals"
          value={summary.lateArrivals}
          sublabel={`${summary.earlyDepartures} early leave`}
          tone={summary.lateArrivals > 0 ? 'warning' : 'neutral'}
          tooltip={sem.lateArrivals?.definition}
          onClick={onSelectLiveFilter ? () => onSelectLiveFilter('LATE') : undefined}
        />
        <MetricCard
          label="Absent & Exceptions"
          value={summary.absentEmployees + summary.attendanceExceptions}
          sublabel={`${summary.absentEmployees} absent · ${summary.approvedLeave} leave · ${summary.notYetCheckedIn} pending`}
          tone={summary.absentEmployees > 0 || summary.attendanceExceptions > 0 ? 'danger' : 'neutral'}
          tooltip={sem.absentEmployees?.definition}
          onClick={onSelectLiveFilter ? () => onSelectLiveFilter('EXCEPTION') : undefined}
        />
      </div>

      {/* Band 2: Work Modes, Verification & Hours Strip */}
      <div className="bg-surface border border-border rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <button
            type="button"
            onClick={() => onSelectLiveFilter?.('REMOTE')}
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <Globe className="w-3.5 h-3.5 text-primary-ink" />
            <span>Remote / WFH:</span>
            <strong className="font-semibold text-foreground tabular-nums">{summary.remoteAndWfhEmployees}</strong>
          </button>

          <button
            type="button"
            onClick={() => onSelectLiveFilter?.('FIELD')}
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <MapPin className="w-3.5 h-3.5 text-primary-ink" />
            <span>Field:</span>
            <strong className="font-semibold text-foreground tabular-nums">{summary.fieldEmployees}</strong>
          </button>

          <button
            type="button"
            onClick={() => onSelectLiveFilter?.('ON_DUTY')}
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <Users className="w-3.5 h-3.5" />
            <span>On duty:</span>
            <strong className="font-semibold text-foreground tabular-nums">{summary.onDutyEmployees}</strong>
          </button>

          <button
            type="button"
            onClick={() => onSelectLiveFilter?.('PENDING_VERIFICATION')}
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-warning-ink" />
            <span>Pending reviews:</span>
            <strong className="font-semibold text-foreground tabular-nums">{summary.pendingVerification}</strong>
          </button>

          <button
            type="button"
            onClick={() => onSelectLiveFilter?.('MISSING_PUNCH')}
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-destructive-ink" />
            <span>Missing punches:</span>
            <strong className="font-semibold text-foreground tabular-nums">{summary.missingPunches}</strong>
          </button>

          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <CalendarOff className="w-3.5 h-3.5" />
            <span>Half-day / Leave:</span>
            <strong className="font-semibold text-foreground tabular-nums">
              {summary.halfDayAttendance} / {summary.approvedLeave}
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground" title={sem.scheduleAdherence?.definition}>
            <CheckCircle2 className="w-3.5 h-3.5 text-success-ink" />
            <span>Adherence:</span>
            <strong className="font-semibold text-foreground tabular-nums">{adherenceStr}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Clock className="w-3.5 h-3.5" />
            <span>Hours (Actual / Expected):</span>
            <strong className="font-semibold text-foreground tabular-nums">
              {summary.totalActualWorkingHours}h / {summary.totalExpectedWorkingHours}h
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground" title={sem.approvedOvertimeHours?.definition}>
            <Timer className="w-3.5 h-3.5 text-primary-ink" />
            <span>Approved OT:</span>
            <strong className="font-semibold text-foreground tabular-nums">
              {summary.approvedOvertimeHours}h
            </strong>
            {summary.rawOvertimeHours > summary.approvedOvertimeHours && (
              <span className="text-[11px] text-warning-ink tabular-nums">
                ({summary.rawOvertimeHours}h raw)
              </span>
            )}
          </span>
          {summary.pendingOfflineSync > 0 && (
            <span className="inline-flex items-center gap-1 text-warning-ink tabular-nums">
              <Coffee className="w-3.5 h-3.5" />
              {summary.pendingOfflineSync} offline conflict{summary.pendingOfflineSync === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
