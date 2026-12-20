import type { LngLat } from './types';

const R = 6371.0088; // mean earth radius, km
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function haversineKm(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * D2R;
  const dLng = (b[0] - a[0]) * D2R;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Angular distance in degrees between two points. */
export function angularDeg(a: LngLat, b: LngLat): number {
  return (haversineKm(a, b) / R) * R2D;
}

function toVec([lng, lat]: LngLat): [number, number, number] {
  const l = lng * D2R;
  const p = lat * D2R;
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
}

function fromVec([x, y, z]: [number, number, number]): LngLat {
  return [Math.atan2(y, x) * R2D, Math.atan2(z, Math.hypot(x, y)) * R2D];
}

/** Points along the great circle from a to b (inclusive), n segments. */
export function greatCircle(a: LngLat, b: LngLat, n = 64): LngLat[] {
  const va = toVec(a);
  const vb = toVec(b);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  if (omega < 1e-9) return [a, b];
  const so = Math.sin(omega);
  const out: LngLat[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const k1 = Math.sin((1 - t) * omega) / so;
    const k2 = Math.sin(t * omega) / so;
    out.push(fromVec([k1 * va[0] + k2 * vb[0], k1 * va[1] + k2 * vb[1], k1 * va[2] + k2 * vb[2]]));
  }
  out[0] = a;
  out[n] = b;
  return out;
}

/** Make consecutive longitudes continuous (no jumps > 180°) so lines cross the antimeridian cleanly. */
export function unwrap(coords: LngLat[], startLng?: number): LngLat[] {
  if (!coords.length) return coords;
  const out: LngLat[] = [];
  let prev = coords[0][0];
  if (startLng !== undefined) prev = nearestLng(prev, startLng);
  out.push([prev, coords[0][1]]);
  for (let i = 1; i < coords.length; i++) {
    const lng = nearestLng(coords[i][0], prev);
    out.push([lng, coords[i][1]]);
    prev = lng;
  }
  return out;
}

/** Shift lng by multiples of 360 to be closest to ref. */
export function nearestLng(lng: number, ref: number): number {
  return lng + 360 * Math.round((ref - lng) / 360);
}

export function wrapLng(lng: number): number {
  const w = ((((lng + 180) % 360) + 360) % 360) - 180;
  return w === -180 && lng > 0 ? 180 : w;
}

// --- Web Mercator in unit square ([0,1] x [0,1], y down) ---
export function mercX(lng: number): number {
  return (lng + 180) / 360;
}
export function mercY(lat: number): number {
  const c = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const s = Math.sin(c * D2R);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}
export function lngFromMercX(x: number): number {
  return x * 360 - 180;
}
export function latFromMercY(y: number): number {
  return Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * R2D;
}

/**
 * A gentle curve between a and b: quadratic Bézier in Mercator space, bowed sideways by `bow`
 * (fraction of the chord length). Longitudes must already be unwrapped.
 */
export function bezierCurve(a: LngLat, b: LngLat, bow = 0.12, n = 48): LngLat[] {
  const ax = mercX(a[0]);
  const ay = mercY(a[1]);
  const bx = mercX(b[0]);
  const by = mercY(b[1]);
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const dx = bx - ax;
  const dy = by - ay;
  // perpendicular (rotate 90° counter-clockwise on screen => bows "up" when travelling east)
  const cx = mx + dy * bow * 2;
  const cy = my - dx * bow * 2;
  const out: LngLat[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const x = u * u * ax + 2 * u * t * cx + t * t * bx;
    const y = u * u * ay + 2 * u * t * cy + t * t * by;
    out.push([lngFromMercX(x), latFromMercY(y)]);
  }
  out[0] = a;
  out[n] = b;
  return out;
}

/** Flight arc: great circle, bowed a little extra so short hops still read as flights. */
export function flightArc(a: LngLat, b: LngLat): LngLat[] {
  const km = haversineKm(a, b);
  const gc = unwrap(greatCircle(a, b, 96), a[0]);
  // Great circles already curve visibly on long hauls; add a bow that fades out with distance.
  const bow = km < 6000 ? 0.12 * (1 - km / 6000) + 0.02 : 0.02;
  if (gc.length < 3) return gc;
  const ax = mercX(gc[0][0]);
  const ay = mercY(gc[0][1]);
  const bx = mercX(gc[gc.length - 1][0]);
  const by = mercY(gc[gc.length - 1][1]);
  const dx = bx - ax;
  const dy = by - ay;
  return gc.map((p, i) => {
    const t = i / (gc.length - 1);
    const lift = 4 * t * (1 - t) * bow; // parabola peaking at the middle
    const x = mercX(p[0]) + dy * lift;
    const y = Math.max(0.0005, Math.min(0.9995, mercY(p[1]) - dx * lift));
    return [lngFromMercX(x), latFromMercY(y)] as LngLat;
  });
}

export function cumulativeKm(coords: LngLat[]): number[] {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversineKm(coords[i - 1], coords[i]));
  return cum;
}

