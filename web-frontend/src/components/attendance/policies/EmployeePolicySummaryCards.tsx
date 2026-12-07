'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ShieldCheck, Clock, Users, AlertTriangle } from 'lucide-react';
import {
  hrApi,
  MyAttendanceAllowancesResponse,
  TeamPolicyOverviewResponse,
} from '@/lib/api/hr.api';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';

export function EmployeePolicySummaryCards({
  workspaceId,
  showTeamOverview,
  refreshNonce,
}: {
  workspaceId: string;
  showTeamOverview: boolean;
  refreshNonce?: number;
}) {
  const [mine, setMine] = useState<MyAttendanceAllowancesResponse | null>(null);
  const [team, setTeam] = useState<TeamPolicyOverviewResponse | null>(null);
  const [showTeamTable, setShowTeamTable] = useState(false);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    hrApi
      .getMyAttendancePolicyAllowances(workspaceId)
      .then((res) => {
        if (!cancelled) setMine(res);
      })
      .catch(() => null);
    if (showTeamOverview) {
      hrApi
        .getTeamAttendancePolicyOverview(workspaceId)
        .then((res) => {
          if (!cancelled) setTeam(res);
        })
        .catch(() => null);
    }
    return () => {
      cancelled = true;
    };
  }, [workspaceId, showTeamOverview, refreshNonce]);

  if (!mine?.effectivePolicy && !team) return null;

  const pol = mine?.effectivePolicy;
  const al = mine?.allowances;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {pol && al && (
        <Card>
          <CardHeader className="pb-3 flex flex-row items-start justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-muted-foreground" />
                <span>My Attendance Policy & Allowances</span>
              </CardTitle>
              <CardDescription className="text-xs mt-0.5">
                {pol.policyName || 'Workspace Default Policy'} (v{pol.policyVersion ?? 1} · {pol.scopeType})
              </CardDescription>
            </div>
            <Link href="/attendance/settings" className="text-[11px] font-medium underline underline-offset-4 text-muted-foreground hover:text-foreground">
              Policy Details
            </Link>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline" className="text-[10px]">
                <Clock className="w-3 h-3 mr-1" /> Grace: {pol.graceMinutes}m
              </Badge>
              <Badge variant="outline" className="text-[10px]">
                Mode: {pol.workModeScheduleType || 'SHIFT_BASED'}
              </Badge>
              {pol.punchRoundingIntervalMinutes > 0 && (
                <Badge variant="outline" className="text-[10px]">
                  Rounding: {pol.punchRoundingIntervalMinutes}m ({pol.punchRoundingDirection})
                </Badge>
              )}
              <Badge variant="secondary" className="text-[10px]">
                Paid Break: {al.paidBreakMinutesAllowance}m
              </Badge>
              {al.progressiveWarningLevel && (
                <Badge variant="warning" className="text-[10px]">
                  Warning: {al.progressiveWarningLevel.replace('_', ' ')}
                </Badge>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-[10px] text-muted-foreground">Late Count (Mo)</div>
                <div className="font-semibold tabular-nums mt-0.5">
                  {al.lateCountThisMonth}
                  {al.allowedLateOccurrencesPerPeriod != null ? ` / ${al.allowedLateOccurrencesPerPeriod}` : ''}
                </div>
              </div>
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-[10px] text-muted-foreground">Late Budget</div>
                <div className="font-semibold tabular-nums mt-0.5">
                  {al.cumulativeLateMinutesThisMonth}m
                  {al.monthlyLateMinuteAllowance != null ? ` / ${al.monthlyLateMinuteAllowance}m` : ''}
                </div>
              </div>
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-[10px] text-muted-foreground">Corrections (Mo)</div>
                <div className="font-semibold tabular-nums mt-0.5">
                  {al.regularizationUsedThisMonth}
                  {al.maxRegularizationRequestsPerMonth != null ? ` / ${al.maxRegularizationRequestsPerMonth}` : ''}
                </div>
              </div>
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-[10px] text-muted-foreground">Active Comp-Off</div>
                <div className="font-semibold tabular-nums mt-0.5">{al.compOffDaysActive}d</div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {showTeamOverview && team && (
        <Card>
          <CardHeader className="pb-3 flex flex-row items-start justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Users className="w-4 h-4 text-muted-foreground" />
                <span>Team Policies & Exceptions (30d)</span>
              </CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Scoped to employees visible under your team or workspace permissions.
              </CardDescription>
            </div>
            {team.employees.length > 0 && (
              <button
                type="button"
                onClick={() => setShowTeamTable((s) => !s)}
                className="text-[11px] font-medium underline underline-offset-4 text-muted-foreground hover:text-foreground"
              >
                {showTeamTable ? 'Hide Roster' : `View Roster (${team.employees.length})`}
              </button>
            )}
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-[10px] text-muted-foreground">Visible Staff</div>
                <div className="font-semibold tabular-nums mt-0.5">{team.summary.totalEmployees}</div>
              </div>
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-[10px] text-muted-foreground">Open Exceptions</div>
                <div className="font-semibold tabular-nums mt-0.5 flex items-center gap-1">
                  {team.summary.openExceptions > 0 && <AlertTriangle className="w-3 h-3 text-amber-500" />}
                  {team.summary.openExceptions}
                </div>
              </div>
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-[10px] text-muted-foreground">Active Waivers</div>
                <div className="font-semibold tabular-nums mt-0.5">{team.summary.activeWaivers}</div>
              </div>
            </div>

            {showTeamTable && (
              <div tabIndex={0} role="region" aria-labelledby="team-pol-roster-cap" className="overflow-x-auto max-h-48 border border-border rounded">
                <table className="w-full text-[11px] text-left">
                  <caption id="team-pol-roster-cap" className="sr-only">Team member applied attendance policies and 30 day exceptions</caption>
                  <thead className="bg-muted/40 border-b border-border text-muted-foreground sticky top-0">
                    <tr>
                      <th className="p-2">Employee</th>
                      <th className="p-2">Applied Policy</th>
                      <th className="p-2">30d Lates / Flags</th>
                      <th className="p-2">Waivers</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {team.employees.map((row) => (
                      <tr key={row.employee.id}>
                        <td className="p-2 font-medium">{row.employee.fullName}</td>
                        <td className="p-2">{row.appliedPolicy.policyName} (v{row.appliedPolicy.policyVersion ?? 1})</td>
                        <td className="p-2 font-mono">{row.stats30d.lateDays} late · {row.stats30d.policyFlags} flags</td>
                        <td className="p-2">{row.activeWaivers.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
