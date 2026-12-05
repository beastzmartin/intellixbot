'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { clusterPoints, ESTIMATED_ROUTE_LABEL } from '@/lib/location-intel/geo-math';
import { GoogleNamespace, loadGoogleMaps, onGoogleAuthFailure, reportGoogleReady } from '@/lib/location-intel/google-loader';
import type { GeoMapProps, MapMarker } from './GeoMap';

/** Graphite colours resolved from the CSS variables, so Google overlays match light and dark themes. */
function palette() {
  const css = getComputedStyle(document.documentElement);
  const rgb = (v: string) => `rgb(${css.getPropertyValue(v).trim().split(/\s+/).join(',')})`;
  return {
    primary: rgb('--primary-rgb'),
    foreground: rgb('--foreground-rgb'),
    muted: rgb('--muted-foreground-rgb'),
    warning: rgb('--warning-rgb'),
    danger: rgb('--destructive-rgb'),
    surface: rgb('--surface-rgb'),
  };
}

const isDark = () => document.documentElement.classList.contains('dark') || document.documentElement.dataset.theme === 'dark';

/**
 * The same map, drawn on Google Maps: accuracy rings (Circle), people (AdvancedMarkerElement with a Map ID,
 * classic symbol markers without one), our own grid clustering, places as Circle / Polygon (the draft one
 * editable), recorded paths as Polylines, "no data" connectors dashed, estimated routes dotted and
 * labelled, heat cells as Rectangles (HeatmapLayer is deprecated). Calls onFail when Google refuses.
 */