/** Index i such that cum[i] <= d < cum[i+1]. */
function segIndex(cum: number[], d: number): number {
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function pointAt(coords: LngLat[], cum: number[], frac: number): LngLat {
  if (coords.length === 1) return coords[0];
  const total = cum[cum.length - 1];
  const d = Math.max(0, Math.min(1, frac)) * total;
  const i = segIndex(cum, d);
  const j = Math.min(i + 1, coords.length - 1);
  const span = cum[j] - cum[i];
  const t = span > 0 ? (d - cum[i]) / span : 0;
  return [coords[i][0] + (coords[j][0] - coords[i][0]) * t, coords[i][1] + (coords[j][1] - coords[i][1]) * t];
}

/** The polyline from the start up to fraction `frac` of its length. */
export function sliceTo(coords: LngLat[], cum: number[], frac: number): LngLat[] {
  if (frac <= 0) return [coords[0], coords[0]];
  if (frac >= 1) return coords;
  const total = cum[cum.length - 1];
  const d = frac * total;
  const i = segIndex(cum, d);
  const out = coords.slice(0, i + 1);
  out.push(pointAt(coords, cum, frac));
  return out;
}

/** Douglas–Peucker simplification (tolerance in degrees). */
export function simplify(coords: LngLat[], tol: number): LngLat[] {
  if (coords.length <= 2) return coords;
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const stack: [number, number][] = [[0, coords.length - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ax, ay] = coords[s];
    const [bx, by] = coords[e];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [px, py] = coords[i];
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const qx = ax + t * dx - px;
      const qy = ay + t * dy - py;
      const d = qx * qx + qy * qy;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tol2 && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return coords.filter((_, i) => keep[i]);
}

/** Bounding box [minLng, minLat, maxLng, maxLat] of (already unwrapped) coordinates. */
export function bbox(coords: LngLat[]): [number, number, number, number] {
  let a = Infinity;
  let b = Infinity;
  let c = -Infinity;
  let d = -Infinity;
  for (const [x, y] of coords) {
    if (x < a) a = x;
    if (y < b) b = y;
    if (x > c) c = x;
    if (y > d) d = y;
  }
  return [a, b, c, d];
}

/** Unwrap a set of independent points so they sit in the narrowest longitude window. */
export function compactLngs(points: LngLat[]): LngLat[] {
  if (points.length < 2) return points;
  const lngs = points.map((p) => ((p[0] % 360) + 360) % 360).sort((x, y) => x - y);
  // find largest gap between sorted longitudes; the window starts after it
  let maxGap = 360 - lngs[lngs.length - 1] + lngs[0];
  let start = lngs[0];
  for (let i = 1; i < lngs.length; i++) {
    const g = lngs[i] - lngs[i - 1];
    if (g > maxGap) {
      maxGap = g;
      start = lngs[i];
    }
  }
  return points.map(([x, y]) => {
    let l = ((x % 360) + 360) % 360;
    if (l < start) l += 360;
    return [wrapLng(start) + (l - start), y] as LngLat;
  });
}

export interface CameraFit {
  center: LngLat;
  zoom: number;
}

/**
 * Center/zoom that fits a box in a viewport of `width` x `height` CSS pixels with `pad` margins.
 * Pure Web-Mercator maths (512px tiles, MapLibre convention).
 */
export function fitBounds(
  box: [number, number, number, number],
  width: number,
  height: number,
  pad: { top: number; right: number; bottom: number; left: number },
  minZoom = 0.6,
  maxZoom = 15,
): CameraFit {
  const x0 = mercX(box[0]);
  const x1 = mercX(box[2]);
  const y0 = mercY(box[3]);
  const y1 = mercY(box[1]);
  const w = Math.max(1, width - pad.left - pad.right);
  const h = Math.max(1, height - pad.top - pad.bottom);
  const dx = Math.max(1e-9, x1 - x0);
  const dy = Math.max(1e-9, y1 - y0);
  let zoom = Math.log2(Math.min(w / (dx * 512), h / (dy * 512)));
  zoom = Math.max(minZoom, Math.min(maxZoom, zoom));
  // shift centre to account for asymmetric padding
  const scale = 512 * 2 ** zoom;
  const cx = (x0 + x1) / 2 + ((pad.right - pad.left) / 2) / scale;
  const cy = (y0 + y1) / 2 + ((pad.bottom - pad.top) / 2) / scale;
  return { center: [lngFromMercX(cx), latFromMercY(Math.max(0, Math.min(1, cy)))], zoom };
}

export function formatDistance(km: number, units: 'km' | 'mi'): string {
  const v = units === 'mi' ? km * 0.621371 : km;
  const digits = v < 10 ? 1 : 0;
  return `${v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })} ${units}`;
}

/** Smooth Catmull–Rom spline through points (in Mercator space). Longitudes must be unwrapped. */
export function catmullRom(points: LngLat[], perSeg = 24): LngLat[] {
  if (points.length < 3) return points;
  const P = points.map((p) => [mercX(p[0]), mercY(p[1])]);
  const out: LngLat[] = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)];
    const p1 = P[i];
    const p2 = P[i + 1];
    const p3 = P[Math.min(P.length - 1, i + 2)];
    for (let k = i === 0 ? 0 : 1; k <= perSeg; k++) {
      const t = k / perSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([lngFromMercX(f(p0[0], p1[0], p2[0], p3[0])), latFromMercY(f(p0[1], p1[1], p2[1], p3[1]))]);
    }
  }
  out[0] = points[0];
  out[out.length - 1] = points[points.length - 1];
  return out;
}
