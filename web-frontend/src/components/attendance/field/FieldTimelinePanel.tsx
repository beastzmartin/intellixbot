'use client';

import React, { useEffect, useState } from 'react';
import { Clock, Compass, Route, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { GeoMap } from '@/components/location-intel/GeoMap';
import { locationApi, MapConfig } from '@/lib/location-intel/api';
import { FieldTimelineResponse, hrApi } from '@/lib/api/hr.api';

interface Props {
  workspaceId: string;
  employees: Array<{ id: string; fullName: string; employeeCode: string }>;
  dateKey: string;
  locationIntelActive: boolean;
}

export function FieldTimelinePanel({ workspaceId, employees, dateKey, locationIntelActive }: Props) {
  const [selectedEmpId, setSelectedEmpId] = useState<string>(employees[0]?.id || '');
  const [timeline, setTimeline] = useState<FieldTimelineResponse | null>(null);
  const [mapConfig, setMapConfig] = useState<MapConfig | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!selectedEmpId && employees[0]?.id) {
      setSelectedEmpId(employees[0].id);
    }
  }, [employees, selectedEmpId]);

  useEffect(() => {
    if (locationIntelActive) {
      locationApi.config(workspaceId).then((res) => setMapConfig(res.map)).catch(() => setMapConfig(null));
    } else {
      setMapConfig(null);
    }
  }, [workspaceId, locationIntelActive]);

  useEffect(() => {
    if (!selectedEmpId) return;
    setLoading(true);
    hrApi
      .getEmployeeFieldTimeline(workspaceId, selectedEmpId, { date: dateKey })
      .then(setTimeline)
      .catch(() => setTimeline(null))
      .finally(() => setLoading(false));
  }, [workspaceId, selectedEmpId, dateKey]);

  const routePaths = (() => {
    const items = timeline?.routeHistory?.timeline?.items || [];
    return items
      .filter((i: any) => i.kind === 'JOURNEY' || i.kind === 'MISSING')
      .map((i: any, idx: number) => ({
        id: `seg-${idx}`,
        kind: i.kind as 'RECORDED' | 'MISSING',
        points:
          i.kind === 'JOURNEY' && Array.isArray(i.path)
            ? (i.path as Array<[number, number]>)
            : i.before && i.after
              ? ([
                  [i.before.latitude, i.before.longitude],
                  [i.after.latitude, i.after.longitude],
                ] as Array<[number, number]>)
              : [],
      }))
      .filter((p: any) => p.points.length >= 2);
  })();

  const routeDots = (timeline?.routeHistory?.points || []).map((p: any) => ({
    id: String(p.id),
    latitude: Number(p.lat),
    longitude: Number(p.lng),
    flagged: Array.isArray(p.flags) && p.flags.length > 0,
  }));

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Route className="w-4 h-4 text-primary" aria-hidden />
            Integrated Field Timeline &amp; Route Reconciliation
          </h2>
          <p className="text-xs text-muted-foreground">
            Combines authoritative attendance sessions, confirmed client visits, passive geofence stays, and gap notices without fabricating missing GPS segments.
          </p>
        </div>
        <div className="min-w-[220px]">
          <label htmlFor="ft-emp-select" className="sr-only">Select employee</label>
          <select
            id="ft-emp-select"
            value={selectedEmpId}
            onChange={(e) => setSelectedEmpId(e.target.value)}
            className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
          >
            {employees.map((e) => (
              <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <p className="text-xs text-muted-foreground py-6 text-center">Loading integrated field timeline...</p>
      ) : !timeline ? (
        <p className="text-xs text-muted-foreground py-6 text-center">Select an employee to view their daily field sessions and client visits.</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <div className="rounded-lg border border-border p-3 space-y-2">
              <h3 className="text-xs font-semibold flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-muted-foreground" aria-hidden />
                Authoritative Attendance Segments
              </h3>
              {(timeline.attendanceRecords || []).length === 0 ? (
                <p className="text-xs text-muted-foreground">No attendance sessions recorded on {dateKey}.</p>
              ) : (
                timeline.attendanceRecords.map((rec: any) => (
                  <div key={rec.id} className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <Badge variant="outline">{rec.workMode} · {rec.status}</Badge>
                      <span className="text-muted-foreground tabular-nums">
                        Field {rec.fieldWorkMinutes || 0}m · Travel {rec.travelMinutes || 0}m · Office {rec.officeMinutes || 0}m
                      </span>
                    </div>
                    <ul className="space-y-1 pl-2 border-l border-border">
                      {(rec.sessions || []).map((s: any) => (
                        <li key={s.id} className="text-[11px] text-muted-foreground">
                          <strong className="text-foreground">{s.sessionType}</strong> ({s.workMode}) ·{' '}
                          {new Date(s.startedAt).toLocaleTimeString()} – {s.endedAt ? new Date(s.endedAt).toLocaleTimeString() : 'Active'}
                          {s.geofenceStatus ? ` · ${s.geofenceStatus}` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-lg border border-border p-3 space-y-2">
              <h3 className="text-xs font-semibold flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-muted-foreground" aria-hidden />
                Confirmed Work Visits vs. Passive Geofence Stays
              </h3>
              {timeline.confirmedWorkVisits.length === 0 && timeline.detectedPlaceVisits.length === 0 ? (
                <p className="text-xs text-muted-foreground">No confirmed work visits or passive geofence stays on {dateKey}.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {timeline.confirmedWorkVisits.map((v) => (
                    <li key={v.id} className="flex items-center justify-between gap-2 rounded bg-muted/20 px-2.5 py-1.5">
                      <div>
                        <span className="font-medium text-foreground">Confirmed visit: {v.title}</span>
                        <p className="text-[11px] text-muted-foreground">
                          {v.location?.name || 'Site'} · {v.outcome || v.status}
                        </p>
                      </div>
                      <Badge variant="outline">{v.status}</Badge>
                    </li>
                  ))}
                  {timeline.detectedPlaceVisits.map((pv: any) => (
                    <li key={pv.id} className="flex items-center justify-between gap-2 rounded border border-dashed border-border px-2.5 py-1.5">
                      <div>
                        <span className="font-medium text-foreground">Passive GPS stay: {pv.place?.name || 'Saved site'}</span>
                        <p className="text-[11px] text-muted-foreground">
                          {new Date(pv.enteredAt).toLocaleTimeString()} – {pv.exitedAt ? new Date(pv.exitedAt).toLocaleTimeString() : 'Open'}
                        </p>
                      </div>
                      <Badge variant="secondary">{pv.status}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {timeline.gapReports.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden /> Tracking Gap Notices
                </p>
                {timeline.gapReports.map((g: any) => (
                  <p key={g.id} className="text-[11px] text-muted-foreground">
                    {new Date(g.fromAt).toLocaleTimeString()}–{new Date(g.toAt).toLocaleTimeString()} · {g.reason} ({g.status})
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-border min-h-[280px] relative overflow-hidden bg-muted/10 flex items-center justify-center">
            {timeline.locationIntelligence.routeHistoryIncluded && mapConfig ? (
              <GeoMap
                map={mapConfig}
                paths={routePaths}
                dots={routeDots}
                fitKey={`${selectedEmpId}:${dateKey}:${routeDots.length}`}
                ariaLabel={`Route history map for ${timeline.employee.fullName}`}
                className="w-full h-[320px] border-0"
              />
            ) : (
              <div className="p-6 text-center text-xs text-muted-foreground max-w-sm space-y-1">
                <p className="font-medium text-foreground">Route coordinates unavailable</p>
                <p>
                  {timeline.locationIntelligence.note ||
                    'Location tracking is unavailable or disabled. Core field attendance sessions and visits remain intact.'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
