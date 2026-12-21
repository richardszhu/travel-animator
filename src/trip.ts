import {
  bezierCurve,
  catmullRom,
  cumulativeKm,
  flightArc,
  greatCircle,
  haversineKm,
  nearestLng,
  simplify,
  unwrap,
} from './geo';
import { MODES, MODE_IDS, PATH_KINDS, normalizeMode, type ModeId, type PathKind } from './modes';
import { geocode, routeFerry, routeOSRM, type RouteProfile } from './services';
import {
  DEFAULT_SETTINGS,
  type Leg,
  type LngLat,
  type ResolvedStop,
  type ResolvedTrip,
  type Settings,
  type StopInput,
  type TripInput,
} from './types';
import { STYLE_IDS } from './styles';

// ---------------------------------------------------------------------------------------------
// Parsing / validation
// ---------------------------------------------------------------------------------------------

export interface ParseResult {
  trip?: TripInput;
  errors: string[];
  warnings: string[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isLngLat = (v: unknown): v is LngLat =>
  Array.isArray(v) && v.length >= 2 && isNum(v[0]) && isNum(v[1]) && Math.abs(v[1]) <= 90;

export function parseTripJson(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { errors: [`Invalid JSON: ${(e as Error).message}`], warnings: [] };
  }
  return validateTrip(raw);
}

export function validateTrip(raw: unknown): ParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (Array.isArray(raw)) raw = { stops: raw };
  if (!raw || typeof raw !== 'object') return { errors: ['Expected a JSON object with a "stops" array'], warnings };
  const obj = raw as Record<string, unknown>;
  const stopsRaw = obj.stops ?? obj.route ?? obj.waypoints;
  if (!Array.isArray(stopsRaw)) return { errors: ['Missing "stops" array'], warnings };
  if (stopsRaw.length < 2) errors.push('A route needs at least 2 stops');

  const stops: StopInput[] = [];
  stopsRaw.forEach((s, i) => {
    const where = `stops[${i}]`;
    if (typeof s === 'string') {
      stops.push({ query: s, name: s });
      return;
    }
    if (!s || typeof s !== 'object') {
      errors.push(`${where}: expected an object or a place name string`);
      return;
    }
    const r = s as Record<string, unknown>;
    const stop: StopInput = {};
    if (typeof r.name === 'string') stop.name = r.name;
    if (typeof r.query === 'string') stop.query = r.query;
    if (isLngLat(r.coords)) stop.coords = [r.coords[0], r.coords[1]];
    else if (r.coords !== undefined) errors.push(`${where}.coords must be [lng, lat]`);
    const lat = r.lat ?? r.latitude;
    const lng = r.lng ?? r.lon ?? r.long ?? r.longitude;
    if (lat !== undefined || lng !== undefined) {
      if (isNum(lat) && isNum(lng) && Math.abs(lat) <= 90) {
        stop.lat = lat;
        stop.lng = lng;
      } else errors.push(`${where}: lat/lng must both be numbers (lat within ±90)`);
    }
    if (!stop.coords && stop.lat === undefined && !stop.query && !stop.name)
      errors.push(`${where}: needs coordinates (lat/lng or coords) or a name/query to look up`);
    if (r.mode !== undefined) {
      const m = normalizeMode(r.mode);
      if (m) stop.mode = m;
      else errors.push(`${where}.mode "${String(r.mode)}" is not one of: ${MODE_IDS.join(', ')}`);
    }
    if (r.path !== undefined) {
      if (PATH_KINDS.includes(r.path as PathKind)) stop.path = r.path as PathKind;
      else errors.push(`${where}.path must be one of: ${PATH_KINDS.join(', ')}`);
    }
    if (r.via !== undefined) {
      if (Array.isArray(r.via) && r.via.every(isLngLat)) stop.via = (r.via as LngLat[]).map((p) => [p[0], p[1]]);
      else errors.push(`${where}.via must be an array of [lng, lat] points`);
    }
    if (r.geometry !== undefined) {
      if (Array.isArray(r.geometry) && r.geometry.length >= 2 && r.geometry.every(isLngLat))
        stop.geometry = (r.geometry as LngLat[]).map((p) => [p[0], p[1]]);
      else errors.push(`${where}.geometry must be an array of at least 2 [lng, lat] points`);
    }
    if (r.duration !== undefined) {
      if (isNum(r.duration) && r.duration > 0) stop.duration = r.duration;
      else errors.push(`${where}.duration must be a positive number of seconds`);
    }
    if (r.dwell !== undefined) {
      if (isNum(r.dwell) && r.dwell >= 0) stop.dwell = r.dwell;
      else errors.push(`${where}.dwell must be a number of seconds ≥ 0`);
    }
    if (typeof r.color === 'string') stop.color = r.color;
    if (r.hideLabel === true) stop.hideLabel = true;
    if (r.layover === true) stop.layover = true;
    else if (r.layover !== undefined && r.layover !== false) errors.push(`${where}.layover must be true or false`);
    if (i === 0 && stop.mode) warnings.push('stops[0].mode is ignored: a stop\'s mode is how you travelled TO it');
    if (i > 0 && !stop.mode) warnings.push(`${where}: no mode given; it will be chosen from the distance`);
    stops.push(stop);
  });

