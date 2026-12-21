import { bbox, compactLngs, fitBounds, lngFromMercX, latFromMercY, mercX, mercY, nearestLng, pointAt, type CameraFit } from '../geo';
import type { Leg, LngLat, ResolvedTrip } from '../types';
import { safeInsets } from './size';

export type Camera = CameraFit;
export type Phase = 'intro' | 'transition' | 'travel' | 'dwell' | 'outro';

export interface Viewport {
  width: number;
  height: number;
}

export interface Segment {
  phase: Phase;
  start: number;
  end: number;
  /** Leg index (-1 for intro, legs.length for outro). */
  leg: number;
  camFrom?: Camera;
  camTo?: Camera;
}

export interface FrameState {
  t: number;
  phase: Phase;
  /** Current leg index: -1 during intro, legs.length during outro. */
  leg: number;
  /** Eased 0..1 progress of the current leg's vehicle (1 once arrived). */
  progress: number;
  camera: Camera;
  /** 0..1 progress through the current segment. */
  segT: number;
  /** Total distance travelled so far, km. */
  km: number;
  /** Per-stop label appearance 0..1 (with a little overshoot when popping in). */
  stopReveal: number[];
  /** Opacity of the bottom leg-info chip. */
  legInfoAlpha: number;
  /** Opacity / emphasis for the intro title card. */
  introAlpha: number;
  /** Vehicle position, if one is on screen. */
  vehicle?: { leg: number; pos: LngLat; ahead: LngLat };
}

export const TIMING = {
  transition: 1.4,
  dwell: 0.8,
  /** A layover is only passed through, so the pause there is brief. */
  layoverDwell: 0.25,
  outroTransition: 1.8,
  pop: 0.45,
};

