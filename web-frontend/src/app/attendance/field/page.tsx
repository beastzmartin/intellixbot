'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  Briefcase,
  Clock,
  Compass,
  MapPin,
  Navigation,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { GeoMap, MapMarker, MapPlace } from '@/components/location-intel/GeoMap';
import { locationApi, MapConfig } from '@/lib/location-intel/api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import {
  FieldAvailabilityBoardResponse,
  FieldClientVisitItem,
  FieldExceptionsResponse,
  FieldLocationAuthorizationItem,
  FieldOverviewResponse,
  FieldWorkLocationItem,
  hrApi,
} from '@/lib/api/hr.api';
import { FieldLocationsAuthPanel } from '@/components/attendance/field/FieldLocationsAuthPanel';
import { FieldClientVisitsPanel } from '@/components/attendance/field/FieldClientVisitsPanel';
import { FieldTimelinePanel } from '@/components/attendance/field/FieldTimelinePanel';
import { FieldExceptionsPanel } from '@/components/attendance/field/FieldExceptionsPanel';

type FieldTabKey = 'overview' | 'board' | 'locations' | 'visits' | 'timeline' | 'exceptions';

const TABS: Array<{ key: FieldTabKey; label: string }> = [
  { key: 'overview', label: 'Overview & Hours' },
  { key: 'board', label: 'Live Availability' },
  { key: 'locations', label: 'Locations & Authorizations' },
  { key: 'visits', label: 'Client Visits' },
  { key: 'timeline', label: 'Journey Timeline' },
  { key: 'exceptions', label: 'Exceptions & Requests' },
];

const AVAILABILITY_LABEL: Record<string, string> = {
  WORKING_OFFICE: 'Office',
  WORKING_REMOTE: 'Remote',
  WORKING_CLIENT_SITE: 'At client site',
  FIELD_DUTY_ACTIVE: 'Field duty',
  TRAVELLING: 'In transit',
  ON_BREAK: 'On break',
  VISIT_COMPLETED: 'Visit completed',
  AWAITING_NEXT_VISIT: 'Awaiting next visit',
  LOCATION_UNAVAILABLE: 'GPS unavailable',
  OFFLINE: 'Offline queued',
  CHECKED_OUT: 'Checked out',
  EXCEPTION_REVIEW: 'Exception review',
  NOT_CHECKED_IN: 'Not checked in',
};

