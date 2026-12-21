import type { DashStyle, ModeId, PathKind } from './modes';

export interface ModeStyle {
  color?: string;
  dash?: DashStyle;
}

export type LngLat = [number, number];

export type Aspect = '16:9' | '9:16' | '1:1' | '4:5';
export type CameraMode = 'follow' | 'leg' | 'overview';
export type ProjectionKind = 'mercator' | 'globe';

export interface Settings {
  aspect: Aspect;
  /** Height of a landscape video / width of a portrait one (the short side). */
  resolution: 720 | 1080 | 1440 | 2160;
  fps: 24 | 30 | 60;
  mapStyle: string;
  projection: ProjectionKind;
  camera: CameraMode;
  /** Global speed multiplier: 2 = twice as fast. */
  speed: number;
  /** Camera tilt in degrees (0-60). */
  pitch: number;
  showLabels: boolean;
  showTitle: boolean;
  showLegInfo: boolean;
  showStats: boolean;
  /** Draw the not-yet-travelled route faintly. */
  showUpcoming: boolean;
  lineWidth: number;
  iconScale: number;
  /** Seconds the intro overview is held. */
  intro: number;
  /** Seconds the final overview is held. */
  outro: number;
  units: 'km' | 'mi';
  /** Minimum zoom at every departure/arrival so stops stay readable (0 = only frame the leg). */
  stopZoom: number;
  /** Stop markers: small dots or red map pins. */
  markerStyle: 'dot' | 'pin';
  /** Vehicles: round emoji badges, flat top-down silhouettes, or low-poly 3D models; the last two turn with the route. */
  vehicleStyle: 'badge' | 'topdown' | '3d';
  /** Per-mode colour / line style overrides, e.g. { "flight": { "color": "#8ec5ff", "dash": "twotone" } }. */
  modeStyles: Partial<Record<ModeId, ModeStyle>>;
}

export const DEFAULT_SETTINGS: Settings = {
  aspect: '16:9',
  resolution: 1080,
  fps: 30,
  mapStyle: 'liberty',
  projection: 'globe',
  camera: 'follow',
  speed: 1,
  pitch: 0,
  showLabels: true,
  showTitle: true,
  showLegInfo: true,
  showStats: true,
  showUpcoming: false,
  lineWidth: 4,
  iconScale: 1,
  intro: 1.5,
  outro: 2.5,
  units: 'km',
  stopZoom: 5,
  markerStyle: 'dot',
  vehicleStyle: 'badge',
  modeStyles: {},
};

/** A stop as written by the user (UI or JSON). */
export interface StopInput {
  name?: string;
  /** Free-text place to geocode when no coordinates are given. */
  query?: string;
  lat?: number;
  lng?: number;
  /** [lng, lat] — alternative to lat/lng. */
  coords?: LngLat;
  /** How you travelled TO this stop from the previous one. Ignored on the first stop. */
  mode?: ModeId | string;
  /** Path drawing override for the leg into this stop. */
  path?: PathKind;
  /** Intermediate points ([lng, lat]) the leg into this stop passes through. */
  via?: LngLat[];
  /** Explicit geometry ([lng, lat][]) for the leg into this stop; skips routing. */
  geometry?: LngLat[];
  /** Override seconds spent animating the leg into this stop. */
  duration?: number;
  /** Override line colour of the leg into this stop. */
  color?: string;
  /** Seconds to pause at this stop after arriving. */
  dwell?: number;
  /** Hide this stop's label. */
  hideLabel?: boolean;
  /** Only passed through (e.g. an airport connection): drawn smaller and tagged "layover", with a shorter pause. */
  layover?: boolean;
}

export interface TripInput {
  title?: string;
  subtitle?: string;
  settings?: Partial<Settings>;
  stops: StopInput[];
}

export interface ResolvedStop {
  name: string;
  lng: number;
  lat: number;
  hideLabel: boolean;
  layover: boolean;
  dwell?: number;
}

export interface Leg {
  index: number;
  from: ResolvedStop;
  to: ResolvedStop;
  mode: ModeId;
  color: string;
  dash: DashStyle;
  path: Exclude<PathKind, 'auto'>;
  /** Dense, longitude-unwrapped polyline. */
  coords: LngLat[];
  /** Cumulative km along coords (same length as coords). */
  cum: number[];
  km: number;
  durationOverride?: number;
  /** True if routing was requested but failed and we fell back to a curve. */
  routingFallback?: boolean;
}

export interface ResolvedTrip {
  title: string;
  subtitle: string;
  settings: Settings;
  stops: ResolvedStop[];
  legs: Leg[];
}