export function GoogleMapRenderer(props: GeoMapProps & { onFail: (reason: string) => void }) {
  const { map, markers = [], paths = [], places = [], heat = [], dots = [], cluster, onMarkerClick, onMapClick, onDraftEdit, fitKey, className, ariaLabel, onFail } = props;
  const el = useRef<HTMLDivElement>(null);
  const gRef = useRef<GoogleNamespace>(null);
  const mapRef = useRef<GoogleNamespace>(null);
  const overlays = useRef<GoogleNamespace[]>([]);
  const listeners = useRef<GoogleNamespace[]>([]);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(3);
  const fitted = useRef<string | null>(null);
  const cb = useRef({ onMarkerClick, onMapClick, onDraftEdit });
  cb.current = { onMarkerClick, onMapClick, onDraftEdit };

  // Load and create the map once
  useEffect(() => {
    let alive = true;
    const off = onGoogleAuthFailure((reason) => alive && onFail(reason));
    loadGoogleMaps(map!.browserApiKey!)
      .then(async (google) => {
        if (!alive || !el.current) return;
        const { Map } = await google.maps.importLibrary('maps');
        gRef.current = google;
        const opts: Record<string, unknown> = {
          center: { lat: 20, lng: 0 },
          zoom: 3,
          clickableIcons: false,
          streetViewControl: false,
          mapTypeControl: false,
          fullscreenControl: false,
          gestureHandling: 'greedy',
        };
        if (map!.mapId) {
          opts.mapId = map!.mapId;
          opts.colorScheme = isDark() ? 'DARK' : 'LIGHT';
        }
        const m = new Map(el.current, opts);
        mapRef.current = m;
        m.addListener('zoom_changed', () => setZoom(m.getZoom() ?? 3));
        m.addListener('click', (e: GoogleNamespace) => {
          if (e?.latLng) cb.current.onMapClick?.({ latitude: e.latLng.lat(), longitude: e.latLng.lng() });
        });
        setReady(true);
        reportGoogleReady();
      })
      .catch((e: Error) => alive && onFail(e.message));
    return () => {
      alive = false;
      off();
    };
    // The map is created once per key; data changes are handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map?.browserApiKey, map?.mapId]);

  // Draw overlays whenever data or zoom changes
  useEffect(() => {
    const google = gRef.current;
    const m = mapRef.current;
    if (!ready || !google || !m) return;
    overlays.current.forEach((o) => (o.setMap ? o.setMap(null) : (o.map = null)));
    overlays.current = [];
    listeners.current.forEach((l) => l.remove());
    listeners.current = [];
    const c = palette();
    const add = (o: GoogleNamespace) => overlays.current.push(o);

    heat.forEach((h) => {
      const max = Math.max(1, ...heat.map((x) => x.count));
      const d = 0.0005; // ~110 m cell, centred
      add(new google.maps.Rectangle({
        map: m,
        bounds: { north: h.latitude + d, south: h.latitude - d, east: h.longitude + d, west: h.longitude - d },
        strokeWeight: 0,
        fillColor: c.primary,
        fillOpacity: 0.12 + 0.6 * (h.count / max),
        clickable: false,
      }));
    });

    places.forEach((pl) => {
      const style = {
        map: m,
        strokeColor: pl.draft ? c.primary : pl.active === false ? c.muted : c.foreground,
        strokeOpacity: pl.active === false ? 0.5 : 0.7,
        strokeWeight: 1.5,
        fillColor: pl.draft ? c.primary : c.foreground,
        fillOpacity: pl.draft ? 0.12 : 0.05,
        clickable: !!pl.draft,
        editable: !!pl.draft && !!cb.current.onDraftEdit,
        draggable: !!pl.draft && !!cb.current.onDraftEdit,
      };
      if (pl.shape === 'POLYGON' && pl.polygon?.length) {
        const poly = new google.maps.Polygon({ ...style, paths: pl.polygon.map(([lat, lng]) => ({ lat, lng })) });
        add(poly);
        if (pl.draft) {
          const emit = () =>
            cb.current.onDraftEdit?.({
              polygon: poly.getPath().getArray().map((p: GoogleNamespace) => [Number(p.lat().toFixed(6)), Number(p.lng().toFixed(6))] as [number, number]),
            });
          listeners.current.push(poly.getPath().addListener('set_at', emit), poly.getPath().addListener('insert_at', emit), poly.addListener('dragend', emit));
        }
      } else {
        const circle = new google.maps.Circle({ ...style, center: { lat: pl.latitude, lng: pl.longitude }, radius: pl.radiusMeters });
        add(circle);
        if (pl.draft) {
          listeners.current.push(
            circle.addListener('radius_changed', () => cb.current.onDraftEdit?.({ radiusMeters: Math.round(circle.getRadius()) })),
            circle.addListener('dragend', () => {
              const ctr = circle.getCenter();
              cb.current.onDraftEdit?.({ latitude: Number(ctr.lat().toFixed(6)), longitude: Number(ctr.lng().toFixed(6)) });
            }),
          );
        }
      }
    });

    paths.forEach((p) => {
      if (p.points.length < 2) return;
      const path = p.points.map(([lat, lng]) => ({ lat, lng }));
      if (p.kind === 'RECORDED') {
        add(new google.maps.Polyline({ map: m, path, strokeColor: c.primary, strokeOpacity: p.muted ? 0.35 : 1, strokeWeight: 3, clickable: false }));
      } else {
        const color = p.kind === 'ESTIMATED' ? c.warning : c.muted;
        const repeat = p.kind === 'ESTIMATED' ? '8px' : '12px';
        add(new google.maps.Polyline({
          map: m,
          path,
          strokeOpacity: 0,
          clickable: p.kind === 'ESTIMATED',
          icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.9, strokeColor: color, scale: 2 }, offset: '0', repeat }],
          ...(p.kind === 'ESTIMATED' ? { title: ESTIMATED_ROUTE_LABEL } : {}),
        }));
      }
    });

    // Raw readings: capped so very long histories stay responsive (the timeline lists every reading)
    const step = Math.max(1, Math.ceil(dots.length / 1500));
    dots.filter((_, i) => i % step === 0).forEach((d) =>
      add(new google.maps.Circle({ map: m, center: { lat: d.latitude, lng: d.longitude }, radius: Math.max(2, 2 * 156_543 / 2 ** zoom), strokeWeight: 0, fillColor: d.flagged ? c.danger : c.primary, fillOpacity: 0.7, clickable: false })),
    );

    const groups = cluster ? clusterPoints(markers, zoom) : markers.map((mk) => ({ key: mk.id, latitude: mk.latitude, longitude: mk.longitude, items: [mk] }));
    groups.forEach((g) => {
      if (g.items.length > 1) {
        const mk = marker(google, m, c, { lat: g.latitude, lng: g.longitude }, String(g.items.length), 'cluster', !!map!.mapId);
        listeners.current.push(mk.addListener(map!.mapId ? 'gmp-click' : 'click', () => {
          m.panTo({ lat: g.latitude, lng: g.longitude });
          m.setZoom(Math.min(19, zoom + 2));
        }));
        add(mk);
        return;
      }
      const it: MapMarker = g.items[0];
      if (it.accuracyMeters && it.accuracyMeters > 0) {
        add(new google.maps.Circle({ map: m, center: { lat: it.latitude, lng: it.longitude }, radius: it.accuracyMeters, strokeColor: c.primary, strokeOpacity: 0.25, strokeWeight: 1, fillColor: it.tone === 'moving' ? c.primary : c.foreground, fillOpacity: 0.1, clickable: false }));
      }
      const mk = marker(google, m, c, { lat: it.latitude, lng: it.longitude }, it.label ?? '', it.tone, !!map!.mapId, it.selected);
      if (cb.current.onMarkerClick) listeners.current.push(mk.addListener(map!.mapId ? 'gmp-click' : 'click', () => cb.current.onMarkerClick?.(it.id)));
      add(mk);
    });
  }, [ready, zoom, markers, paths, places, heat, dots, cluster, map]);

  // Fit to the data the first time it arrives and whenever fitKey changes
  useEffect(() => {
    const google = gRef.current;
    const m = mapRef.current;
    if (!ready || !google || !m) return;
    const pts: Array<{ lat: number; lng: number }> = [];
    markers.forEach((p) => pts.push({ lat: p.latitude, lng: p.longitude }));
    paths.forEach((p) => p.points.forEach(([lat, lng]) => pts.push({ lat, lng })));
    places.forEach((p) => (p.polygon?.length ? p.polygon.forEach(([lat, lng]) => pts.push({ lat, lng })) : pts.push({ lat: p.latitude, lng: p.longitude })));
    heat.forEach((h) => pts.push({ lat: h.latitude, lng: h.longitude }));
    dots.forEach((d) => pts.push({ lat: d.latitude, lng: d.longitude }));
    const key = `${fitKey ?? ''}|${pts.length > 0}`;
    if (!pts.length || fitted.current === key) return;
    fitted.current = key;
    if (pts.length === 1) {
      m.setCenter(pts[0]);
      m.setZoom(15);
      return;
    }
    const b = new google.maps.LatLngBounds();
    pts.forEach((p) => b.extend(p));
    m.fitBounds(b, 48);
  }, [ready, fitKey, markers, paths, places, heat, dots]);

  return (
    <div className={cn('relative overflow-hidden rounded-xl border border-border bg-canvas', className)}>
      <div ref={el} role="application" aria-label={ariaLabel} className="absolute inset-0" />
      {!ready && (
        <div className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} /> Loading Google Maps</span>
        </div>
      )}
      {paths.some((p) => p.kind === 'ESTIMATED') && (
        <p className="absolute left-3 bottom-8 rounded-md bg-surface/95 border border-border px-2 py-1 text-[11px] text-muted-foreground">
          Dotted amber: {ESTIMATED_ROUTE_LABEL.toLowerCase()} (Google Routes)
        </p>
      )}
    </div>
  );
}

