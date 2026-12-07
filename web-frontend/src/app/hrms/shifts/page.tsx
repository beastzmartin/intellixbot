'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  Clock,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrApi } from '@/lib/api/hr.api';
import { hrmsApi, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { Button } from '@/components/ui/Button';
import { ShiftTemplatesTab } from '@/components/hrms/scheduling/ShiftTemplatesTab';
import { RosterPlannerTab } from '@/components/hrms/scheduling/RosterPlannerTab';
import { RotationsTab } from '@/components/hrms/scheduling/RotationsTab';
import { StaffingOpenShiftsTab } from '@/components/hrms/scheduling/StaffingOpenShiftsTab';
import { SchedulingRequestsAvailabilityTab } from '@/components/hrms/scheduling/SchedulingRequestsAvailabilityTab';
import { OverviewConflictsSettingsTab } from '@/components/hrms/scheduling/OverviewConflictsSettingsTab';
import { cn } from '@/lib/utils';

type SchedulingTab = 'roster' | 'templates' | 'rotations' | 'staffing' | 'requests' | 'insights';

function getMondayKey(d = new Date()): string {
  const c = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = c.getUTCDay() || 7;
  c.setUTCDate(c.getUTCDate() - (day - 1));
  return c.toISOString().slice(0, 10);
}

export default function HrmsShiftsAndSchedulingPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<SchedulingTab>('roster');
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canManage =
    hasPermission('hrms.shifts.manage') || hasPermission('attendance.manage') || hasPermission('hrms.settings.manage');
  const canApproveRequests =
    hasPermission('hrms.workforce.approve') || hasPermission('attendance.approve') || canManage;

  const [filters, setFilters] = useState({
    from: getMondayKey(),
    view: 'weekly' as 'daily' | 'weekly' | 'monthly',
    groupBy: 'employee' as 'employee' | 'team' | 'department' | 'branch' | 'shift',
    departmentId: '',
    branchId: '',
    teamId: '',
    shiftId: '',
    search: '',
    page: 1,
  });

  // Domain state
  const [roster, setRoster] = useState<any | null>(null);
  const [shifts, setShifts] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [patterns, setPatterns] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [teams, setTeams] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);
  const [requirements, setRequirements] = useState<any[]>([]);
  const [coverage, setCoverage] = useState<any | null>(null);
  const [openShifts, setOpenShifts] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [myAvailability, setMyAvailability] = useState<any | null>(null);
  const [teamAvailability, setTeamAvailability] = useState<any[]>([]);
  const [conflicts, setConflicts] = useState<any | null>(null);
  const [analytics, setAnalytics] = useState<any | null>(null);
  const [configData, setConfigData] = useState<any | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('tab');
    if (t && ['roster', 'templates', 'rotations', 'staffing', 'requests', 'insights'].includes(t)) {
      setTab(t as SchedulingTab);
    } else if (t === 'conflicts') {
      setTab('insights');
    }
  }, []);

  const showNotice = useCallback((type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const sub = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(sub);
      if (!sub.available || sub.isPersonal || sub.access === 'BLOCKED') {
        setLoading(false);
        return;
      }

      const [
        rosterRes,
        shiftsRes,
        assignRes,
        rotRes,
        dirRes,
        orgRes,
        polRes,
        reqListRes,
        covRes,
        openRes,
        wfReqRes,
        myAvailRes,
        teamAvailRes,
        confRes,
        anaRes,
        cfgRes,
      ] = await Promise.all([
        hrmsApi
          .getWeeklyRoster(activeWorkspaceId, {
            from: filters.from,
            view: filters.view,
            groupBy: filters.groupBy,
            departmentId: filters.departmentId || undefined,
            branchId: filters.branchId || undefined,
            teamId: filters.teamId || undefined,
            shiftId: filters.shiftId || undefined,
            search: filters.search || undefined,
            page: filters.page,
            limit: 50,
          })
          .catch(() => null),
        hrmsApi.listShifts(activeWorkspaceId).catch(() => []),
        hrmsApi.listShiftAssignments(activeWorkspaceId).catch(() => []),
        hrmsApi.listRotationPatterns(activeWorkspaceId).catch(() => []),
        hrmsApi.listEmployees(activeWorkspaceId, { page: 1, pageSize: 200 }).catch(() => ({ items: [] })),
        hrmsApi.getStructure(activeWorkspaceId).catch(() => ({ departments: [], branches: [], teams: [] })),
        hrApi.listAttendancePolicies(activeWorkspaceId, { status: 'ACTIVE' }).catch(() => ({ policies: [] })),
        hrmsApi.listStaffingRequirements(activeWorkspaceId).catch(() => []),
        hrmsApi
          .getStaffingCoverage(activeWorkspaceId, {
            from: filters.from,
            departmentId: filters.departmentId || undefined,
            branchId: filters.branchId || undefined,
          })
          .catch(() => null),
        hrmsApi.listOpenShifts(activeWorkspaceId, { from: filters.from }).catch(() => []),
        hrmsApi.listWorkforceRequests(activeWorkspaceId, {}).catch(() => []),
        hrmsApi.getMyAvailability(activeWorkspaceId).catch(() => null),
        canManage ? hrmsApi.listTeamAvailability(activeWorkspaceId).catch(() => []) : Promise.resolve([]),
        hrmsApi.getSchedulingConflicts(activeWorkspaceId, { from: filters.from }).catch(() => null),
        hrmsApi.getSchedulingAnalytics(activeWorkspaceId, { from: filters.from }).catch(() => null),
        hrmsApi.getSchedulingConfig(activeWorkspaceId).catch(() => null),
      ]);

      setRoster(rosterRes);
      setShifts(shiftsRes);
      setAssignments(assignRes);
      setPatterns(rotRes);
      setEmployees(dirRes.items || []);
      setDepartments((orgRes as any).departments || []);
      setBranches((orgRes as any).branches || []);
      setTeams((orgRes as any).teams || []);
      setPolicies((polRes as any).policies || []);
      setRequirements(reqListRes);
      setCoverage(covRes);
      setOpenShifts(openRes);
      setRequests(wfReqRes);
      setMyAvailability(myAvailRes);
      setTeamAvailability(teamAvailRes);
      setConflicts(confRes);
      setAnalytics(anaRes);
      setConfigData(cfgRes);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to load scheduling workspace' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, filters, canManage]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const shiftRange = (dir: -1 | 1) => {
    const stepDays = filters.view === 'daily' ? 1 : filters.view === 'monthly' ? 28 : 7;
    const cur = new Date(`${filters.from}T00:00:00.000Z`);
    cur.setUTCDate(cur.getUTCDate() + dir * stepDays);
    setFilters((prev) => ({ ...prev, from: cur.toISOString().slice(0, 10), page: 1 }));
  };

  if (!activeWorkspaceId) {
    return (
      <div className="mx-auto max-w-7xl p-6 text-sm text-muted-foreground">
        Select an organizational workspace to manage shifts and rosters.
      </div>
    );
  }

  const tabs: Array<{ id: SchedulingTab; label: string; icon: React.ComponentType<any>; badge?: number }> = [
    { id: 'roster', label: 'Roster Planner', icon: CalendarDays, badge: roster?.draftCount || undefined },
    { id: 'templates', label: 'Shift Templates', icon: Clock, badge: shifts.length || undefined },
    { id: 'rotations', label: 'Rotations & Rules', icon: Repeat, badge: patterns.length || undefined },
    { id: 'staffing', label: 'Staffing & Open Shifts', icon: Users, badge: coverage?.understaffedCount || undefined },
    {
      id: 'requests',
      label: 'Swaps & Availability',
      icon: ShieldCheck,
      badge: requests.filter((r) => r.status === 'PENDING').length || undefined,
    },
    { id: 'insights', label: 'Conflicts & Analytics', icon: BarChart3, badge: conflicts?.counts?.total || undefined },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <HrmsPageHeader
        title="Workforce Scheduling & Shift Engine"
        subtitle="Enterprise multi-segment split shifts, cross-midnight reconciliation, deterministic rotations, draft/publish rosters, staffing coverage, and peer-accepted swaps."
        actions={
          <Button size="sm" variant="outline" onClick={() => void loadWorkspaceData()} loading={loading}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        }
      />

      {subState && <HrmsAccessBanner state={subState} />}

      {notice && (
        <div
          className={cn(
            'flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs',
            notice.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
          )}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="font-medium hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {(!subState || (subState.available && !subState.isPersonal && subState.access !== 'BLOCKED')) && (
        <>
          <nav className="flex flex-wrap gap-1 border-b border-border pb-2" aria-label="Scheduling workspace sections">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                  {t.badge !== undefined && t.badge > 0 && (
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                        active ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-foreground',
                      )}
                    >
                      {t.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {tab === 'roster' && (
            <RosterPlannerTab
              workspaceId={activeWorkspaceId}
              roster={roster}
              departments={departments}
              branches={branches}
              teams={teams}
              employees={employees}
              canManage={canManage}
              filters={filters}
              onFiltersChange={(next) => setFilters((p) => ({ ...p, ...next }))}
              onShiftRange={shiftRange}
              onRefresh={loadWorkspaceData}
              onNotify={showNotice}
            />
          )}

          {tab === 'templates' && (
            <ShiftTemplatesTab
              workspaceId={activeWorkspaceId}
              shifts={shifts}
              branches={branches}
              departments={departments}
              policies={policies}
              canManage={canManage}
              onRefresh={loadWorkspaceData}
              onNotify={showNotice}
            />
          )}

          {tab === 'rotations' && (
            <RotationsTab
              workspaceId={activeWorkspaceId}
              patterns={patterns}
              assignments={assignments}
              shifts={shifts}
              employees={employees}
              departments={departments}
              branches={branches}
              teams={teams}
              canManage={canManage}
              onRefresh={loadWorkspaceData}
              onNotify={showNotice}
            />
          )}

          {tab === 'staffing' && (
            <StaffingOpenShiftsTab
              workspaceId={activeWorkspaceId}
              requirements={requirements}
              coverage={coverage}
              openShifts={openShifts}
              shifts={shifts}
              departments={departments}
              branches={branches}
              canManage={canManage}
              onRefresh={loadWorkspaceData}
              onNotify={showNotice}
            />
          )}

          {tab === 'requests' && (
            <SchedulingRequestsAvailabilityTab
              workspaceId={activeWorkspaceId}
              requests={requests}
              shifts={shifts}
              employees={employees}
              myAvailability={myAvailability}
              teamAvailability={teamAvailability}
              canApprove={canApproveRequests}
              onRefresh={loadWorkspaceData}
              onNotify={showNotice}
            />
          )}

          {tab === 'insights' && (
            <OverviewConflictsSettingsTab
              workspaceId={activeWorkspaceId}
              analytics={analytics}
              conflicts={conflicts}
              configData={configData}
              canManage={canManage}
              onRefresh={loadWorkspaceData}
              onNotify={showNotice}
            />
          )}
        </>
      )}
    </div>
  );
}
