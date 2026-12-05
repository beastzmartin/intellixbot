'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { GeoMap, HeatCell } from '@/components/location-intel/GeoMap';
import { RangeKey, RangePicker, rangeFor } from '@/components/location-intel/HistoryView';
import { inputCls, StatusDot, Unavailable, useLocationModule } from '@/components/location-intel/LocationShell';
import { Dashboard, formatDistance, formatDuration, locationApi } from '@/lib/location-intel/api';

const EXPORTS: Array<[string, string]> = [
  ['SUMMARY', 'Per-person summary'],
  ['JOURNEYS', 'Journeys'],
  ['VISITS', 'Place visits'],
  ['EVENTS', 'Geofence events'],
  ['ATTENDANCE', 'Attendance locations'],
];

function delta(cur: number, prev: number, fmt: (n: number) => string): string {
  if (!prev && !cur) return 'no change vs previous period';
  const d = cur - prev;
  if (d === 0) return 'same as previous period';
  return `${d > 0 ? '+' : '−'}${fmt(Math.abs(d))} vs previous period`;
}

export default function ReportsPage() {
  const { workspaceId, config, can, map } = useLocationModule();
  const [range, setRange] = useState<RangeKey>('7d');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [department, setDepartment] = useState('');
  const [data, setData] = useState<Dashboard | null>(null);
  const [heat, setHeat] = useState<HeatCell[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportType, setExportType] = useState('SUMMARY');
  const [exporting, setExporting] = useState<string | null>(null);

  const q = useMemo(() => {
    if (range === 'custom' && (!custom.from || !custom.to)) return null;
    return { ...rangeFor(range, custom), departmentId: department || undefined };
  }, [range, custom, department]);

  const load = useCallback(async () => {
    if (!q || !can('location_intel.reports_view')) return;
    setLoading(true);
    try {
      setData(await locationApi.dashboard(workspaceId, q));
      setHeat(null);
      setError(null);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The dashboard could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, q, can]);

  useEffect(() => {
    void load();
  }, [load]);

  const departments = useMemo(() => data?.perDepartment.filter((d) => d.departmentId !== 'none') ?? [], [data]);

  if (!config.module.active) return <Unavailable title="Location Intelligence is off" body="Reports appear once the module is on and people are tracked under a policy." />;
  if (!can('location_intel.reports_view')) return <Unavailable title="No access to location reports" body="Ask an administrator for the View Location Reports permission." />;

  const doExport = async (format: 'csv' | 'pdf') => {
    if (!q) return;
    setExporting(format);
    try {
      await locationApi.download(workspaceId, { type: exportType, format, from: q.from, to: q.to, departmentId: q.departmentId });
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The export failed.');
    } finally {
      setExporting(null);
    }
  };

  const t = data?.totals;
  const prev = data?.previousTotals;
  const stats: Array<[string, string, string?]> = data && t && prev
    ? [
        ['Tracked people', String(data.counts.tracked), `${data.counts.moving} moving · ${data.counts.stationary} stationary · ${data.counts.offline} offline`],
        ['Distance', formatDistance(t.distanceMeters), delta(t.distanceMeters, prev.distanceMeters, formatDistance)],
        ['Journeys', String(t.journeys), delta(t.journeys, prev.journeys, String)],
        ['Site visits', String(t.siteVisits), t.averageVisitSeconds != null ? `average ${formatDuration(t.averageVisitSeconds)}` : 'no closed visits'],
      ]
    : [];

  return (
    <div className="p-6 space-y-6 max-w-[1600px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <RangePicker value={range} onChange={setRange} custom={custom} onCustom={setCustom} />
          <select value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="Department" className={cn(inputCls, 'h-8')}>
            <option value="">All departments</option>
            {departments.map((d) => <option key={d.departmentId} value={d.departmentId}>{d.name}</option>)}
          </select>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" strokeWidth={1.5} />}
        </div>
        {can('location_intel.reports_export') && (
          <div className="flex items-center gap-2">
            <select value={exportType} onChange={(e) => setExportType(e.target.value)} aria-label="Report to export" className={cn(inputCls, 'h-8')}>
              {EXPORTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <Button variant="outline" size="sm" loading={exporting === 'csv'} onClick={() => doExport('csv')}><Download className="h-3.5 w-3.5" strokeWidth={1.5} /> CSV</Button>
            <Button variant="outline" size="sm" loading={exporting === 'pdf'} onClick={() => doExport('pdf')}><Download className="h-3.5 w-3.5" strokeWidth={1.5} /> PDF</Button>
          </div>
        )}
      </div>
      {error && <p className="text-[13px] text-destructive">{error}</p>}

      {data && t && (
        <>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {stats.map(([k, v, note]) => (
              <div key={k} className="rounded-xl border border-border bg-surface p-5">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="mt-2 text-[24px] font-medium text-foreground tabular-nums">{v}</dd>
                {note && <p className="mt-1 text-xs text-muted-foreground tabular-nums">{note}</p>}
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground tabular-nums">
            {formatDuration(t.movingSeconds)} moving · {formatDuration(t.missingSeconds)} without data · {t.geofenceEvents} geofence events · {t.pendingExceptions} {t.pendingExceptions === 1 ? 'explanation' : 'explanations'} waiting ·{' '}
            {t.suspiciousReadings} readings flagged as impossible jumps
          </p>

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-6">
            <section className="rounded-xl border border-border bg-surface overflow-hidden">
              <h2 className="px-5 pt-4 pb-3 text-[14px] font-medium text-foreground">People</h2>
              {data.perPerson.length === 0 ? (
                <p className="px-5 pb-5 text-[13px] text-muted-foreground">Nobody in your scope was tracked in this period.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="text-xs text-muted-foreground border-y border-border">
                        <th className="text-left font-normal px-5 py-2">Person</th>
                        <th className="text-right font-normal px-3 py-2">Distance</th>
                        <th className="text-right font-normal px-3 py-2">Journeys</th>
                        <th className="text-right font-normal px-3 py-2">Stops</th>
                        <th className="text-right font-normal px-3 py-2">Visits</th>
                        <th className="text-right font-normal px-5 py-2">No data</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.perPerson.map((p) => {
                        const max = Math.max(1, data.perPerson[0]?.distanceMeters ?? 1);
                        return (
                          <tr key={p.userId} className="hover:bg-surface-hover">
                            <td className="px-5 py-2.5">
                              <Link href={`/location-intelligence/people/${p.userId}`} className="flex items-center gap-2 text-foreground hover:underline">
                                <StatusDot status={p.status} />
                                <span className="truncate">{p.name}</span>
                              </Link>
                              <span className="block mt-1.5 h-1 rounded-full bg-primary/80" style={{ width: `${Math.max(2, (p.distanceMeters / max) * 100)}%` }} />
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{formatDistance(p.distanceMeters)}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{p.journeys}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{p.stops}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{p.siteVisits}</td>
                            <td className="px-5 py-2.5 text-right tabular-nums text-muted-foreground">{p.missingSeconds ? formatDuration(p.missingSeconds) : 'none'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="space-y-6">
              <ListPanel title="Most visited places" empty="No place visits in this period." rows={data.topPlaces.map((p) => [p.name, `${p.visits} ${p.visits === 1 ? 'visit' : 'visits'} · ${p.people} ${p.people === 1 ? 'person' : 'people'}${p.averageSeconds != null ? ` · avg ${formatDuration(p.averageSeconds)}` : ''}`])} />
              <ListPanel title="Departments" empty="No department data." rows={data.perDepartment.map((d) => [d.name, `${d.people} ${d.people === 1 ? 'person' : 'people'} · ${formatDistance(d.distanceMeters)} · ${d.visits} ${d.visits === 1 ? 'visit' : 'visits'}`])} />
              <ListPanel
                title="Frequent stop areas"
                empty="No repeated stops."
                rows={data.frequentStopAreas.map((s) => [`${s.latitude.toFixed(3)}, ${s.longitude.toFixed(3)}`, `${s.stops} ${s.stops === 1 ? 'stop' : 'stops'} · ${s.people} ${s.people === 1 ? 'person' : 'people'} · ${formatDuration(s.totalSeconds)}`])}
              />
              <ListPanel
                title="Recent geofence events"
                empty="No arrivals or departures recorded."
                rows={data.recentEvents.slice(0, 12).map((e) => [`${e.name} ${e.type === 'ENTRY' ? 'arrived at' : e.type === 'EXIT' ? 'left' : 'stayed long at'} ${e.placeName ?? 'a place'}`, new Date(e.occurredAt).toLocaleString()])}
              />
            </div>
          </div>

          {data.heatmapAvailable && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-medium text-foreground">Where time was spent</h2>
                {!heat && (
                  <Button variant="outline" size="sm" onClick={async () => { try { setHeat((await locationApi.heatmap(workspaceId, q!)).cells); } catch (e: any) { setError(e?.detail || e?.message || 'The heatmap could not be loaded.'); } }}>
                    Show heatmap
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">Readings grouped into ~110 m squares. Squares with fewer than three readings are left out so no single visit can be pinpointed. Opening it is recorded in the audit log.</p>
              {heat && (heat.length ? <GeoMap map={map} heat={heat} ariaLabel="Heatmap of recorded readings" className="h-[440px]" /> : <p className="text-[13px] text-muted-foreground">Not enough readings for a heatmap.</p>)}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function ListPanel({ title, rows, empty }: { title: string; rows: Array<[string, string]>; empty: string }) {
  return (
    <section className="rounded-xl border border-border bg-surface">
      <h2 className="px-5 pt-4 pb-2 text-[14px] font-medium text-foreground">{title}</h2>
      {rows.length === 0 ? (
        <p className="px-5 pb-4 text-[13px] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map(([a, b], i) => (
            <li key={i} className="px-5 py-2.5">
              <p className="text-[13px] text-foreground truncate">{a}</p>
              <p className="text-xs text-muted-foreground tabular-nums truncate">{b}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