  const { settings, errors: sErr } = validateSettings(obj.settings);
  errors.push(...sErr);

  const trip: TripInput = {
    title: typeof obj.title === 'string' ? obj.title : undefined,
    subtitle: typeof obj.subtitle === 'string' ? obj.subtitle : undefined,
    settings,
    stops,
  };
  return { trip: errors.length ? undefined : trip, errors, warnings };
}

function validateSettings(raw: unknown): { settings: Partial<Settings>; errors: string[] } {
  const errors: string[] = [];
  const out: Partial<Settings> = {};
  if (raw === undefined) return { settings: out, errors };
  if (!raw || typeof raw !== 'object') return { settings: out, errors: ['"settings" must be an object'] };
  const r = raw as Record<string, unknown>;
  const pick = <K extends keyof Settings>(k: K, ok: (v: unknown) => boolean, msg: string) => {
    if (r[k] === undefined) return;
    if (ok(r[k])) out[k] = r[k] as Settings[K];
    else errors.push(`settings.${k} ${msg}`);
  };
  const oneOf = (vals: readonly unknown[]) => (v: unknown) => vals.includes(v);
  const range = (a: number, b: number) => (v: unknown) => isNum(v) && v >= a && v <= b;
  const bool = (v: unknown) => typeof v === 'boolean';
  pick('aspect', oneOf(['16:9', '9:16', '1:1', '4:5']), 'must be "16:9", "9:16", "1:1" or "4:5"');
  pick('resolution', oneOf([720, 1080, 1440, 2160]), 'must be 720, 1080, 1440 or 2160');
  pick('fps', oneOf([24, 30, 60]), 'must be 24, 30 or 60');
  pick('mapStyle', oneOf(STYLE_IDS), `must be one of: ${STYLE_IDS.join(', ')}`);
  pick('projection', oneOf(['mercator', 'globe']), 'must be "mercator" or "globe"');
  pick('camera', oneOf(['follow', 'leg', 'overview']), 'must be "follow", "leg" or "overview"');
  pick('speed', range(0.1, 10), 'must be between 0.1 and 10');
  pick('pitch', range(0, 60), 'must be between 0 and 60');
  pick('lineWidth', range(1, 16), 'must be between 1 and 16');
  pick('iconScale', range(0.3, 3), 'must be between 0.3 and 3');
  pick('intro', range(0, 30), 'must be between 0 and 30 seconds');
  pick('outro', range(0, 30), 'must be between 0 and 30 seconds');
  pick('units', oneOf(['km', 'mi']), 'must be "km" or "mi"');
  for (const k of ['showLabels', 'showTitle', 'showLegInfo', 'showStats', 'showUpcoming'] as const)
    pick(k, bool, 'must be true or false');
  pick('stopZoom', range(0, 16), 'must be between 0 and 16');
  pick('markerStyle', oneOf(['dot', 'pin']), 'must be "dot" or "pin"');
  pick('vehicleStyle', oneOf(['badge', 'topdown', '3d']), 'must be "badge", "topdown" or "3d"');
  if (r.modeStyles !== undefined) {
    const ms = r.modeStyles as Record<string, unknown>;
    if (!ms || typeof ms !== 'object') errors.push('settings.modeStyles must be an object keyed by mode');
    else {
      const styles: Settings['modeStyles'] = {};
      for (const [k, v] of Object.entries(ms)) {
        const m = normalizeMode(k);
        const st = v as Record<string, unknown>;
        if (!m) errors.push(`settings.modeStyles: unknown mode "${k}"`);
        else if (!st || typeof st !== 'object') errors.push(`settings.modeStyles.${k} must be an object`);
        else if (st.dash !== undefined && !['solid', 'dashed', 'dotted', 'twotone'].includes(st.dash as string))
          errors.push(`settings.modeStyles.${k}.dash must be solid, dashed, dotted or twotone`);
        else if (st.color !== undefined && typeof st.color !== 'string') errors.push(`settings.modeStyles.${k}.color must be a string`);
        else styles[m] = { color: st.color as string | undefined, dash: st.dash as any };
      }
      out.modeStyles = styles;
    }
  }
  return { settings: out, errors };
}