function fmtHours(mins: number): string {
  const m = Math.max(0, Math.round(mins || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

export default function FieldWorkforcePage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission, activePermissionMatrix } = useWorkspace();
  const isOwner = Boolean(activePermissionMatrix?.isOwner);
  const [activeTab, setActiveTab] = useState<FieldTabKey>('overview');
  const [dateKey, setDateKey] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [availabilityFilter, setAvailabilityFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');

  const [overview, setOverview] = useState<FieldOverviewResponse | null>(null);
  const [board, setBoard] = useState<FieldAvailabilityBoardResponse | null>(null);
  const [locations, setLocations] = useState<FieldWorkLocationItem[]>([]);
  const [authorizations, setAuthorizations] = useState<FieldLocationAuthorizationItem[]>([]);
  const [visits, setVisits] = useState<FieldClientVisitItem[]>([]);
  const [exceptions, setExceptions] = useState<FieldExceptionsResponse | null>(null);
  const [mapConfig, setMapConfig] = useState<MapConfig | null>(null);

  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const canManage = isOwner || hasPermission('attendance.field.manage') || hasPermission('attendance.manage') || hasPermission('location_intel.places_manage');
  const canApprove = isOwner || hasPermission('attendance.approve') || hasPermission('attendance.manage');

  const loadAll = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const [ov, bd, locs, auths, vis, exc] = await Promise.all([
        hrApi.getFieldOverview(activeWorkspaceId, { date: dateKey }),
        hrApi.getFieldBoard(activeWorkspaceId, {
          date: dateKey,
          availabilityState: availabilityFilter === 'ALL' ? undefined : availabilityFilter,
          search: search.trim() || undefined,
        }),
        hrApi.listFieldLocations(activeWorkspaceId),
        hrApi.listFieldAuthorizations(activeWorkspaceId),
        hrApi.listFieldVisits(activeWorkspaceId, { from: dateKey, to: dateKey }),
        hrApi.getFieldExceptions(activeWorkspaceId, { date: dateKey }),
      ]);
      setOverview(ov);
      setBoard(bd);
      setLocations(locs);
      setAuthorizations(auths);
      setVisits(vis);
      setExceptions(exc);
      if (ov.locationIntelligence?.moduleActive) {
        locationApi.config(activeWorkspaceId).then((cfg) => setMapConfig(cfg.map)).catch(() => setMapConfig(null));
      } else {
        setMapConfig(null);
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to load field workforce data.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, dateKey, availabilityFilter, search]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRealtimeRefresh = useCallback(() => {
    void loadAll();
  }, [loadAll]);

  useRealtimeChannel(
    activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null,
    {
      'attendance.record.updated': handleRealtimeRefresh,
      'attendance.work_mode.switched': handleRealtimeRefresh,
      'location.live.changed': handleRealtimeRefresh,
    },
  );

  const handleModeSwitch = async (targetMode: 'OFFICE' | 'FIELD' | 'TRAVEL' | 'WAITING' | 'REMOTE') => {
    if (!activeWorkspaceId) return;
    setSwitching(targetMode);
    try {
      await hrApi.switchWorkMode(activeWorkspaceId, { targetMode });
      setNotice({ type: 'ok', text: `Attendance mode transitioned to ${targetMode.toLowerCase()}.` });
      await loadAll();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Could not switch mode. Ensure you are checked in first.' });
    } finally {
      setSwitching(null);
    }
  };

  if (!activeWorkspaceId) {
    return <div className="p-6 text-xs text-muted-foreground">Select a workspace to manage field operations.</div>;
  }

  const employeesList = (board?.rows || []).map((r) => ({
    id: r.employeeId,
    fullName: r.fullName,
    employeeCode: r.employeeCode,
  }));

  const mapPlaces: MapPlace[] = locations
    .filter((l) => l.status === 'ACTIVE' && l.latitude != null && l.longitude != null)
    .map((l) => ({
      id: l.id,
      name: l.name,
      shape: l.shape === 'POLYGON' ? 'POLYGON' : 'CIRCLE',
      latitude: Number(l.latitude),
      longitude: Number(l.longitude),
      radiusMeters: l.radiusMeters,
      polygon: l.polygon ?? null,
      active: l.geofenceEnabled,
    }));

  const liveMarkers: MapMarker[] = (board?.rows || [])
    .filter((r) => r.liveLocation && r.locationVisibility === 'VISIBLE')
    .map((r) => ({
      id: r.employeeId,
      latitude: r.liveLocation!.latitude,
      longitude: r.liveLocation!.longitude,
      accuracyMeters: r.liveLocation!.accuracyMeters,
      tone: r.availabilityState === 'TRAVELLING' ? 'moving' : 'still',
      label: r.fullName,
    }));

  return (
    <div className="max-w-7xl mx-auto p-4 md:p-6 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-foreground flex items-center gap-2">
              <Compass className="w-5 h-5 text-primary" aria-hidden />
              Field Workforce &amp; Location Operations
            </h1>
            {activeWorkspace?.name && (
              <span className="text-xs text-muted-foreground">· {activeWorkspace.name}</span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Unified office, field, transit, client-visit, and geofence coordination powered by Attendance Policy and Location Intelligence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            aria-label="Field operations date"
            value={dateKey}
            onChange={(e) => setDateKey(e.target.value)}
            className="h-8 w-36 text-xs"
          />
          <Button size="sm" variant="outline" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />
            Refresh
          </Button>
          <Link
            href="/attendance"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-surface hover:bg-surface-hover text-xs font-medium text-foreground"
          >
            <Clock className="w-3.5 h-3.5 text-muted-foreground" aria-hidden />
            Command Center
          </Link>
        </div>
      </header>

      <section
        aria-label="Mid-shift work mode transitions"
        className="rounded-xl border border-border bg-card p-3 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="text-xs text-muted-foreground">
          <strong className="text-foreground">My active shift mode:</strong> switch between Office, Field, Travel, On-Site Waiting, or Remote without creating duplicate check-ins.
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(['OFFICE', 'FIELD', 'TRAVEL', 'WAITING', 'REMOTE'] as const).map((m) => (
            <Button
              key={m}
              size="sm"
              variant="outline"
              disabled={switching !== null}
              onClick={() => void handleModeSwitch(m)}
            >
              {m === 'TRAVEL' && <Navigation className="w-3 h-3" aria-hidden />}
              {m === 'FIELD' && <MapPin className="w-3 h-3" aria-hidden />}
              {m === 'OFFICE' ? 'Office' : m === 'FIELD' ? 'Field duty' : m === 'TRAVEL' ? 'In transit' : m === 'WAITING' ? 'On-site wait' : 'Remote'}
            </Button>
          ))}
        </div>
      </section>

      {overview && !overview.locationIntelligence.moduleActive && (
        <div role="status" className="rounded-xl border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
          Location Intelligence continuous GPS tracking is disabled for this workspace. Fixed work locations, temporary authorizations, client visits, and field travel hours continue working normally without passive GPS breadcrumbs.
        </div>
      )}

      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border p-3 text-xs flex items-center justify-between gap-2 ${
            notice.type === 'error'
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : 'border-emerald-500/30 bg-emerald-500/10 text-foreground'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline font-medium">Dismiss</button>
        </div>
      )}

      <div
        role="tablist"
        aria-label="Field workforce sections"
        className="flex gap-1.5 overflow-x-auto pb-1 border-b border-border"
      >
        {TABS.map((t) => {
          const selected = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`tab-${t.key}`}
              aria-selected={selected}
              aria-controls={`panel-${t.key}`}
              onClick={() => setActiveTab(t.key)}
              className={`shrink-0 px-3 py-1.5 rounded-t-md text-xs font-medium transition-colors ${
                selected ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
              }`}
            >
              {t.label}
              {t.key === 'exceptions' && exceptions && exceptions.findings.length > 0 && (
                <span className="ml-1.5 rounded-full bg-destructive px-1.5 py-0.5 text-[10px] text-destructive-foreground">
                  {exceptions.findings.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && overview && (
        <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <MetricCard label="Field work time" value={fmtHours(overview.totals.fieldWorkMinutes)} />
            <MetricCard label="Approved travel" value={fmtHours(overview.totals.travelMinutes)} />
            <MetricCard label="Office work time" value={fmtHours(overview.totals.officeMinutes)} />
            <MetricCard label="Waiting time" value={fmtHours(overview.totals.waitingMinutes)} />
            <MetricCard
              label="Visits completed"
              value={`${overview.totals.visitStats.completed} / ${overview.totals.visitStats.totalPlanned}`}
            />
            <MetricCard label="Temp auths pending" value={String(overview.totals.pendingTempAuthorizations)} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-card p-4 space-y-2">
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <Briefcase className="w-4 h-4 text-primary" aria-hidden />
                Visits by Client
              </h2>
              <div role="region" aria-label="Visits by client" tabIndex={0} className="overflow-x-auto">
                <table className="w-full text-xs">
                  <caption className="sr-only">Client visit summary</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th scope="col" className="py-1.5 pr-3">Client</th>
                      <th scope="col" className="py-1.5 pr-3 text-right">Planned</th>
                      <th scope="col" className="py-1.5 text-right">Completed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {overview.byClient.length === 0 ? (
                      <tr><td colSpan={3} className="py-4 text-center text-muted-foreground">No client-linked visits in range.</td></tr>
                    ) : (
                      overview.byClient.map((c) => (
                        <tr key={c.clientId}>
                          <td className="py-2 pr-3 font-medium">{c.clientName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{c.visits}</td>
                          <td className="py-2 text-right tabular-nums">{c.completed}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 space-y-2">
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-primary" aria-hidden />
                Visits by Project
              </h2>
              <div role="region" aria-label="Visits by project" tabIndex={0} className="overflow-x-auto">
                <table className="w-full text-xs">
                  <caption className="sr-only">Project field visit summary</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th scope="col" className="py-1.5 pr-3">Project</th>
                      <th scope="col" className="py-1.5 pr-3 text-right">Visits</th>
                      <th scope="col" className="py-1.5 text-right">Completed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {overview.byProject.length === 0 ? (
                      <tr><td colSpan={3} className="py-4 text-center text-muted-foreground">No project-linked visits in range.</td></tr>
                    ) : (
                      overview.byProject.map((p) => (
                        <tr key={p.projectId}>
                          <td className="py-2 pr-3 font-medium">{p.projectName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{p.visits}</td>
                          <td className="py-2 text-right tabular-nums">{p.completed}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'board' && board && (
        <div role="tabpanel" id="panel-board" aria-labelledby="tab-board" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee or code"
              className="h-8 w-56 text-xs"
            />
            <select
              aria-label="Filter by availability state"
              value={availabilityFilter}
              onChange={(e) => setAvailabilityFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="ALL">All availability states</option>
              {Object.entries(AVAILABILITY_LABEL).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>

          {board.locationIntelligence.canViewLive && mapConfig && (
            <div className="rounded-xl border border-border overflow-hidden h-[280px] relative">
              <GeoMap
                map={mapConfig}
                places={mapPlaces}
                markers={liveMarkers}
                fitKey={`${liveMarkers.length}:${mapPlaces.length}`}
                ariaLabel="Authorized field workforce map"
                className="w-full h-full border-0"
              />
            </div>
          )}

          <div className="rounded-xl border border-border bg-card p-4">
            <div role="region" aria-label="Live field availability board" tabIndex={0} className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <caption className="sr-only">Live field and office availability across scoped workforce</caption>
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">Employee</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Availability State</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Mode / Location</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Active Client Visit</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Day Breakdown</th>
                    <th scope="col" className="py-2 font-medium">Telemetry Visibility</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {board.rows.map((r) => (
                    <tr key={r.employeeId} className="hover:bg-muted/20">
                      <td className="py-2.5 pr-3">
                        <p className="font-medium text-foreground">{r.fullName}</p>
                        <p className="text-[11px] text-muted-foreground">{r.employeeCode}{r.department ? ` · ${r.department.name}` : ''}</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={r.availabilityState === 'EXCEPTION_REVIEW' ? 'destructive' : r.availabilityState === 'LOCATION_UNAVAILABLE' ? 'secondary' : 'outline'}>
                          {AVAILABILITY_LABEL[r.availabilityState] || r.availabilityState}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3 text-muted-foreground">
                        <div className="text-foreground">{r.workMode}</div>
                        <div className="text-[11px]">{r.activeLocationName || 'No pinned site'}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">
                        {r.activeVisit ? (
                          <div>
                            <span className="font-medium text-foreground">{r.activeVisit.title}</span>
                            {r.activeVisit.clientName && <div>{r.activeVisit.clientName}</div>}
                          </div>
                        ) : (
                          `${r.todayVisitSummary.completed}/${r.todayVisitSummary.total} visits done`
                        )}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-[11px] text-muted-foreground">
                        Field {r.fieldWorkMinutes}m · Travel {r.travelMinutes}m · Office {r.officeMinutes}m
                      </td>
                      <td className="py-2.5 text-[11px] text-muted-foreground">
                        {r.locationVisibility === 'VISIBLE' && r.liveLocation
                          ? `${r.liveLocation.latitude.toFixed(4)}, ${r.liveLocation.longitude.toFixed(4)} (±${Math.round(r.liveLocation.accuracyMeters)}m)`
                          : r.locationVisibility.replace(/_/g, ' ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'locations' && (
        <div role="tabpanel" id="panel-locations" aria-labelledby="tab-locations">
          <FieldLocationsAuthPanel
            workspaceId={activeWorkspaceId}
            locations={locations}
            authorizations={authorizations}
            employees={employeesList}
            canManage={canManage}
            canApprove={canApprove}
            onRefresh={loadAll}
            onNotify={setNotice}
          />
        </div>
      )}

      {activeTab === 'visits' && (
        <div role="tabpanel" id="panel-visits" aria-labelledby="tab-visits">
          <FieldClientVisitsPanel
            workspaceId={activeWorkspaceId}
            visits={visits}
            locations={locations}
            employees={employeesList}
            canApprove={canApprove}
            onRefresh={loadAll}
            onNotify={setNotice}
          />
        </div>
      )}

      {activeTab === 'timeline' && (
        <div role="tabpanel" id="panel-timeline" aria-labelledby="tab-timeline">
          <FieldTimelinePanel
            workspaceId={activeWorkspaceId}
            employees={employeesList}
            dateKey={dateKey}
            locationIntelActive={Boolean(overview?.locationIntelligence?.moduleActive)}
          />
        </div>
      )}

      {activeTab === 'exceptions' && (
        <div role="tabpanel" id="panel-exceptions" aria-labelledby="tab-exceptions">
          <FieldExceptionsPanel
            workspaceId={activeWorkspaceId}
            exceptions={exceptions}
            dateKey={dateKey}
            canApprove={canApprove}
            onRefresh={loadAll}
            onNotify={setNotice}
          />
        </div>
      )}
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3 space-y-1">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="text-base font-semibold text-foreground tabular-nums">{value}</p>
    </div>
  );
}
