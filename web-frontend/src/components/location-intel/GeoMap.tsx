'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GoogleMapRenderer } from './GoogleMapRenderer';
import { chooseRenderer } from '@/lib/location-intel/geo-math';
import { reportGoogleFailure, useGoogleFailure } from '@/lib/location-intel/google-loader';
import { Crosshair, Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  clusterPoints,
  fitView,
  LatLng,
  metersPerPixel,
  project,
  unproject,
  visibleTiles,
  type MapConfig,
} from '@/lib/location-intel/api';

export interface MapMarker {
  id: string;
  latitude: number;
  longitude: number;
  /** Drawn as a translucent ring: the honest size of the reading's uncertainty */
  accuracyMeters?: number | null;
  tone: 'moving' | 'still' | 'stale' | 'paused' | 'muted';
  label?: string;
  selected?: boolean;
}

export interface MapPath {
  id: string;
  points: Array<[number, number]>;
  /**
   * RECORDED: solid line through recorded readings. MISSING: dashed connector, no data between the ends.
   * ESTIMATED: a provider's road route across a gap, drawn dotted and always labelled "not recorded".
   */
  kind: 'RECORDED' | 'MISSING' | 'ESTIMATED';
  muted?: boolean;
}

export interface MapPlace {
  id: string;
  name: string;
  shape: 'CIRCLE' | 'POLYGON';
  latitude: number;
  longitude: number;
  radiusMeters: number;
  polygon?: Array<[number, number]> | null;
  active?: boolean;
  draft?: boolean;
}

export interface HeatCell {
  latitude: number;
  longitude: number;
  count: number;
}

export interface GeoMapProps {
  map: MapConfig | null;
  markers?: MapMarker[];
  paths?: MapPath[];
  places?: MapPlace[];
  heat?: HeatCell[];
  /** Small dots for raw recorded readings (history view) */
  dots?: Array<{ id: string; latitude: number; longitude: number; flagged?: boolean }>;
  cluster?: boolean;
  onMarkerClick?: (id: string) => void;
  onMapClick?: (point: LatLng) => void;
  /** Re-fit the view when this key changes */
  fitKey?: string;
  /** Places editor: the draft place was edited directly on the map (Google renderer only) */
  onDraftEdit?: (patch: { latitude?: number; longitude?: number; radiusMeters?: number; polygon?: Array<[number, number]> }) => void;
  className?: string;
  ariaLabel: string;
}

const TONE: Record<MapMarker['tone'], { fill: string; ring: string }> = {
  moving: { fill: 'rgb(var(--primary-rgb))', ring: 'rgb(var(--primary-rgb) / 0.14)' },
  still: { fill: 'rgb(var(--foreground-rgb))', ring: 'rgb(var(--foreground-rgb) / 0.10)' },
  stale: { fill: 'rgb(var(--surface-rgb))', ring: 'rgb(var(--muted-foreground-rgb) / 0.10)' },
  paused: { fill: 'rgb(var(--warning-rgb))', ring: 'rgb(var(--warning-rgb) / 0.12)' },
  muted: { fill: 'rgb(var(--muted-foreground-rgb))', ring: 'rgb(var(--muted-foreground-rgb) / 0.08)' },
};

/**
 * Map without a map library: Web Mercator maths, optional raster tiles from the platform's XYZ setting,
 * and an SVG overlay. With no tile provider configured it draws a plain grid and says so.
 */
