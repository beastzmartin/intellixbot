'use client';

import React from 'react';
import { ArrowRight, AlertTriangle, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import type { AttendanceComparisonStateDto } from '@/lib/api/hr.api';
import { Badge } from '@/components/ui/Badge';

function formatTime(iso?: string | null): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(11, 16) + ' UTC';
}

function formatMinutes(mins?: number | null): string {
  const m = Number(mins || 0);
  const sign = m < 0 ? '-' : '';
  const abs = Math.abs(m);
  const h = Math.floor(abs / 60);
  const rem = abs % 60;
  return `${sign}${h}h ${String(rem).padStart(2, '0')}m`;
}

export interface BeforeAfterComparisonCardProps {
  before?: AttendanceComparisonStateDto | null;
  after?: AttendanceComparisonStateDto | null;
  deltas?: Record<string, any> | null;
  period?: { periodKey: string; status: string; isLocked: boolean; isClosing: boolean; version?: number | null } | null;
  makerChecker?: { requiresApproval: boolean; reasons: string[] } | null;
  isStale?: boolean;
}

export function BeforeAfterComparisonCard({
  before,
  after,
  deltas,
  period,
  makerChecker,
  isStale,
}: BeforeAfterComparisonCardProps) {
  if (!before && !after) {
    return (
      <div className="rounded-lg border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
        Select an entry or run preview to inspect the server-calculated before and after comparison.
      </div>
    );
  }

  const rows: Array<{ label: string; prev: string; next: string; delta?: string }> = [
    {
      label: 'Status & Work Mode',
      prev: before ? `${before.status} · ${before.workMode}` : 'None',
      next: after ? `${after.status} · ${after.workMode}` : 'Unchanged',
    },
    {
      label: 'Check-In / Check-Out',
      prev: before ? `${formatTime(before.checkInAt)} → ${formatTime(before.checkOutAt)}` : '--:-- → --:--',
      next: after ? `${formatTime(after.checkInAt)} → ${formatTime(after.checkOutAt)}` : '--:-- → --:--',
    },
    {
      label: 'Worked / Expected',
      prev: before ? `${formatMinutes(before.workMinutes)} / ${formatMinutes(before.expectedMinutes)}` : '0h 00m',
      next: after ? `${formatMinutes(after.workMinutes)} / ${formatMinutes(after.expectedMinutes)}` : '0h 00m',
      delta: deltas?.workMinutesDelta !== undefined && deltas.workMinutesDelta !== 0
        ? `${deltas.workMinutesDelta > 0 ? '+' : ''}${deltas.workMinutesDelta}m`
        : undefined,
    },
    {
      label: 'Break (Paid / Unpaid)',
      prev: before ? `${before.breakMinutes}m (${before.paidBreakMinutes}p / ${before.unpaidBreakMinutes}u)` : '0m',
      next: after ? `${after.breakMinutes}m (${after.paidBreakMinutes}p / ${after.unpaidBreakMinutes}u)` : '0m',
    },
    {
      label: 'Late / Early / Undertime',
      prev: before ? `${before.lateMinutes}m / ${before.earlyLeaveMinutes}m / ${before.undertimeMinutes}m` : '0m',
      next: after ? `${after.lateMinutes}m / ${after.earlyLeaveMinutes}m / ${after.undertimeMinutes}m` : '0m',
    },
    {
      label: 'Overtime (Approved)',
      prev: before ? `${before.overtimeMinutes}m (${before.approvedOvertimeMinutes}m)` : '0m',
      next: after ? `${after.overtimeMinutes}m (${after.approvedOvertimeMinutes}m)` : '0m',
      delta: deltas?.overtimeMinutesDelta !== undefined && deltas.overtimeMinutesDelta !== 0
        ? `${deltas.overtimeMinutesDelta > 0 ? '+' : ''}${deltas.overtimeMinutesDelta}m`
        : undefined,
    },
    {
      label: 'Payable Units',
      prev: before ? `${Number(before.payableUnits).toFixed(2)}` : '0.00',
      next: after ? `${Number(after.payableUnits).toFixed(2)}` : '0.00',
      delta: deltas?.payableUnitsDelta !== undefined && deltas.payableUnitsDelta !== 0
        ? `${deltas.payableUnitsDelta > 0 ? '+' : ''}${Number(deltas.payableUnitsDelta).toFixed(2)}`
        : undefined,
    },
  ];

  if (after?.payrollImpactEstimate || before?.payrollImpactEstimate) {
    const estPrev = before?.payrollImpactEstimate;
    const estNext = after?.payrollImpactEstimate;
    rows.push({
      label: 'Estimated Daily Pay Impact',
      prev: estPrev ? `${estPrev.currency} ${estPrev.estimatedPay.toFixed(2)}` : '—',
      next: estNext ? `${estNext.currency} ${estNext.estimatedPay.toFixed(2)}` : '—',
      delta: deltas?.payrollImpactDelta != null && deltas.payrollImpactDelta !== 0
        ? `${deltas.payrollImpactDelta > 0 ? '+' : ''}${Number(deltas.payrollImpactDelta).toFixed(2)}`
        : undefined,
    });
  }

  return (
    <div className="space-y-3">
      {isStale && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">Attendance record changed since submission</p>
            <p className="text-muted-foreground mt-0.5">
              Approving will be rejected as stale until the requester reviews the current record and resubmits.
            </p>
          </div>
        </div>
      )}

      {period && (period.isLocked || period.isClosing) && (
        <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Lock className="h-3.5 w-3.5" />
            Period {period.periodKey}: {period.status}
          </span>
          <Badge variant={period.isLocked ? 'destructive' : 'outline'}>
            {period.isLocked ? 'Locked for Payroll' : 'Closing Review'}
          </Badge>
        </div>
      )}

      {makerChecker && (
        <div
          className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
            makerChecker.requiresApproval
              ? 'border-blue-500/30 bg-blue-500/5 text-foreground'
              : 'border-border bg-muted/20 text-muted-foreground'
          }`}
        >
          {makerChecker.requiresApproval ? (
            <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <p className="font-medium text-foreground">
              {makerChecker.requiresApproval
                ? 'Maker-Checker Approval Required'
                : 'Direct Execution Allowed Under Policy'}
            </p>
            {makerChecker.reasons?.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                {makerChecker.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-left text-muted-foreground border-b border-border">
            <tr>
              <th className="py-2 px-3 font-medium">Metric</th>
              <th className="py-2 px-3 font-medium">Before</th>
              <th className="py-2 px-3 font-medium w-6" aria-hidden />
              <th className="py-2 px-3 font-medium">After Preview</th>
              <th className="py-2 px-3 font-medium text-right">Delta</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {rows.map((r) => (
              <tr key={r.label} className="hover:bg-muted/20">
                <td className="py-2 px-3 font-medium text-foreground">{r.label}</td>
                <td className="py-2 px-3 text-muted-foreground">{r.prev}</td>
                <td className="py-2 px-1 text-muted-foreground">
                  <ArrowRight className="h-3 w-3" />
                </td>
                <td className="py-2 px-3 font-medium text-foreground">{r.next}</td>
                <td className="py-2 px-3 text-right font-medium text-foreground">{r.delta || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(after?.shiftName || after?.policyVersion) && (
        <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground px-1 tabular-nums">
          {after.shiftName && (
            <span>
              Shift: <strong className="text-foreground">{after.shiftName}</strong>
              {after.shiftVersion ? ` v${after.shiftVersion}` : ''}
            </span>
          )}
          {after.policyVersion != null && (
            <span>
              Policy Version: <strong className="text-foreground">v{after.policyVersion}</strong>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