// ---------------------------------------------------------------------------------------------
// Resolution: geocode stops, compute leg geometry
// ---------------------------------------------------------------------------------------------

export interface ResolveOptions {
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
  /** Skip network routing (use curves instead). */
  offline?: boolean;
}

export function stopLngLat(s: StopInput): LngLat | null {
  if (s.coords) return s.coords;
  if (isNum(s.lat) && isNum(s.lng)) return [s.lng, s.lat];
  return null;
}

export function autoMode(km: number): ModeId {
  if (km > 600) return 'flight';
  if (km > 3) return 'car';
  return 'walk';
}

function densify(a: LngLat, b: LngLat, kind: 'straight' | 'curve' | 'arc'): LngLat[] {
  const km = haversineKm(a, b);
  if (kind === 'arc') return flightArc(a, b);
  if (kind === 'straight') return unwrap(greatCircle(a, b, Math.max(8, Math.min(96, Math.round(km / 25)))), a[0]);
  // curve
  if (km > 2500) {
    const gc = unwrap(greatCircle(a, b, 96), a[0]);
    return gc;
  }
  const bb: LngLat = [nearestLng(b[0], a[0]), b[1]];
  return bezierCurve(a, bb, 0.05, 48);
}

export async function buildLegGeometry(
  points: LngLat[],
  path: Exclude<PathKind, 'auto'>,
  opts: ResolveOptions = {},
): Promise<{ coords: LngLat[]; fallback: boolean }> {
  if (path === 'road' || path === 'bike' || path === 'foot') {
    if (!opts.offline) {
      const profile: RouteProfile = path === 'road' ? 'car' : path;
      try {
        const raw = await routeOSRM(points, profile, opts.signal);
        const km = cumulativeKm(raw).at(-1) ?? 0;
        const tol = Math.max(0.00001, km / 111 / 4000);
        const simp = simplify(raw, tol);
        // make sure the line starts/ends exactly at the stops
        return { coords: unwrap([points[0], ...simp, points[points.length - 1]], points[0][0]), fallback: false };
      } catch (e) {
        if ((e as Error).name === 'AbortError' && opts.signal?.aborted) throw e;
      }
    }
    return { coords: chain(points, 'curve'), fallback: !opts.offline };
  }
  if (path === 'sea') {
    if (!opts.offline) {
      try {
        const sail = await routeFerry(points, opts.signal);
        const km = cumulativeKm(sail).at(-1) ?? 0;
        const simp = simplify(sail, Math.max(0.00001, km / 111 / 4000));
        // short connectors from the stops to the ferry terminals
        return { coords: unwrap([points[0], ...simp, points[points.length - 1]], points[0][0]), fallback: false };
      } catch (e) {
        if ((e as Error).name === 'AbortError' && opts.signal?.aborted) throw e;
      }
    }
    // no mapped ferry (e.g. an ocean crossing): a smooth curve is the expected look, not an error
    return { coords: chain(points, 'curve'), fallback: false };
  }
  return { coords: chain(points, path), fallback: false };
}

function chain(points: LngLat[], kind: 'straight' | 'curve' | 'arc'): LngLat[] {
  if (kind === 'curve' && points.length > 2) return catmullRom(unwrap(points, points[0][0]));
  const out: LngLat[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const seg = densify(points[i], points[i + 1], kind);
    out.push(...(i === 0 ? seg : seg.slice(1)));
  }
  return unwrap(out, points[0][0]);
}