export function SvgGeoMap({
  map,
  markers = [],
  paths = [],
  places = [],
  heat = [],
  dots = [],
  cluster = false,
  onMarkerClick,
  onMapClick,
  fitKey,
  className,
  ariaLabel,
}: GeoMapProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [view, setView] = useState<{ center: LatLng; zoom: number }>({ center: { latitude: 20, longitude: 0 }, zoom: 2 });
  const drag = useRef<{ x: number; y: number; moved: boolean; center: { x: number; y: number } } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(200, e.contentRect.width), h: Math.max(200, e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const allPoints = useMemo(() => {
    const pts: LatLng[] = [];
    markers.forEach((m) => pts.push(m));
    paths.forEach((p) => p.points.forEach(([latitude, longitude]) => pts.push({ latitude, longitude })));
    places.forEach((p) => {
      if (p.shape === 'POLYGON' && p.polygon?.length) p.polygon.forEach(([latitude, longitude]) => pts.push({ latitude, longitude }));
      else pts.push({ latitude: p.latitude, longitude: p.longitude });
    });
    heat.forEach((h) => pts.push(h));
    dots.forEach((d) => pts.push(d));
    return pts;
  }, [markers, paths, places, heat, dots]);

  const fit = useCallback(() => setView(fitView(allPoints, size.w, size.h)), [allPoints, size.w, size.h]);

  // Fit once data first arrives, and whenever the caller changes fitKey
  const fittedFor = useRef<string | null>(null);
  useEffect(() => {
    const key = `${fitKey ?? ''}|${allPoints.length > 0}`;
    if (fittedFor.current === key || !allPoints.length) return;
    fittedFor.current = key;
    fit();
  }, [fitKey, allPoints.length, fit]);

  const c = project(view.center.latitude, view.center.longitude, view.zoom);
  const toScreen = (lat: number, lng: number) => {
    const p = project(lat, lng, view.zoom);
    return { x: p.x - c.x + size.w / 2, y: p.y - c.y + size.h / 2 };
  };
  const mpp = metersPerPixel(view.center.latitude, view.zoom);

  const zoomBy = (delta: number, at?: { x: number; y: number }) => {
    setView((v) => {
      const z = Math.max(2, Math.min(19, v.zoom + delta));
      if (z === v.zoom) return v;
      if (!at) return { ...v, zoom: z };
      // Keep the point under the cursor fixed
      const cc = project(v.center.latitude, v.center.longitude, v.zoom);
      const world = { x: cc.x + at.x - size.w / 2, y: cc.y + at.y - size.h / 2 };
      const target = unproject(world.x, world.y, v.zoom);
      const t2 = project(target.latitude, target.longitude, z);
      return { zoom: z, center: unproject(t2.x - (at.x - size.w / 2), t2.y - (at.y - size.h / 2), z) };
    });
  };

  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < 4) return;
    const r = ref.current!.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1 : -1, { x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-map-control]')) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false, center: c };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.moved) setView((v) => ({ ...v, center: unproject(d.center.x - dx, d.center.y - dy, v.zoom) }));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && onMapClick && !(e.target as HTMLElement).closest('[data-marker]')) {
      const r = ref.current!.getBoundingClientRect();
      onMapClick(unproject(c.x + e.clientX - r.left - size.w / 2, c.y + e.clientY - r.top - size.h / 2, view.zoom));
    }
  };

  const tiles = map?.provider === 'XYZ' && map.tileUrlTemplate ? visibleTiles(map.tileUrlTemplate, view.center, view.zoom, size.w, size.h) : [];
  const groups = cluster ? clusterPoints(markers, view.zoom) : markers.map((m) => ({ key: m.id, latitude: m.latitude, longitude: m.longitude, items: [m] }));
  const heatMax = Math.max(1, ...heat.map((h) => h.count));
  const cellPx = Math.max(4, 111 / mpp);

  return (
    <div
      ref={ref}
      role="application"
      aria-label={ariaLabel}
      className={cn('relative overflow-hidden rounded-xl border border-border bg-canvas select-none touch-none', onMapClick ? 'cursor-crosshair' : 'cursor-grab', className)}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (drag.current = null)}
    >
      {tiles.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={t.key} src={t.url} alt="" draggable={false} referrerPolicy="no-referrer" className="absolute pointer-events-none" style={{ left: t.left, top: t.top, width: 256, height: 256 }} />
      ))}
      <svg width={size.w} height={size.h} className="absolute inset-0">
        {!tiles.length && <Graticule size={size} toScreen={toScreen} zoom={view.zoom} center={view.center} />}
        {heat.map((h, i) => {
          const p = toScreen(h.latitude, h.longitude);
          const a = 0.12 + 0.6 * (h.count / heatMax);
          return <rect key={i} x={p.x - cellPx / 2} y={p.y - cellPx / 2} width={cellPx} height={cellPx} rx={2} fill={`rgb(var(--primary-rgb) / ${a.toFixed(2)})`} />;
        })}
        {places.map((pl) => {
          const stroke = pl.draft ? 'rgb(var(--primary-rgb))' : pl.active === false ? 'rgb(var(--muted-foreground-rgb) / 0.5)' : 'rgb(var(--foreground-rgb) / 0.55)';
          const fill = pl.draft ? 'rgb(var(--primary-rgb) / 0.10)' : 'rgb(var(--foreground-rgb) / 0.05)';
          const label = toScreen(pl.latitude, pl.longitude);
          return (
            <g key={pl.id}>
              {pl.shape === 'POLYGON' && pl.polygon?.length ? (
                <polygon points={pl.polygon.map(([la, ln]) => { const p = toScreen(la, ln); return `${p.x},${p.y}`; }).join(' ')} fill={fill} stroke={stroke} strokeWidth={1.5} strokeDasharray={pl.active === false ? '4 4' : undefined} />
              ) : (
                <circle cx={label.x} cy={label.y} r={Math.max(3, pl.radiusMeters / mpp)} fill={fill} stroke={stroke} strokeWidth={1.5} strokeDasharray={pl.active === false ? '4 4' : undefined} />
              )}
              {view.zoom >= 12 && (
                <text x={label.x} y={label.y + (pl.shape === 'CIRCLE' ? Math.max(3, pl.radiusMeters / mpp) : 0) + 14} textAnchor="middle" className="fill-foreground/70 text-[11px] font-medium" style={{ paintOrder: 'stroke', stroke: 'rgb(var(--surface-rgb))', strokeWidth: 3 }}>
                  {pl.name}
                </text>
              )}
            </g>
          );
        })}
        {paths.map((p) =>
          p.points.length < 2 ? null : (
            <polyline
              key={p.id}
              points={p.points.map(([la, ln]) => { const s = toScreen(la, ln); return `${s.x},${s.y}`; }).join(' ')}
              fill="none"
              stroke={p.kind === 'MISSING' ? 'rgb(var(--muted-foreground-rgb) / 0.7)' : p.kind === 'ESTIMATED' ? 'rgb(var(--warning-rgb))' : p.muted ? 'rgb(var(--primary-rgb) / 0.35)' : 'rgb(var(--primary-rgb))'}
              strokeWidth={p.kind === 'MISSING' ? 1.5 : p.kind === 'ESTIMATED' ? 2 : 3}
              strokeDasharray={p.kind === 'MISSING' ? '2 6' : p.kind === 'ESTIMATED' ? '1 5' : undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ),
        )}
        {dots.map((d) => {
          const s = toScreen(d.latitude, d.longitude);
          return <circle key={d.id} cx={s.x} cy={s.y} r={2} fill={d.flagged ? 'rgb(var(--destructive-rgb))' : 'rgb(var(--primary-rgb) / 0.7)'} />;
        })}
        {groups.map((g) => {
          const s = toScreen(g.latitude, g.longitude);
          if (g.items.length > 1) {
            return (
              <g key={g.key} data-marker className="cursor-pointer" onClick={() => setView({ center: { latitude: g.latitude, longitude: g.longitude }, zoom: Math.min(19, view.zoom + 2) })}>
                <circle cx={s.x} cy={s.y} r={15} fill="rgb(var(--surface-rgb))" stroke="rgb(var(--foreground-rgb) / 0.5)" strokeWidth={1.5} />
                <text x={s.x} y={s.y} textAnchor="middle" dy="0.35em" className="fill-foreground text-[11px] font-medium tabular-nums">{g.items.length}</text>
              </g>
            );
          }
          const m = g.items[0];
          const tone = TONE[m.tone];
          const ring = m.accuracyMeters ? Math.min(400, m.accuracyMeters / mpp) : 0;
          return (
            <g key={m.id} data-marker className={onMarkerClick ? 'cursor-pointer' : undefined} onClick={() => onMarkerClick?.(m.id)}>
              {ring > 7 && <circle cx={s.x} cy={s.y} r={ring} fill={tone.ring} stroke={tone.fill} strokeOpacity={0.25} />}
              {m.selected && <circle cx={s.x} cy={s.y} r={11} fill="none" stroke="rgb(var(--primary-rgb))" strokeWidth={2} />}
              <circle cx={s.x} cy={s.y} r={6} fill={tone.fill} stroke={m.tone === 'stale' ? 'rgb(var(--muted-foreground-rgb))' : 'rgb(var(--surface-rgb))'} strokeWidth={2} strokeDasharray={m.tone === 'stale' ? '2 2' : undefined} />
              {m.label && view.zoom >= 11 && (
                <text x={s.x + 10} y={s.y} dy="0.35em" className="fill-foreground text-[11px] font-medium" style={{ paintOrder: 'stroke', stroke: 'rgb(var(--surface-rgb))', strokeWidth: 3 }}>
                  {m.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <div data-map-control className="absolute right-3 top-3 flex flex-col rounded-lg border border-border bg-surface shadow-xs overflow-hidden">
        <button type="button" aria-label="Zoom in" className="h-8 w-8 grid place-items-center text-muted-foreground hover:bg-surface-hover hover:text-foreground transition-colors" onClick={() => zoomBy(1)}>
          <Plus className="h-4 w-4" strokeWidth={1.5} />
        </button>
        <button type="button" aria-label="Zoom out" className="h-8 w-8 grid place-items-center border-t border-border text-muted-foreground hover:bg-surface-hover hover:text-foreground transition-colors" onClick={() => zoomBy(-1)}>
          <Minus className="h-4 w-4" strokeWidth={1.5} />
        </button>
        <button type="button" aria-label="Fit to data" className="h-8 w-8 grid place-items-center border-t border-border text-muted-foreground hover:bg-surface-hover hover:text-foreground transition-colors" onClick={fit}>
          <Crosshair className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>
      <ScaleBar mpp={mpp} />
      <div className="absolute bottom-2 right-3 text-[10px] text-muted-foreground bg-surface/80 rounded px-1.5 py-0.5 pointer-events-none">
        {tiles.length ? map?.attribution : 'No base map configured by the platform · positions are exact'}
      </div>
    </div>
  );
}

function ScaleBar({ mpp }: { mpp: number }) {
  const steps = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000];
  const meters = steps.find((s) => s / mpp >= 60) ?? steps[steps.length - 1];
  const px = meters / mpp;
  return (
    <div className="absolute bottom-2 left-3 pointer-events-none">
      <div className="h-1.5 border-x border-b border-foreground/60" style={{ width: px }} />
      <div className="text-[10px] text-muted-foreground tabular-nums mt-0.5">{meters >= 1000 ? `${meters / 1000} km` : `${meters} m`}</div>
    </div>
  );
}

function Graticule({ size, toScreen, zoom, center }: { size: { w: number; h: number }; toScreen: (a: number, b: number) => { x: number; y: number }; zoom: number; center: LatLng }) {
  // Grid step in degrees chosen so lines are 80–160 px apart
  const degPerPx = 360 / (256 * 2 ** zoom);
  const raw = degPerPx * 100;
  const step = [0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 45].find((s) => s >= raw) ?? 45;
  const spanLng = (size.w * degPerPx) / 2 + step;
  const spanLat = (size.h * degPerPx) / 2 + step;
  const lines: React.ReactNode[] = [];
  for (let lng = Math.floor((center.longitude - spanLng) / step) * step; lng <= center.longitude + spanLng; lng += step) {
    const x = toScreen(center.latitude, lng).x;
    lines.push(<line key={`v${lng}`} x1={x} x2={x} y1={0} y2={size.h} stroke="rgb(var(--foreground-rgb) / 0.06)" />);
  }
  for (let lat = Math.floor((center.latitude - spanLat * 1.5) / step) * step; lat <= center.latitude + spanLat * 1.5; lat += step) {
    const y = toScreen(lat, center.longitude).y;
    lines.push(<line key={`h${lat}`} x1={0} x2={size.w} y1={y} y2={y} stroke="rgb(var(--foreground-rgb) / 0.06)" />);
  }
  return <g>{lines}</g>;
}

/**
 * The map every Location Intelligence screen uses. Google Maps when the workspace map is Google and the
 * script loads; otherwise our own SVG map (with the platform's fallback tiles), saying why.
 */
export function GeoMap(props: GeoMapProps) {
  const failure = useGoogleFailure();
  if (chooseRenderer(props.map, failure !== null) === 'GOOGLE') {
    return <GoogleMapRenderer {...props} onFail={reportGoogleFailure} />;
  }
  const fallbackMap: MapConfig | null =
    props.map?.provider === 'GOOGLE_MAPS'
      ? props.map.fallback
        ? { provider: 'XYZ', tileUrlTemplate: props.map.fallback.tileUrlTemplate, attribution: props.map.fallback.attribution }
        : { provider: 'NONE', tileUrlTemplate: null, attribution: null }
      : props.map;
  return (
    <div className={cn('relative', props.className)}>
      <SvgGeoMap {...props} map={fallbackMap} className="absolute inset-0 h-full" />
      {failure && (
        <p role="status" className="absolute left-3 top-3 max-w-[70%] rounded-md bg-surface/95 border border-border px-2 py-1 text-xs text-muted-foreground">
          Google Maps could not load ({failure}). Showing the basic map.
        </p>
      )}
    </div>
  );
}
