/**
 * External lookups: geocoding (Photon / OpenStreetMap) and routing (OSRM servers run by openstreetmap.de).
 * Results are cached in memory and, in the browser, in localStorage.
 */
import type { LngLat } from './types';

export interface Place {
  name: string;
  detail: string;
  lng: number;
  lat: number;
}

const mem = new Map<string, unknown>();

function cacheGet<T>(key: string): T | undefined {
  if (mem.has(key)) return mem.get(key) as T;
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (raw) {
      const v = JSON.parse(raw) as T;
      mem.set(key, v);
      return v;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

function cacheSet(key: string, v: unknown) {
  mem.set(key, v);
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(v));
  } catch {
    /* quota or unavailable */
  }
}

async function fetchJson(url: string, signal?: AbortSignal, timeoutMs = 15000): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function searchPlaces(query: string, signal?: AbortSignal, limit = 6): Promise<Place[]> {
  const q = query.trim();
  if (!q) return [];
  const key = `geo:v1:${limit}:${q.toLowerCase()}`;
  const hit = cacheGet<Place[]>(key);
  if (hit) return hit;
  const data = await fetchJson(
    `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${limit}&lang=en`,
    signal,
  );
  const places: Place[] = (data.features ?? []).map((f: any) => {
    const p = f.properties ?? {};
    const name = p.name ?? p.city ?? p.street ?? q;
    const detail = [p.city !== name ? p.city : undefined, p.state, p.country].filter(Boolean).join(', ');
    return { name, detail, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
  });
  cacheSet(key, places);
  return places;
}

export async function geocode(query: string, signal?: AbortSignal): Promise<Place> {
  const res = await searchPlaces(query, signal, 1);
  if (!res.length) throw new Error(`Could not find a place called "${query}"`);
  return res[0];
}

export type RouteProfile = 'car' | 'bike' | 'foot';

/** Route along the road/bike/foot network. Returns [lng, lat] points, or throws. */
export async function routeOSRM(points: LngLat[], profile: RouteProfile, signal?: AbortSignal): Promise<LngLat[]> {
  const coordStr = points.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(';');
  const key = `route:v1:${profile}:${coordStr}`;
  const hit = cacheGet<LngLat[]>(key);
  if (hit) return hit;
  const url = `https://routing.openstreetmap.de/routed-${profile}/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
  const data = await fetchJson(url, signal, 25000);
  if (data.code !== 'Ok' || !data.routes?.length) throw new Error(`No ${profile} route (${data.code ?? 'error'})`);
  const coords = data.routes[0].geometry.coordinates as LngLat[];
  cacheSet(key, coords);
  return coords;
}

/**
 * The sailing part of a journey between two points, using the ferry lines mapped in OpenStreetMap
 * (the car router knows them and marks those steps with mode "ferry"). Throws if no ferry is used.
 */
export async function routeFerry(points: LngLat[], signal?: AbortSignal): Promise<LngLat[]> {
  const coordStr = points.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(';');
  const key = `ferry:v1:${coordStr}`;
  const hit = cacheGet<LngLat[]>(key);
  if (hit) return hit;
  const url = `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordStr}?overview=false&steps=true&geometries=geojson`;
  const data = await fetchJson(url, signal, 25000);
  if (data.code !== 'Ok' || !data.routes?.length) throw new Error(`No ferry route (${data.code ?? 'error'})`);
  const steps: any[] = data.routes[0].legs.flatMap((l: any) => l.steps);
  const first = steps.findIndex((st) => st.mode === 'ferry');
  if (first < 0) throw new Error('No mapped ferry line between these points');
  let last = first;
  steps.forEach((st, i) => {
    if (st.mode === 'ferry') last = i;
  });
  // Everything from boarding the first ferry to leaving the last one (includes short hops between ferries).
  const coords: LngLat[] = [];
  for (const st of steps.slice(first, last + 1)) {
    const g = st.geometry.coordinates as LngLat[];
    coords.push(...(coords.length ? g.slice(1) : g));
  }
  cacheSet(key, coords);
  return coords;
}