export async function resolveTrip(input: TripInput, opts: ResolveOptions = {}): Promise<ResolvedTrip> {
  const settings: Settings = { ...DEFAULT_SETTINGS, ...(input.settings ?? {}) };
  const stops: ResolvedStop[] = [];
  for (let i = 0; i < input.stops.length; i++) {
    const s = input.stops[i];
    let ll = stopLngLat(s);
    let name = s.name?.trim() || '';
    if (!ll) {
      const q = s.query || s.name || '';
      opts.onStatus?.(`Looking up "${q}"…`);
      const place = await geocode(q, opts.signal);
      ll = [place.lng, place.lat];
      if (!name) name = place.name;
    }
    stops.push({ name: name || `Stop ${i + 1}`, lng: ll[0], lat: ll[1], hideLabel: !!s.hideLabel, layover: !!s.layover, dwell: s.dwell });
  }

  const legs: Leg[] = [];
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1];
    const to = stops[i];
    const s = input.stops[i];
    const a: LngLat = [from.lng, from.lat];
    const b: LngLat = [to.lng, to.lat];
    const mode = normalizeMode(s.mode) ?? autoMode(haversineKm(a, b));
    const def = MODES[mode];
    const ms = settings.modeStyles?.[mode] ?? {};
    const path = s.path && s.path !== 'auto' ? s.path : def.path;
    let coords: LngLat[];
    let fallback = false;
    if (s.geometry) {
      coords = unwrap(s.geometry, a[0]);
    } else {
      opts.onStatus?.(`Routing ${from.name} → ${to.name} (${def.label.toLowerCase()})…`);
      const res = await buildLegGeometry([a, ...(s.via ?? []), b], path, opts);
      coords = res.coords;
      fallback = res.fallback;
    }
    const cum = cumulativeKm(coords);
    legs.push({
      index: i - 1,
      from,
      to,
      mode,
      color: s.color || ms.color || def.color,
      dash: ms.dash || def.dash,
      path,
      coords,
      cum,
      km: cum[cum.length - 1],
      durationOverride: s.duration,
      routingFallback: fallback || undefined,
    });
  }
  opts.onStatus?.('');
  return {
    title: input.title ?? '',
    subtitle: input.subtitle ?? '',
    settings,
    stops,
    legs,
  };
}

/**
 * A copy of the trip with every stop's coordinates and every leg's geometry written in, so it can
 * be rendered later without any network lookups.
 */
export function bakeTrip(input: TripInput, resolved: ResolvedTrip): TripInput {
  return {
    ...input,
    stops: input.stops.map((s, i) => {
      const r = resolved.stops[i];
      const out: StopInput = { ...s, name: r.name, lat: round(r.lat), lng: round(r.lng) };
      delete out.coords;
      delete out.query;
      if (i > 0) {
        const leg = resolved.legs[i - 1];
        out.mode = leg.mode;
        if (leg.path === 'road' || leg.path === 'bike' || leg.path === 'foot' || leg.path === 'sea')
          out.geometry = leg.coords.map((p) => [round(p[0]), round(p[1])]);
      }
      return out;
    }),
  };
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;

/**
 * Format a trip for people to read: one stop per line, fields in a fixed order
 * ({ "mode": "flight", "name": "Tokyo", "lat": 35.68, "lng": 139.69 }), and only the settings that
 * differ from the defaults. Parses back to the same trip.
 */
export function formatTrip(trip: TripInput): string {
  const settings: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(trip.settings ?? {}))
    if (JSON.stringify(v) !== JSON.stringify((DEFAULT_SETTINGS as unknown as Record<string, unknown>)[k])) settings[k] = v;
  const lines = ['{'];
  if (trip.title) lines.push(`  "title": ${JSON.stringify(trip.title)},`);
  if (trip.subtitle) lines.push(`  "subtitle": ${JSON.stringify(trip.subtitle)},`);
  if (Object.keys(settings).length) {
    const entries = Object.entries(settings).map(([k, v]) => `    ${JSON.stringify(k)}: ${inline(v)}`);
    lines.push('  "settings": {', entries.join(',\n'), '  },');
  }
  lines.push('  "stops": [');
  trip.stops.forEach((s, i) => {
    lines.push(`    ${stopToText(s)}${i < trip.stops.length - 1 ? ',' : ''}`);
  });
  lines.push('  ]', '}');
  return lines.join('\n') + '\n';
}

/** One stop as a single-line JSON object, with the fields in a fixed, readable order. */
const STOP_KEY_ORDER: (keyof StopInput)[] = ['mode', 'name', 'query', 'lat', 'lng', 'coords', 'path', 'via', 'geometry', 'duration', 'dwell', 'color', 'hideLabel', 'layover'];
/** Compact single-line JSON with spaces after separators: { "a": 1, "b": [1, 2] }. */
function inline(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(inline).join(', ')}]`;
  if (v && typeof v === 'object')
    return `{ ${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`)
      .join(', ')} }`;
  return JSON.stringify(v);
}

function stopToText(s: StopInput): string {
  const keys = [...STOP_KEY_ORDER, ...(Object.keys(s) as (keyof StopInput)[]).filter((k) => !STOP_KEY_ORDER.includes(k))];
  const parts = keys.filter((k) => s[k] !== undefined && !(k === 'query' && s.query === s.name)).map((k) => `${JSON.stringify(k)}: ${inline(s[k])}`);
  return `{ ${parts.join(', ')} }`;
}
