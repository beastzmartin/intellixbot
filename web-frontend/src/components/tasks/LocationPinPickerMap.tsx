'use client';

import React, { useId, useMemo, useRef, useState } from 'react';
import { Crosshair, Loader2, MapPin, Navigation, Search, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export interface LocationVerificationConfigValue {
  enabled: boolean;
  latitude?: number | null;
  longitude?: number | null;
  radiusMeters: number;
  maxAccuracyMeters?: number;
  locationLabel?: string;
  address?: string;
  instructions?: string;
}

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

interface LocationPinPickerMapProps {
  value: LocationVerificationConfigValue;
  onChange: (next: LocationVerificationConfigValue) => void;
  disabled?: boolean;
}

const RADIUS_PRESETS = [50, 100, 200, 500];

/**
 * Interactive pin-drop coordinate picker with optional OpenStreetMap Nominatim
 * search, one-shot current GPS capture, geofence radius preview, and manual fallback.
 */
export function LocationPinPickerMap({ value, onChange, disabled = false }: LocationPinPickerMapProps) {
  const baseId = useId();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NominatimResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [capturingGps, setCapturingGps] = useState(false);
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(3); // 1=wide (~2km), 5=tight (~150m)
  const svgRef = useRef<SVGSVGElement | null>(null);

  const hasCoords =
    typeof value.latitude === 'number' &&
    typeof value.longitude === 'number' &&
    !Number.isNaN(value.latitude) &&
    !Number.isNaN(value.longitude);

  // Span in meters across half-width of the SVG canvas (from center to edge)
  const halfSpanMeters = useMemo(() => {
    const baseByZoom: Record<number, number> = {
      1: 2000,
      2: 1000,
      3: 500,
      4: 250,
      5: 120,
    };
    const minSpanForRadius = Math.max(value.radiusMeters * 1.6, 120);
    return Math.max(baseByZoom[zoomLevel] || 500, minSpanForRadius);
  }, [zoomLevel, value.radiusMeters]);

  const radiusCircleRatio = useMemo(() => {
    const ratio = value.radiusMeters / halfSpanMeters;
    return Math.max(0.05, Math.min(0.46, ratio * 0.45));
  }, [value.radiusMeters, halfSpanMeters]);

  const handleSearchAddress = async () => {
    const q = searchQuery.trim();
    if (!q || disabled) return;
    setSearching(true);
    setSearchMessage(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`,
        { signal: controller.signal, headers: { Accept: 'application/json' } },
      );
      if (!resp.ok) {
        throw new Error(`Geocoding service responded with HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as NominatimResult[];
      setSearchResults(data || []);
      if (!data || data.length === 0) {
        setSearchMessage('No matching places found. You can enter Latitude & Longitude manually below.');
      }
    } catch {
      setSearchResults([]);
      setSearchMessage(
        'Address lookup unavailable offline or timed out. Drop a pin manually or enter Latitude & Longitude below.',
      );
    } finally {
      window.clearTimeout(timer);
      setSearching(false);
    }
  };

  const handleSelectPlace = (place: NominatimResult) => {
    const lat = Number(place.lat);
    const lon = Number(place.lon);
    if (Number.isNaN(lat) || Number.isNaN(lon)) return;
    onChange({
      ...value,
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lon.toFixed(6)),
      address: place.display_name,
      locationLabel: value.locationLabel || place.display_name.split(',')[0]?.trim() || 'Task Site',
    });
    setSearchResults([]);
    setSearchMessage(null);
  };

  const handleUseCurrentGps = () => {
    if (disabled) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsMessage('Browser geolocation is unavailable on this device. Enter coordinates manually below.');
      return;
    }
    setCapturingGps(true);
    setGpsMessage(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        onChange({
          ...value,
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
        });
        setCapturingGps(false);
        setGpsMessage(
          `Captured current coordinates (±${Math.round(position.coords.accuracy || 0)}m accuracy).`,
        );
      },
      (err) => {
        setCapturingGps(false);
        setGpsMessage(
          err.code === 1
            ? 'Location permission denied. Enable browser location permission or enter coordinates manually.'
            : `Unable to capture GPS (${err.message}). You can enter Latitude & Longitude directly below.`,
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  };

  // Allows nudging/re-centering the pin directly on the interactive SVG site canvas
  const handleCanvasClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (disabled || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const normX = (event.clientX - rect.left) / rect.width - 0.5; // -0.5 .. +0.5
    const normY = 0.5 - (event.clientY - rect.top) / rect.height; // north up

    const baseLat = hasCoords ? Number(value.latitude) : 0;
    const baseLon = hasCoords ? Number(value.longitude) : 0;
    const dxMeters = normX * 2 * halfSpanMeters;
    const dyMeters = normY * 2 * halfSpanMeters;

    const dLat = dyMeters / 111320;
    const cosLat = Math.max(0.15, Math.cos((baseLat * Math.PI) / 180));
    const dLon = dxMeters / (111320 * cosLat);

    onChange({
      ...value,
      latitude: Number(Math.max(-90, Math.min(90, baseLat + dLat)).toFixed(6)),
      longitude: Number(Math.max(-180, Math.min(180, baseLon + dLon)).toFixed(6)),
    });
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-background/50 p-3.5">
      {/* Address Search & One-Time GPS */}
      <div className="space-y-2">
        <label htmlFor={`${baseId}-search`} className="block text-xs font-medium text-foreground">
          Search site address or drop a pin
        </label>
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id={`${baseId}-search`}
              type="text"
              value={searchQuery}
              disabled={disabled}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSearchAddress();
                }
              }}
              placeholder="Search street, building, warehouse, or city..."
              className="h-9 w-full rounded-lg border border-input-border bg-input pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-ring"
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled || searching || !searchQuery.trim()}
            onClick={() => void handleSearchAddress()}
          >
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            Search
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || capturingGps}
            onClick={handleUseCurrentGps}
          >
            {capturingGps ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Use Current GPS
          </Button>
        </div>

        <p className="text-[11px] text-muted-foreground">
          Location is only requested once on explicit click — never tracked continuously in the background.
        </p>

        {searchMessage ? (
          <p className="text-xs text-warning" role="status">
            {searchMessage}
          </p>
        ) : null}
        {gpsMessage ? (
          <p className="text-xs text-muted-foreground" role="status">
            {gpsMessage}
          </p>
        ) : null}

        {searchResults.length > 0 ? (
          <ul
            aria-label="Matching site locations"
            className="max-h-36 overflow-y-auto divide-y divide-border rounded-lg border border-border bg-surface text-xs"
          >
            {searchResults.map((place) => (
              <li key={place.place_id}>
                <button
                  type="button"
                  onClick={() => handleSelectPlace(place)}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-surface-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="line-clamp-2">{place.display_name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Interactive Geofence Canvas */}
      <div className="relative overflow-hidden rounded-xl border border-border bg-surface">
        <div className="flex items-center justify-between border-b border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground">
          <span>
            {hasCoords
              ? `Pinned: ${Number(value.latitude).toFixed(5)}, ${Number(value.longitude).toFixed(5)} · Radius ${value.radiusMeters}m`
              : 'Click anywhere on the grid or search above to place the site pin'}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoomLevel((z) => Math.min(5, z + 1))}
              aria-label="Zoom in map preview"
              className="inline-flex h-6 w-6 min-h-6 min-w-6 items-center justify-center rounded border border-border bg-background hover:bg-surface-hover"
            >
              <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoomLevel((z) => Math.max(1, z - 1))}
              aria-label="Zoom out map preview"
              className="inline-flex h-6 w-6 min-h-6 min-w-6 items-center justify-center rounded border border-border bg-background hover:bg-surface-hover"
            >
              <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <svg
          ref={svgRef}
          viewBox="0 0 400 180"
          role="img"
          aria-label={
            hasCoords
              ? `Interactive geofence map centered at latitude ${value.latitude}, longitude ${value.longitude} with ${value.radiusMeters} meter radius`
              : 'Interactive geofence map canvas. Click to drop a coordinate pin.'
          }
          onClick={handleCanvasClick}
          className="h-44 w-full cursor-crosshair select-none bg-[radial-gradient(circle_at_center,rgba(79,70,229,0.08),transparent_70%)]"
        >
          {/* Coordinate Grid Lines */}
          {[40, 80, 120, 160, 200, 240, 280, 320, 360].map((x) => (
            <line
              key={`v-${x}`}
              x1={x}
              y1={0}
              x2={x}
              y2={180}
              stroke="currentColor"
              strokeOpacity={x === 200 ? 0.16 : 0.06}
              strokeDasharray={x === 200 ? '4 4' : undefined}
            />
          ))}
          {[30, 60, 90, 120, 150].map((y) => (
            <line
              key={`h-${y}`}
              x1={0}
              y1={y}
              x2={400}
              y2={y}
              stroke="currentColor"
              strokeOpacity={y === 90 ? 0.16 : 0.06}
              strokeDasharray={y === 90 ? '4 4' : undefined}
            />
          ))}

          {/* Geofence Allowed Radius Circle */}
          {hasCoords ? (
            <>
              <circle
                cx={200}
                cy={90}
                r={radiusCircleRatio * 180}
                fill="rgba(79, 70, 229, 0.14)"
                stroke="#4f46e5"
                strokeWidth={2}
                strokeDasharray="5 3"
              />
              <circle cx={200} cy={90} r={5} fill="#4f46e5" stroke="#ffffff" strokeWidth={2} />
            </>
          ) : (
            <text
              x={200}
              y={94}
              textAnchor="middle"
              fill="currentColor"
              fillOpacity={0.55}
              fontSize="11"
            >
              Click to drop pin or enter coordinates below
            </text>
          )}
        </svg>

        <div className="flex items-center justify-between border-t border-border/60 px-3 py-1 text-[10px] text-muted-foreground">
          <span>Viewport: ±{halfSpanMeters}m around pin</span>
          <span className="inline-flex items-center gap-1">
            <Crosshair className="h-3 w-3" aria-hidden="true" /> Click grid to fine-tune coordinates
          </span>
        </div>
      </div>

      {/* Explicit Coordinates & Geofence Controls */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${baseId}-lat`} className="mb-1 block text-xs font-medium text-foreground">
            Target Latitude (-90 to 90)
          </label>
          <input
            id={`${baseId}-lat`}
            type="number"
            step="0.000001"
            min={-90}
            max={90}
            disabled={disabled}
            value={value.latitude ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              onChange({ ...value, latitude: raw === '' ? null : Number(raw) });
            }}
            placeholder="e.g. 25.204849"
            className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
          />
        </div>
        <div>
          <label htmlFor={`${baseId}-lon`} className="mb-1 block text-xs font-medium text-foreground">
            Target Longitude (-180 to 180)
          </label>
          <input
            id={`${baseId}-lon`}
            type="number"
            step="0.000001"
            min={-180}
            max={180}
            disabled={disabled}
            value={value.longitude ?? ''}
            onChange={(e) => {
              const raw = e.target.value;
              onChange({ ...value, longitude: raw === '' ? null : Number(raw) });
            }}
            placeholder="e.g. 55.270783"
            className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
          />
        </div>
      </div>

      {/* Radius Presets & Max Accuracy */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <span className="mb-1 block text-xs font-medium text-foreground">Allowed Radius (meters)</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {RADIUS_PRESETS.map((meters) => {
              const active = Number(value.radiusMeters) === meters;
              return (
                <button
                  key={meters}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange({ ...value, radiusMeters: meters })}
                  className={`h-7 min-h-7 rounded-md border px-2 text-xs font-medium transition-colors ${
                    active
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {meters}m
                </button>
              );
            })}
            <input
              id={`${baseId}-radius`}
              aria-label="Custom allowed radius in meters"
              type="number"
              min={10}
              max={10000}
              disabled={disabled}
              value={value.radiusMeters || 100}
              onChange={(e) =>
                onChange({ ...value, radiusMeters: Math.max(10, Number(e.target.value) || 100) })
              }
              className="h-7 w-20 rounded-md border border-input-border bg-input px-2 text-xs text-foreground"
            />
          </div>
        </div>

        <div>
          <label htmlFor={`${baseId}-accuracy`} className="mb-1 block text-xs font-medium text-foreground">
            Max GPS Accuracy Tolerance
          </label>
          <select
            id={`${baseId}-accuracy`}
            disabled={disabled}
            value={value.maxAccuracyMeters ?? 250}
            onChange={(e) => onChange({ ...value, maxAccuracyMeters: Number(e.target.value) })}
            className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
          >
            <option value={100}>Strict (±100m)</option>
            <option value={250}>Standard (±250m)</option>
            <option value={500}>Relaxed (±500m indoor sites)</option>
          </select>
        </div>
      </div>

      {/* Site Label & Arrival Instructions */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${baseId}-label`} className="mb-1 block text-xs font-medium text-foreground">
            Site / Branch Name
          </label>
          <input
            id={`${baseId}-label`}
            type="text"
            disabled={disabled}
            value={value.locationLabel || ''}
            onChange={(e) => onChange({ ...value, locationLabel: e.target.value })}
            placeholder="e.g. Warehouse Gate B"
            className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
          />
        </div>
        <div>
          <label htmlFor={`${baseId}-instructions`} className="mb-1 block text-xs font-medium text-foreground">
            On-Site Verification Instructions
          </label>
          <input
            id={`${baseId}-instructions`}
            type="text"
            disabled={disabled}
            value={value.instructions || ''}
            onChange={(e) => onChange({ ...value, instructions: e.target.value })}
            placeholder="e.g. Check in near main reception"
            className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
          />
        </div>
      </div>
    </div>
  );
}
