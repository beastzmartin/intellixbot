'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapPin, Pause, Play, Route, SkipBack } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { GeoMap, MapMarker, MapPath } from './GeoMap';
import { inputCls } from './LocationShell';
import { useGoogleState } from '@/lib/location-intel/google-loader';
import { flagText } from './labels';
import { ESTIMATED_ROUTE_LABEL, EstimatedRoute, formatDistance, formatDuration, HistoryResponse, locationApi, MapConfig, positionAt, TimelineItem } from '@/lib/location-intel/api';

export type RangeKey = 'today' | '24h' | '7d' | '30d' | 'custom';

export function rangeFor(key: RangeKey, custom: { from: string; to: string }): { from: string; to: string } {
  const now = new Date();
  if (key === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { from: start.toISOString(), to: now.toISOString() };
  }
  if (key === 'custom' && custom.from && custom.to) {
    return { from: new Date(custom.from).toISOString(), to: new Date(`${custom.to}T23:59:59`).toISOString() };
  }
  const hours = key === '7d' ? 168 : key === '30d' ? 720 : 24;
  return { from: new Date(now.getTime() - hours * 3_600_000).toISOString(), to: now.toISOString() };
}

export function RangePicker({ value, onChange, custom, onCustom }: { value: RangeKey; onChange: (k: RangeKey) => void; custom: { from: string; to: string }; onCustom: (c: { from: string; to: string }) => void }) {
  const opts: Array<[RangeKey, string]> = [
    ['today', 'Today'],
    ['24h', '24 hours'],
    ['7d', '7 days'],
    ['30d', '30 days'],
    ['custom', 'Custom'],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-lg border border-border p-0.5" role="radiogroup" aria-label="Date range">
        {opts.map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => onChange(k)} className={cn('h-7 px-2.5 rounded-md text-xs transition-colors', value === k ? 'bg-surface-active text-foreground font-medium' : 'text-muted-foreground hover:text-foreground')}>
            {label}
          </button>
        ))}
      </div>
      {value === 'custom' && (
        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          <input type="date" aria-label="From" value={custom.from} onChange={(e) => onCustom({ ...custom, from: e.target.value })} className={cn(inputCls, 'h-8')} />
          to
          <input type="date" aria-label="To" value={custom.to} onChange={(e) => onCustom({ ...custom, to: e.target.value })} className={cn(inputCls, 'h-8')} />
        </span>
      )}
    </div>
  );
}

const SPEEDS = [10, 60, 300];

/**
 * Recorded history: journeys as solid lines through recorded readings, missing segments as dashed connectors
 * with no route drawn, stops and place visits, and a playback that only ever shows recorded positions.
 */
