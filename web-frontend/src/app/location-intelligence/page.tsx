'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { GeoMap, MapMarker } from '@/components/location-intel/GeoMap';
import { inputCls, StatusDot, Unavailable, useLocationModule } from '@/components/location-intel/LocationShell';
import { MyTrackingView } from '@/components/location-intel/MyTrackingView';
import { deviceText, flagText } from '@/components/location-intel/labels';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { formatAge, LivePerson, LiveResponse, locationApi, Place, STATUS_LABEL } from '@/lib/location-intel/api';

const STATUSES = ['MOVING', 'STATIONARY', 'OFFLINE', 'PAUSED', 'UNAVAILABLE', 'OUTSIDE_SCHEDULE'] as const;
const COUNT_KEY: Record<string, keyof LiveResponse['counts']> = {
  MOVING: 'moving',
  STATIONARY: 'stationary',
  OFFLINE: 'offline',
  PAUSED: 'paused',
  UNAVAILABLE: 'unavailable',
  OUTSIDE_SCHEDULE: 'outsideSchedule',
};

const toneOf = (p: LivePerson): MapMarker['tone'] =>
  p.stale || p.status === 'OFFLINE' ? 'stale' : p.status === 'MOVING' ? 'moving' : p.status === 'PAUSED' ? 'paused' : p.status === 'STATIONARY' ? 'still' : 'muted';

