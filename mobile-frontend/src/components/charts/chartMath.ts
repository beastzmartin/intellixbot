/**
 * Pure helpers for the lightweight chart components (no SVG dependency).
 * Kept separate so the geometry and the spoken summaries are unit-tested.
 */

export interface ChartDatum {
  readonly label: string;
  readonly value: number;
}

/** Finite, non-negative numbers only; anything else counts as 0. */
export function safeValue(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/** Clamp a ratio into [0, 1]; a zero or invalid total gives 0. */
export function ratio(value: number | null | undefined, total: number | null | undefined): number {
  const t = safeValue(total);
  if (t === 0) {
    return 0;
  }
  return Math.min(1, safeValue(value) / t);
}

/**
 * Splits `ticks` ring positions between segments in proportion to their values
 * (largest-remainder method, so the counts always add up to `ticks` when the
 * total is positive, and every non-zero segment gets at least one tick).
 */
export function allocateTicks(values: ReadonlyArray<number>, ticks: number): number[] {
  const clean = values.map(safeValue);
  const total = clean.reduce((a, b) => a + b, 0);
  if (total === 0 || ticks <= 0) {
    return clean.map(() => 0);
  }
  const exact = clean.map(v => (v / total) * ticks);
  const out = exact.map(Math.floor);
  // Guarantee visibility for small non-zero segments.
  clean.forEach((v, i) => {
    if (v > 0 && out[i] === 0) {
      out[i] = 1;
    }
  });
  let assigned = out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, i) => ({i, rem: e - Math.floor(e)}))
    .sort((a, b) => b.rem - a.rem);
  let k = 0;
  while (assigned < ticks && order.length > 0) {
    const idx = order[k % order.length]?.i ?? 0;
    if ((clean[idx] ?? 0) > 0) {
      out[idx] = (out[idx] ?? 0) + 1;
      assigned += 1;
    }
    k += 1;
  }
  // Over-allocation can only come from the minimum-one rule: take from the largest.
  while (assigned > ticks) {
    let largest = 0;
    out.forEach((n, i) => {
      if (n > (out[largest] ?? 0)) {
        largest = i;
      }
    });
    out[largest] = (out[largest] ?? 0) - 1;
    assigned -= 1;
  }
  return out;
}

export interface Segment {
  readonly left: number;
  readonly top: number;
  readonly length: number;
  readonly angleDeg: number;
}

/**
 * Line chart geometry: point i is placed at x = i * step, y measured from the
 * top. Returns the connecting segments, each drawn as a rotated hairline view.
 */
export function lineSegments(values: ReadonlyArray<number>, width: number, height: number): {
  points: ReadonlyArray<{x: number; y: number}>;
  segments: ReadonlyArray<Segment>;
} {
  const clean = values.map(safeValue);
  const max = Math.max(1, ...clean);
  const step = clean.length > 1 ? width / (clean.length - 1) : 0;
  const points = clean.map((v, i) => ({x: i * step, y: height - (v / max) * height}));
  const segments: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a == null || b == null) {
      continue;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.sqrt(dx * dx + dy * dy);
    // Views rotate around their centre: place the centre at the midpoint.
    segments.push({
      left: (a.x + b.x) / 2 - length / 2,
      top: (a.y + b.y) / 2,
      length,
      angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
    });
  }
  return {points, segments};
}

/** A screen-reader sentence for a set of labelled values. */
export function describeSeries(title: string, data: ReadonlyArray<ChartDatum>, unit = ''): string {
  if (data.length === 0) {
    return `${title}: no data.`;
  }
  const parts = data.map(d => `${d.label} ${formatNumber(d.value)}${unit}`);
  return `${title}: ${parts.join(', ')}.`;
}

/** Whole numbers stay whole; others keep one decimal. */
export function formatNumber(v: number): string {
  if (!Number.isFinite(v)) {
    return '—';
  }
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export interface DonutArcSegment {
  readonly index: number;
  readonly length: number;
  readonly offset: number;
}

/**
 * Splits a ring of `circumference` into proportional SVG stroke segments for
 * DonutChart (`strokeDasharray` / `strokeDashoffset`).
 */
export function donutArcs(values: ReadonlyArray<number>, circumference: number): DonutArcSegment[] {
  const clean = values.map(safeValue);
  const total = clean.reduce((a, b) => a + b, 0);
  if (total <= 0 || circumference <= 0) {
    return [];
  }
  let offset = 0;
  const out: DonutArcSegment[] = [];
  clean.forEach((v, index) => {
    if (v <= 0) {
      return;
    }
    const length = (v / total) * circumference;
    out.push({index, length, offset});
    offset += length;
  });
  return out;
}

/** Builds SVG polyline and closed baseline area paths for LineChart. */
export function linePaths(
  points: ReadonlyArray<{x: number; y: number}>,
  height: number,
): {strokePath: string; areaPath: string} {
  if (points.length === 0) {
    return {strokePath: '', areaPath: ''};
  }
  const cmds = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`);
  const strokePath = cmds.join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath =
    first != null && last != null && points.length >= 2
      ? `${strokePath} L ${last.x.toFixed(2)} ${height.toFixed(2)} L ${first.x.toFixed(2)} ${height.toFixed(2)} Z`
      : '';
  return {strokePath, areaPath};
}