export function HistoryView({ data, map, workspaceId }: { data: HistoryResponse; map: MapConfig; workspaceId: string }) {
  const points = data.points;
  const t0 = points.length ? new Date(points[0].t).getTime() : 0;
  const t1 = points.length ? new Date(points[points.length - 1].t).getTime() : 0;
  const [playhead, setPlayhead] = useState<number>(t1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(60);
  const [addresses, setAddresses] = useState<Record<string, string>>({});
  const [estimated, setEstimated] = useState<EstimatedRoute[] | null>(null);
  const [estimatedNote, setEstimatedNote] = useState<string | null>(null);
  const [estimating, setEstimating] = useState(false);
  const googleState = useGoogleState();
  const frame = useRef<number | null>(null);

  useEffect(() => {
    setPlayhead(t1);
    setPlaying(false);
    setEstimated(null);
    setEstimatedNote(null);
  }, [t1]);

  const hasGaps = data.timeline.items.some((i) => i.kind === 'MISSING');
  const loadEstimated = async () => {
    if (!data.person) return;
    setEstimating(true);
    try {
      const r = await locationApi.estimatedRoutes(workspaceId, data.person.userId, data.range.from, data.range.to);
      setEstimated(r.routes);
      setEstimatedNote(
        r.routes.length
          ? `${r.note}${r.unavailable ? ` ${r.unavailable} could not be estimated.` : ''}`
          : 'Google could not estimate a route for these gaps.',
      );
    } catch (e: any) {
      setEstimatedNote(e?.detail || e?.message || 'Estimated routes are not available.');
    } finally {
      setEstimating(false);
    }
  };

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = now - last;
      last = now;
      setPlayhead((p) => {
        const next = p + dt * speed;
        if (next >= t1) {
          setPlaying(false);
          return t1;
        }
        return next;
      });
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [playing, speed, t1]);

  const paths: MapPath[] = useMemo(() => {
    const out: MapPath[] = [];
    data.timeline.items.forEach((item, i) => {
      if (item.kind === 'JOURNEY') out.push({ id: `j${i}`, kind: 'RECORDED', points: item.path });
      if (item.kind === 'MISSING') out.push({ id: `m${i}`, kind: 'MISSING', points: [[item.before.latitude, item.before.longitude], [item.after.latitude, item.after.longitude]] });
    });
    // Display only: estimated routes never enter the timeline, totals, stops or playback
    (estimated ?? []).forEach((r, i) => out.push({ id: `e${i}`, kind: 'ESTIMATED', points: r.path }));
    return out;
  }, [data, estimated]);

  const pos = positionAt(points, playhead);
  const markers: MapMarker[] = [];
  data.timeline.items.forEach((item, i) => {
    if (item.kind === 'STOP') markers.push({ id: `s${i}`, latitude: item.latitude, longitude: item.longitude, tone: 'still' });
  });
  if (pos.point) {
    markers.push({ id: 'playhead', latitude: pos.point.lat, longitude: pos.point.lng, accuracyMeters: pos.point.acc, tone: 'moving', selected: true });
  }
  const inGap = data.timeline.items.find((i) => i.kind === 'MISSING' && playhead > new Date(i.fromAt).getTime() && playhead < new Date(i.toAt).getTime());

  const lookup = async (key: string, lat: number, lng: number) => {
    setAddresses((a) => ({ ...a, [key]: 'Looking up' }));
    try {
      const r = await locationApi.geocode(workspaceId, lat, lng);
      setAddresses((a) => ({
        ...a,
        [key]: r.label ? `${r.label}${r.attribution ? ` · address from ${r.attribution}` : ''}` : (r.unavailableReason === 'DISABLED_BY_WORKSPACE' ? 'Address lookups are off in this workspace' : r.unavailableReason === 'NOT_CONFIGURED' ? 'No address service configured' : r.unavailableReason === 'WORKSPACE_WEEKLY_LIMIT' ? 'This workspace has reached its weekly address lookup allowance' : r.unavailableReason === 'DAILY_LIMIT' ? 'Address lookups paused for today' : r.unavailableReason === 'QUOTA_UNAVAILABLE' ? 'Address lookup usage counter temporarily unavailable' : 'No address found'),
      }));
    } catch {
      setAddresses((a) => ({ ...a, [key]: 'Address lookup failed' }));
    }
  };

  const tt = data.timeline.totals;
  const stats: Array<[string, string]> = [
    ['Distance', formatDistance(tt.distanceMeters)],
    ['Journeys', String(tt.journeys)],
    ['Stops', String(tt.stops)],
    ['Moving', formatDuration(tt.movingSeconds)],
    ['No data', formatDuration(tt.missingSeconds)],
    ['Readings', String(tt.recordedPoints)],
  ];

  if (!points.length) {
    return (
      <div className="py-16 text-center text-[13px] text-muted-foreground">
        No readings were recorded in this period. Readings exist only while a tracking policy authorised recording.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-6">
      <div className="space-y-4 min-w-0">
        <dl className="grid grid-cols-3 md:grid-cols-6 gap-px rounded-xl border border-border bg-border overflow-hidden">
          {stats.map(([k, v]) => (
            <div key={k} className="bg-surface px-4 py-3">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="mt-1 text-[15px] text-foreground tabular-nums truncate">{v}</dd>
            </div>
          ))}
        </dl>
        {(tt.lowAccuracyPoints > 0 || tt.flaggedPoints > 0) && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {tt.lowAccuracyPoints ? `${tt.lowAccuracyPoints} low-accuracy ${tt.lowAccuracyPoints === 1 ? 'reading' : 'readings'} left out of stops and distance` : ''}
            {tt.lowAccuracyPoints && tt.flaggedPoints ? ' · ' : ''}
            {tt.flaggedPoints ? `${tt.flaggedPoints} suspicious (impossible jump or mock location)` : ''}
          </p>
        )}
        <GeoMap
          map={map}
          paths={paths}
          markers={markers}
          dots={points.map((p) => ({ id: p.id, latitude: p.lat, longitude: p.lng, flagged: p.flags.includes('IMPOSSIBLE_SPEED') }))}
          places={[]}
          fitKey={data.range.from + data.range.to}
          ariaLabel="Recorded route map"
          className="h-[460px]"
        />
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center gap-3">
            <Button variant="outline" size="icon" aria-label="Back to start" onClick={() => setPlayhead(t0)}>
              <SkipBack className="h-4 w-4" strokeWidth={1.5} />
            </Button>
            <Button size="icon" aria-label={playing ? 'Pause playback' : 'Play route'} onClick={() => { if (playhead >= t1) setPlayhead(t0); setPlaying(!playing); }}>
              {playing ? <Pause className="h-4 w-4" strokeWidth={1.5} /> : <Play className="h-4 w-4" strokeWidth={1.5} />}
            </Button>
            <input type="range" min={t0} max={t1} value={playhead} step={1000} aria-label="Playback position" onChange={(e) => { setPlaying(false); setPlayhead(Number(e.target.value)); }} className="flex-1 accent-[rgb(var(--primary-rgb))]" />
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed" className={cn(inputCls, 'h-8 w-24')}>
              {SPEEDS.map((s) => <option key={s} value={s}>{s}× speed</option>)}
            </select>
          </div>
          <p className="mt-2 text-xs text-muted-foreground tabular-nums">
            {new Date(playhead).toLocaleString()}
            {pos.point ? ` · last reading ${new Date(pos.point.t).toLocaleTimeString()} ±${Math.round(pos.point.acc)} m` : ''}
            {inGap ? ' · no data recorded here, position not known' : ''}
            {pos.point?.flags.length ? ` · ${pos.point.flags.map(flagText).join(', ')}` : ''}
          </p>
        </div>
        {map.estimatedRoutes && googleState === 'ready' && hasGaps && data.person && (
          <div className="rounded-xl border border-border bg-surface p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground leading-5 max-w-xl">
              {estimatedNote ?? `Optionally draw a ${ESTIMATED_ROUTE_LABEL.toLowerCase()} across each gap, from Google Routes. It is never counted in distance, stops or reports.`}
            </p>
            {estimated ? (
              <Button variant="ghost" size="sm" onClick={() => { setEstimated(null); setEstimatedNote(null); }}>Hide estimated routes</Button>
            ) : (
              <Button variant="outline" size="sm" loading={estimating} onClick={loadEstimated}>Show estimated routes</Button>
            )}
          </div>
        )}
        {data.truncated && <p className="text-xs text-warning">Only the first 20,000 readings of this range are shown. Choose a shorter range to see all of them.</p>}
        <p className="text-xs text-muted-foreground leading-5">
          Solid lines join recorded readings in order. Dashed lines mark time with no data: nothing is drawn or counted for those stretches, and playback stays on the last real reading.
        </p>
      </div>

      <aside className="space-y-6 min-w-0">
        <section>
          <h3 className="text-[13px] font-medium text-foreground">Timeline</h3>
          <ol className="mt-2 divide-y divide-border rounded-xl border border-border bg-surface">
            {data.timeline.items.map((item, i) => (
              <TimelineRow key={i} item={item} onSeek={(t) => { setPlaying(false); setPlayhead(t); }} address={addresses[`s${i}`]} onLookup={item.kind === 'STOP' ? () => lookup(`s${i}`, item.latitude, item.longitude) : undefined} />
            ))}
          </ol>
        </section>
        {data.visits.length > 0 && (
          <section>
            <h3 className="text-[13px] font-medium text-foreground">Place visits</h3>
            <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-surface">
              {data.visits.map((v) => (
                <li key={v.id} className="px-4 py-3 text-[13px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-foreground truncate">{v.placeName}</span>
                    <span className="text-muted-foreground tabular-nums">{v.status === 'OPEN' ? 'Inside now' : formatDuration(v.durationSeconds)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {new Date(v.enteredAt).toLocaleString()} – {v.exitedAt ? new Date(v.exitedAt).toLocaleTimeString() : '…'}
                    {v.status === 'CLOSED_NO_DATA' ? ' · data stopped inside, ends at last reading' : ''}
                    {v.insideWorkingHours === false ? ' · outside the place’s working hours' : ''}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
        {data.attendanceStamps.length > 0 && (
          <section>
            <h3 className="text-[13px] font-medium text-foreground">Attendance locations</h3>
            <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-surface">
              {data.attendanceStamps.map((s) => (
                <li key={s.id} className="px-4 py-3 text-[13px] flex justify-between gap-2">
                  <span className="text-foreground">{s.phase === 'CHECK_IN' ? 'Check-in' : 'Check-out'} · {new Date(s.recordedAt).toLocaleTimeString()}</span>
                  <span className="text-muted-foreground truncate">{s.placeName ? `${s.insidePlace ? 'at' : s.insidePlace === false ? `${s.distanceMeters} m from` : 'near'} ${s.placeName}` : 'No place nearby'}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {data.gapReports.length > 0 && (
          <section>
            <h3 className="text-[13px] font-medium text-foreground">Explained gaps</h3>
            <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-surface">
              {data.gapReports.map((g) => (
                <li key={g.id} className="px-4 py-3 text-[13px]">
                  <div className="flex justify-between"><span className="text-foreground">{g.reason.replace(/_/g, ' ').toLowerCase()}</span><span className="text-muted-foreground">{g.status.toLowerCase()}</span></div>
                  <p className="text-xs text-muted-foreground tabular-nums">{new Date(g.fromAt).toLocaleString()} – {new Date(g.toAt).toLocaleTimeString()}{g.note ? ` · ${g.note}` : ''}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}

function TimelineRow({ item, onSeek, address, onLookup }: { item: TimelineItem; onSeek: (t: number) => void; address?: string; onLookup?: () => void }) {
  const start = item.kind === 'MISSING' ? item.fromAt : item.startedAt;
  const end = item.kind === 'MISSING' ? item.toAt : item.endedAt;
  const icon = item.kind === 'STOP' ? <MapPin className="h-4 w-4" strokeWidth={1.5} /> : item.kind === 'JOURNEY' ? <Route className="h-4 w-4" strokeWidth={1.5} /> : <span className="block h-4 w-4 border-t-2 border-dashed border-muted-foreground mt-2" />;
  const title = item.kind === 'STOP' ? `Stop · ${formatDuration(item.durationSeconds)}` : item.kind === 'JOURNEY' ? `Journey · ${formatDistance(item.distanceMeters)} in ${formatDuration(item.durationSeconds)}` : `No data · ${formatDuration(item.durationSeconds)}`;
  return (
    <li className="px-4 py-3 flex gap-3">
      <span className="text-muted-foreground mt-0.5 w-4 shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => onSeek(new Date(start).getTime())} className="text-[13px] text-foreground hover:underline text-left">
          {title}
        </button>
        <p className="text-xs text-muted-foreground tabular-nums">
          {new Date(start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – {new Date(end).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          {item.kind === 'MISSING' ? ' · position unknown' : ''}
        </p>
        {item.kind === 'STOP' && (address ? <p className="text-xs text-muted-foreground mt-1">{address}</p> : onLookup && <button type="button" onClick={onLookup} className="text-xs text-primary-ink hover:underline mt-1">Look up address</button>)}
      </div>
    </li>
  );
}