export default function LiveMapPage() {
  const { workspaceId, config, can, map } = useLocationModule();
  const [data, setData] = useState<LiveResponse | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [department, setDepartment] = useState<string>('');
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const loading = useRef(false);

  const canLive = can('location_intel.live_view');

  const load = useCallback(async () => {
    if (loading.current || !canLive) return;
    loading.current = true;
    try {
      const [live, pl] = await Promise.all([locationApi.live(workspaceId), locationApi.places(workspaceId)]);
      setData(live);
      setPlaces(pl);
      setError(null);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Live locations could not be loaded.');
    } finally {
      loading.current = false;
      setNow(Date.now());
    }
  }, [workspaceId, canLive]);

  useEffect(() => {
    if (!canLive) return;
    void load();
    // Socket events tell us to refetch; this poll covers a dropped connection
    const t = setInterval(load, 30_000);
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      clearInterval(t);
      clearInterval(tick);
    };
  }, [load, canLive]);

  useRealtimeChannel(`workspace:${workspaceId}`, { 'location.live.changed': () => void load() });

  const departments = useMemo(() => {
    const m = new Map<string, string>();
    data?.people.forEach((p) => p.departments.forEach((d) => m.set(d.id, d.name)));
    return Array.from(m.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [data]);

  const people = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (data?.people ?? []).filter(
      (p) =>
        (!status || p.status === status) &&
        (!department || p.departments.some((d) => d.id === department)) &&
        (!s || p.name.toLowerCase().includes(s) || p.departments.some((d) => d.name.toLowerCase().includes(s))),
    );
  }, [data, search, status, department]);

  const markers: MapMarker[] = people
    .filter((p) => p.location)
    .map((p) => ({
      id: p.userId,
      latitude: p.location!.latitude,
      longitude: p.location!.longitude,
      accuracyMeters: p.location!.accuracyMeters,
      tone: toneOf(p),
      label: p.name,
      selected: p.userId === selected,
    }));
  const current = data?.people.find((p) => p.userId === selected) ?? null;

  // People without the live map see their own tracking here
  if (!canLive) return <MyTrackingView />;
  if (!config.module.active) {
    return <Unavailable title="Location Intelligence is off" body="An administrator can turn it on in Settings. Turning it on starts nothing by itself: people are recorded only under a tracking policy they have agreed to." />;
  }


  return (
    <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] h-[calc(100vh-164px)] min-h-[520px]">
      <aside className="border-r border-border flex flex-col min-h-0">
        <div className="p-4 space-y-3 border-b border-border">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people" aria-label="Search people" className={cn(inputCls, 'w-full pl-8')} />
          </div>
          {departments.length > 0 && (
            <select value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="Department" className={cn(inputCls, 'w-full')}>
              <option value="">All departments</option>
              {departments.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          )}
          <div className="flex flex-wrap gap-1">
            {STATUSES.map((s) => {
              const n = data?.counts[COUNT_KEY[s]] ?? 0;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatus(status === s ? null : s)}
                  className={cn(
                    'h-7 px-2 rounded-md text-xs inline-flex items-center gap-1.5 border transition-colors',
                    status === s ? 'border-foreground/30 bg-surface-active text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  <StatusDot status={s} />
                  {STATUS_LABEL[s]}
                  <span className="tabular-nums text-muted-foreground">{n}</span>
                </button>
              );
            })}
          </div>
        </div>
        <ul className="flex-1 overflow-y-auto py-1" aria-label="People">
          {error && <li className="px-4 py-3 text-xs text-destructive">{error}</li>}
          {data && people.length === 0 && (
            <li className="px-4 py-8 text-[13px] text-muted-foreground leading-5">
              {data.people.length === 0
                ? 'Nobody in your scope is covered by a tracking policy yet. Policies are set up in Settings.'
                : 'No one matches these filters.'}
            </li>
          )}
          {people.map((p) => (
            <li key={p.userId}>
              <button
                type="button"
                onClick={() => setSelected(p.userId)}
                className={cn('w-full h-14 px-4 flex items-center gap-3 text-left transition-colors', selected === p.userId ? 'bg-surface-active' : 'hover:bg-surface-hover')}
              >
                <StatusDot status={p.status} stale={p.stale} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-foreground truncate">{p.name}</span>
                  <span className="block text-xs text-muted-foreground truncate">
                    {STATUS_LABEL[p.status]}
                    {p.location ? ` · ${formatAge(p.location.recordedAt, now)}` : ''}
                    {p.lowAccuracy ? ' · low accuracy' : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {data && <p className="px-4 py-2 border-t border-border text-[11px] text-muted-foreground">Updated {formatAge(data.generatedAt, now)} · stale after {Math.round(data.staleAfterSeconds / 60)} min</p>}
      </aside>

      <section className="relative min-h-[420px]">
        <GeoMap
          map={map}
          markers={markers}
          places={places.filter((p) => p.geofenceEnabled).map((p) => ({ ...p, active: true }))}
          cluster
          onMarkerClick={setSelected}
          fitKey={department + status}
          ariaLabel="Live map of people in your scope"
          className="absolute inset-0 rounded-none border-0"
        />
        {current && <PersonPanel person={current} now={now} onClose={() => setSelected(null)} canHistory={can('location_intel.history_view')} />}
      </section>
    </div>
  );
}

function PersonPanel({ person, now, onClose, canHistory }: { person: LivePerson; now: number; onClose: () => void; canHistory: boolean }) {
  const l = person.location;
  const rows: Array<[string, React.ReactNode]> = [
    ['Status', <span key="s" className="inline-flex items-center gap-2"><StatusDot status={person.status} stale={person.stale} />{STATUS_LABEL[person.status]}{person.stale && person.status !== 'OFFLINE' ? ' (stale)' : ''}</span>],
    ['Last reading', l ? `${formatAge(l.recordedAt, now)} · ${new Date(l.recordedAt).toLocaleTimeString()}` : 'No reading in the retention period'],
    ['Accuracy', l ? <span className={cn(person.lowAccuracy && 'text-warning')}>±{Math.round(l.accuracyMeters)} m{person.lowAccuracy ? ' · below the workspace threshold' : ''}</span> : '—'],
    ['Speed', l?.speedMps != null ? `${(l.speedMps * 3.6).toFixed(0)} km/h` : 'Not reported'],
    ['Heading', l?.headingDeg != null ? `${Math.round(l.headingDeg)}°` : 'Not reported'],
    ['Battery', person.batteryPct != null ? `${person.batteryPct}%${person.isCharging ? ' · charging' : ''}` : 'Not reported'],
    ['Source', l?.source ?? '—'],
    ['Policy', person.policyName ?? 'None'],
    ['Device', person.deviceStatus && person.deviceStatus !== 'OK' ? deviceText(person.deviceStatus) : person.lastSyncAt ? `Synced ${formatAge(person.lastSyncAt, now)}` : 'Never synced'],
  ];
  if (person.pauseReason) rows.push(['Pause reason', person.pauseReason]);
  if (l?.flags.length) rows.push(['Flags', l.flags.map(flagText).join(', ')]);
  return (
    <div className="absolute left-4 top-4 w-[300px] max-w-[calc(100%-32px)] rounded-xl border border-border bg-surface shadow-md">
      <div className="flex items-start justify-between gap-2 p-4 border-b border-border">
        <div className="min-w-0">
          <p className="text-[14px] font-medium text-foreground truncate">{person.name}</p>
          <p className="text-xs text-muted-foreground truncate">{person.departments.map((d) => d.name).join(', ') || 'No department'}</p>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="h-7 w-7 grid place-items-center rounded-md text-muted-foreground hover:bg-surface-hover">
          <X className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>
      <dl className="p-4 grid grid-cols-[96px_1fr] gap-y-2 text-[13px]">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-foreground tabular-nums">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
      {canHistory && (
        <Link href={`/location-intelligence/people/${person.userId}`} className="flex items-center justify-between px-4 h-11 border-t border-border text-[13px] text-foreground hover:bg-surface-hover rounded-b-xl transition-colors">
          Travel history
          <ChevronRight className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
        </Link>
      )}
    </div>
  );
}