/** A person, cluster or reading marker. Advanced markers need a Map ID; without one, classic symbol markers. */
function marker(
  google: GoogleNamespace,
  m: GoogleNamespace,
  c: ReturnType<typeof palette>,
  position: { lat: number; lng: number },
  label: string,
  tone: MapMarker['tone'] | 'cluster',
  advanced: boolean,
  selected = false,
): GoogleNamespace {
  const fill = tone === 'moving' ? c.primary : tone === 'still' ? c.foreground : tone === 'paused' ? c.warning : tone === 'cluster' ? c.surface : c.muted;
  if (advanced && google.maps.marker?.AdvancedMarkerElement) {
    const node = document.createElement('div');
    if (tone === 'cluster') {
      node.style.cssText = `min-width:28px;height:28px;border-radius:14px;background:${c.surface};border:1.5px solid ${c.foreground};display:grid;place-items:center;font:500 11px system-ui;color:${c.foreground}`;
      node.textContent = label;
    } else {
      node.style.cssText = `width:12px;height:12px;border-radius:6px;background:${tone === 'stale' ? c.surface : fill};border:2px ${tone === 'stale' ? 'dashed ' + c.muted : 'solid ' + c.surface};box-shadow:${selected ? `0 0 0 3px ${c.primary}` : 'none'}`;
      node.title = label;
    }
    return new google.maps.marker.AdvancedMarkerElement({ map: m, position, content: node, title: label });
  }
  return new google.maps.Marker({
    map: m,
    position,
    title: label,
    label: tone === 'cluster' ? { text: label, color: c.foreground, fontSize: '11px' } : undefined,
    icon: {
      path: google.maps.SymbolPath.CIRCLE,
      scale: tone === 'cluster' ? 14 : 6,
      fillColor: tone === 'stale' ? c.surface : fill,
      fillOpacity: 1,
      strokeColor: selected ? c.primary : tone === 'stale' ? c.muted : c.surface,
      strokeWeight: selected ? 3 : 2,
    },
  });
}