export const ease = {
  inOutCubic: (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
  inOutSine: (x: number) => -(Math.cos(Math.PI * x) - 1) / 2,
  outBack: (x: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
  },
};

/** How much closer than the tilted minimum the flat whole-globe overview sits. */
const GLOBE_OVERVIEW_ZOOM = 0.45;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function legDuration(leg: Leg, speed: number): number {
  if (leg.durationOverride) return leg.durationOverride;
  return (2.4 + 1.3 * Math.log10(1 + leg.km)) / speed;
}

export interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function defaultPadding(vp: Viewport): Padding {
  const s = Math.min(vp.width, vp.height);
  const safe = safeInsets(vp.width, vp.height);
  return { top: s * 0.16 + safe.top, bottom: s * 0.2 + safe.bottom, left: s * 0.1, right: s * 0.1 };
}

export class Timeline {
  readonly segments: Segment[] = [];
  readonly duration: number;
  readonly tripFit: Camera;
  private legFits: Camera[];
  private outroTransition = TIMING.outroTransition;
  private lngSpan = 0;

  /** On a globe a wide trip can't be seen at once: slowly spin across it while holding the overview. */
  private overviewCamera(holdT: number, phase: 'intro' | 'outro'): Camera {
    const f = this.tripFit;
    if (this.trip.settings.projection !== 'globe') return f;
    if (phase === 'intro') {
      // subtle drift into the start position
      return { center: [f.center[0] - 14 * (1 - ease.inOutSine(holdT)), f.center[1]], zoom: f.zoom };
    }
    const sweep = Math.max(0, this.lngSpan / 2 - 45);
    if (!sweep || this.trip.settings.outro <= 0) return f;
    // start at the centre, swing west, then all the way east
    const k = 0.35;
    const off =
      holdT < k ? -sweep * ease.inOutSine(holdT / k) : -sweep + 2 * sweep * ease.inOutSine((holdT - k) / (1 - k));
    return { center: [f.center[0] + off, f.center[1]], zoom: f.zoom };
  }
  private legEndTimes: number[] = [];

  constructor(
    readonly trip: ResolvedTrip,
    readonly vp: Viewport,
    readonly pad: Padding = defaultPadding(vp),
  ) {
    const { settings, legs } = trip;
    const speed = settings.speed;
    const all: LngLat[] = legs.length
      ? compactLngs(legs.flatMap((l) => [l.coords[0], ...l.coords.filter((_, i) => i % 4 === 0), l.coords[l.coords.length - 1]]))
      : trip.stops.map((s) => [s.lng, s.lat] as LngLat);
    this.tripFit = this.fit(all.length ? all : [[0, 20]], 1.2);
    if (settings.projection === 'globe' && this.tripFit.zoom <= this.globeMinZoom() + 0.01 && trip.stops.length) {
      // Zoomed all the way out, centre the globe on the middle of the stops' latitudes. The fit uses
      // every route point, and great-circle arcs (e.g. New York to Seoul) bend towards the pole,
      // which would tip the view north and push southern stops off the bottom.
      const lats = trip.stops.map((s) => s.lat);
      // Viewed flat, the globe can fill more of the frame than the tilted minimum allows.
      this.tripFit = {
        center: [this.tripFit.center[0], (Math.min(...lats) + Math.max(...lats)) / 2],
        zoom: this.tripFit.zoom + GLOBE_OVERVIEW_ZOOM,
      };
    }
    const box = bbox(all.length ? all : [[0, 20]]);
    this.lngSpan = box[2] - box[0];
    this.legFits = legs.map((l) => this.fit(l.coords));

    let t = 0;
    const push = (seg: Omit<Segment, 'start' | 'end'>, dur: number) => {
      this.segments.push({ ...seg, start: t, end: t + dur });
      t += dur;
    };
    push({ phase: 'intro', leg: -1, camFrom: this.tripFit, camTo: this.tripFit }, Math.max(0.01, settings.intro));
    let cam = this.tripFit;
    for (const leg of legs) {
      const start = this.legCamera(leg.index, 0);
      push({ phase: 'transition', leg: leg.index, camFrom: cam, camTo: start }, this.transitionDuration(cam, start) / speed);
      push({ phase: 'travel', leg: leg.index }, legDuration(leg, speed));
      this.legEndTimes[leg.index] = t;
      cam = this.legCamera(leg.index, 1);
      push({ phase: 'dwell', leg: leg.index, camFrom: cam, camTo: cam }, (leg.to.dwell ?? (leg.to.layover ? TIMING.layoverDwell : TIMING.dwell)) / speed);
    }
    this.outroTransition = Math.max(TIMING.outroTransition, this.transitionDuration(cam, this.tripFit)) / speed;
    // a globe spin across a wide trip needs extra time (~60°/s)
    const sweep = settings.projection === 'globe' ? Math.max(0, this.lngSpan / 2 - 45) : 0;
    const hold = settings.outro > 0 ? settings.outro + (sweep * 3) / 60 / speed : 0;
    push({ phase: 'outro', leg: legs.length, camFrom: cam, camTo: this.tripFit }, this.outroTransition + hold);
    this.duration = t;
  }

  /** Longer moves for bigger zoom changes / distances so the camera never snaps. */
  private transitionDuration(a: Camera, b: Camera): number {
    const dz = Math.abs(a.zoom - b.zoom);
    const both = this.fit([a.center, [nearestLng(b.center[0], a.center[0]), b.center[1]]]);
    const out = Math.max(0, Math.min(a.zoom, b.zoom) - both.zoom); // how far we must zoom out to see both
    return Math.min(4.5, TIMING.transition + 0.11 * dz + 0.18 * out);
  }

  private fit(points: LngLat[], zoomOut = 0): Camera {
    const maxZoom = this.trip.settings.mapStyle === 'satellite' ? 12 : 15;
    const f = fitBounds(bbox(points), this.vp.width, this.vp.height, this.pad, 0.4, maxZoom);
    // On a globe a hemisphere is the most you can see anyway; keep the globe filling the frame.
    const minZoom = this.trip.settings.projection === 'globe' ? this.globeMinZoom() : 0.4;
    return { center: f.center, zoom: Math.max(minZoom, f.zoom - zoomOut) };
  }

  /** Zoom at which the whole globe fills the frame. */
  private globeMinZoom(): number {
    return 1.25 + Math.log2(Math.min(this.vp.width, this.vp.height) / 540);
  }

  /**
   * Camera tilt at a zoom level. Tilt reads well close up, but on a whole-globe view it hides the far
   * half of the planet, so on a globe it eases to flat as the camera pulls all the way out.
   */
  pitchAt(zoom: number): number {
    const { pitch, projection } = this.trip.settings;
    if (projection !== 'globe') return pitch;
    const z0 = this.globeMinZoom();
    const x = clamp01((zoom - z0 - GLOBE_OVERVIEW_ZOOM) / 1.0);
    return pitch * x * x * (3 - 2 * x);
  }

  /** Camera while the vehicle is at eased progress p (0..1) along leg i. */
  legCamera(i: number, p: number): Camera {
    const { camera } = this.trip.settings;
    if (camera === 'overview') return this.tripFit;
    const fit = this.legFits[i];
    if (camera === 'leg') return fit;
    const leg = this.trip.legs[i];
    const pos = pointAt(leg.coords, leg.cum, p);
    const zMid = fit.zoom - 0.35;
    // Come down to at least `stopZoom` at departure/arrival so every stop is readable,
    // zooming out mid-leg as far as needed to show the whole leg.
    const zEnd = Math.min(Math.max(fit.zoom + 0.9, this.trip.settings.stopZoom || 0), 15);
    const zoom = zMid + (zEnd - zMid) * (1 - Math.sin(Math.PI * p));
    // Mid-leg, lean towards the leg's overall framing so the destination comes into view;
    // at the ends, centre on the vehicle (it would be off-screen when zoomed in on a long leg).
    const w = 1 - 0.2 * Math.sin(Math.PI * p);
    const cLng = nearestLng(fit.center[0], pos[0]);
    const center: LngLat = [
      lngFromMercX(mercX(pos[0]) * w + mercX(cLng) * (1 - w)),
      latFromMercY(mercY(pos[1]) * w + mercY(fit.center[1]) * (1 - w)),
    ];
    return { center, zoom };
  }

  /** Smoothly interpolate between two cameras, zooming out in between if they are far apart. */
  interpolate(a: Camera, b: Camera, u: number): Camera {
    const e = ease.inOutSine(clamp01(u));
    const bLng = nearestLng(b.center[0], a.center[0]);
    const ax = mercX(a.center[0]);
    const ay = mercY(a.center[1]);
    const bx = mercX(bLng);
    const by = mercY(b.center[1]);
    const both = this.fit([a.center, [bLng, b.center[1]]]);
    const avg = (a.zoom + b.zoom) / 2;
    const zMid = Math.min(avg, both.zoom + 0.6);
    const zc = 2 * zMid - avg;
    const zoom = (1 - e) * (1 - e) * a.zoom + 2 * e * (1 - e) * zc + e * e * b.zoom;
    return { center: [lngFromMercX(ax + (bx - ax) * e), latFromMercY(ay + (by - ay) * e)], zoom };
  }

  segmentAt(t: number): Segment {
    const segs = this.segments;
    if (t <= 0) return segs[0];
    for (const s of segs) if (t < s.end) return s;
    return segs[segs.length - 1];
  }

  stateAt(tRaw: number): FrameState {
    const t = Math.max(0, Math.min(this.duration, tRaw));
    const seg = this.segmentAt(t);
    const segT = clamp01((t - seg.start) / Math.max(1e-6, seg.end - seg.start));
    const legs = this.trip.legs;
    let progress = 0;
    let camera: Camera;
    let vehicle: FrameState['vehicle'];

    switch (seg.phase) {
      case 'intro':
        camera = this.overviewCamera(segT, 'intro');
        break;
      case 'transition':
        camera = this.interpolate(seg.camFrom!, seg.camTo!, segT);
        break;
      case 'travel': {
        progress = ease.inOutSine(segT);
        camera = this.legCamera(seg.leg, progress);
        break;
      }
      case 'dwell':
        progress = 1;
        camera = seg.camFrom!;
        break;
      case 'outro': {
        const u = (t - seg.start) / this.outroTransition;
        if (u < 1) camera = this.interpolate(seg.camFrom!, seg.camTo!, u);
        else camera = this.overviewCamera(clamp01((t - seg.start - this.outroTransition) / Math.max(0.01, seg.end - seg.start - this.outroTransition)), 'outro');
        progress = 1;
        break;
      }
    }

    if ((seg.phase === 'transition' || seg.phase === 'travel' || seg.phase === 'dwell') && legs[seg.leg]) {
      const leg = legs[seg.leg];
      const pos = pointAt(leg.coords, leg.cum, progress);
      const ahead =
        progress >= 0.998
          ? extrapolate(pointAt(leg.coords, leg.cum, Math.max(0, progress - 0.002)), pos)
          : pointAt(leg.coords, leg.cum, progress + 0.002);
      vehicle = { leg: seg.leg, pos, ahead };
    }

    let km = 0;
    for (const l of legs) {
      if (l.index < seg.leg) km += l.km;
      else if (l.index === seg.leg) km += l.km * progress;
    }

    // stop label reveal
    const stopReveal = this.trip.stops.map((_, i) => {
      const at = i === 0 ? 0.15 : this.legEndTimes[i - 1];
      const x = (t - at) / TIMING.pop;
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      return ease.outBack(x);
    });

    // leg info chip: fade in over first 0.4s of transition, out over last 0.3s of dwell
    let legInfoAlpha = 0;
    if (seg.phase === 'transition') legInfoAlpha = clamp01((t - seg.start) / 0.4);
    else if (seg.phase === 'travel') legInfoAlpha = 1;
    else if (seg.phase === 'dwell') legInfoAlpha = clamp01((seg.end - t) / 0.3);

    const introSeg = this.segments[0];
    const introAlpha =
      seg.phase === 'intro' ? 1 : seg.phase === 'transition' && seg.leg === 0 ? 1 - segT : 0;

    return {
      t,
      phase: seg.phase,
      leg: seg.leg,
      progress,
      camera,
      segT,
      km,
      stopReveal,
      legInfoAlpha,
      introAlpha: introSeg.end > 0.02 ? introAlpha : 0,
      vehicle,
    };
  }
}

function extrapolate(a: LngLat, b: LngLat): LngLat {
  return [b[0] + (b[0] - a[0]), b[1] + (b[1] - a[1])];
}
