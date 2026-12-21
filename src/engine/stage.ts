import { Map as MLMapCtor, setWorkerUrl, type GeoJSONSource, type Map as MLMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

setWorkerUrl(workerUrl);
import { angularDeg, nearestLng, sliceTo } from '../geo';
import { getStyleDef, loadStyle } from '../styles';
import type { LngLat, ResolvedTrip, Settings } from '../types';
import majorCities from '../data/major-cities.json';
import { drawOverlay } from './overlay';
import { Timeline, type FrameState } from './timeline';
import { logicalSize, outputSize } from './size';

export { logicalSize, outputSize };

const CITY_SRC = 'rv-cities';
const CITY_LAYER = 'rv-major-cities';
const SRC = 'rv-lines';

/**
 * Owns a MapLibre map plus a 2D overlay canvas and renders any moment of a trip on demand.
 * The map is laid out at a fixed logical size and rendered at `pixelRatio` so its drawing buffer
 * matches the output video resolution exactly.
 */
export class Stage {
  readonly root: HTMLDivElement;
  readonly mapEl: HTMLDivElement;
  readonly overlay: HTMLCanvasElement;
  map!: MLMap;
  timeline: Timeline | null = null;
  trip: ResolvedTrip | null = null;
  logical = { width: 960, height: 540 };
  pixelRatio = 2;
  private styleKey = '';
  private lastLineKey = '';
  private composite: HTMLCanvasElement | null = null;
  private ready: Promise<void> = Promise.resolve();
  lastState: FrameState | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'stage-root';
    Object.assign(this.root.style, { position: 'absolute', left: '0', top: '0', transformOrigin: '0 0', overflow: 'hidden' });
    this.mapEl = document.createElement('div');
    Object.assign(this.mapEl.style, { position: 'absolute', inset: '0' });
    this.overlay = document.createElement('canvas');
    Object.assign(this.overlay.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    this.root.append(this.mapEl, this.overlay);
    parent.append(this.root);
  }

  get outputWidth() {
    return Math.round(this.logical.width * this.pixelRatio);
  }
  get outputHeight() {
    return Math.round(this.logical.height * this.pixelRatio);
  }

  /** Load (or reload) a resolved trip. Recreates the map only when size/style/projection change. */
  private vehicles3d: import('./vehicles3d').VehicleRenderer | null = null;

  async load(trip: ResolvedTrip): Promise<void> {
    const s = trip.settings;
    const logical = logicalSize(s.aspect);
    const out = outputSize(s.aspect, s.resolution);
    const pr = out.width / logical.width;
    const key = `${s.mapStyle}|${s.projection}|${logical.width}x${logical.height}|${pr}`;
    this.trip = trip;
    this.logical = logical;
    this.pixelRatio = pr;
    Object.assign(this.root.style, { width: `${logical.width}px`, height: `${logical.height}px` });
    this.overlay.width = out.width;
    this.overlay.height = out.height;
    if (key !== this.styleKey || !this.map) {
      this.styleKey = key;
      this.ready = this.createMap(s);
    }
    await this.ready;
    if (s.vehicleStyle === '3d' && !this.vehicles3d) {
      const { VehicleRenderer } = await import('./vehicles3d'); // three.js loads only when needed
      this.vehicles3d = new VehicleRenderer();
    }
    this.timeline = new Timeline(trip, logical);
    this.lastLineKey = '';
    this.setupLayers();
  }

  private async createMap(s: Settings) {
    const style = await loadStyle(s.mapStyle, s.projection);
    this.map?.remove();
    this.mapEl.innerHTML = '';
    const map = new MLMapCtor({
      container: this.mapEl,
      style,
      center: [0, 20],
      zoom: 1,
      pixelRatio: this.pixelRatio,
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
      maxTileCacheZoomLevels: 6,
    } as any);
    this.map = map;
    await new Promise<void>((resolve, reject) => {
      map.once('load', () => resolve());
      map.once('error', (e: any) => {
        if (!map.loaded()) reject((e as any).error ?? new Error('Map failed to load'));
      });
    });
    map.on('styleimagemissing', () => {});
  }

  /**
   * Street styles label cities from their vector tiles, which at continental zooms leave out some
   * very large cities (e.g. New York, which only appears as the state). This adds a layer of major
   * cities styled exactly like the map's own city labels, placed ahead of them so it wins
   * collisions: a city the tiles already label is not drawn twice, and a missing one appears.
   */
  private addMajorCityLabels() {
    const map = this.map;
    if (map.getLayer(CITY_LAYER)) map.removeLayer(CITY_LAYER);
    if (map.getSource(CITY_SRC)) map.removeSource(CITY_SRC);
    const base = map.getStyle().layers.find((l) => l.id === 'label_city');
    if (!base || base.type !== 'symbol') return;
    map.addSource(CITY_SRC, {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: (majorCities.cities as [string, number, number][]).map(([name, lng, lat]) => ({
          type: 'Feature',
          properties: { name },
          geometry: { type: 'Point', coordinates: [lng, lat] },
        })),
      },
    });
    const layers = map.getStyle().layers;
    const after = layers.findIndex((l) => l.id === 'label_city_capital');
    const before = layers[Math.max(after, layers.indexOf(base)) + 1]?.id;
    map.addLayer(
      {
        id: CITY_LAYER,
        type: 'symbol',
        source: CITY_SRC,
        minzoom: base.minzoom ?? 3,
        layout: { ...base.layout, 'text-field': ['get', 'name'] },
        paint: { ...base.paint },
      },
      before,
    );
  }

  private setupLayers() {
    const map = this.map;
    const s = this.trip!.settings;
    for (const id of ['rv-upcoming', 'rv-casing', 'rv-solid', 'rv-dashed', 'rv-dotted', 'rv-twotone'])
      if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SRC)) map.removeSource(SRC);
    map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0.2 });
    this.addMajorCityLabels();
    const w = s.lineWidth;
    const dark = getStyleDef(s.mapStyle).dark;
    map.addLayer({
      id: 'rv-upcoming',
      type: 'line',
      source: SRC,
      filter: ['==', ['get', 'kind'], 'upcoming'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': w * 0.6, 'line-opacity': 0.45, 'line-dasharray': [0.5, 2] },
    });
    map.addLayer({
      id: 'rv-casing',
      type: 'line',
      source: SRC,
      filter: ['==', ['get', 'kind'], 'done'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': dark ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.9)', 'line-width': w + 3 },
    });
    const dashLayer = (id: string, dash: string | string[], arr?: number[]) =>
      map.addLayer({
        id,
        type: 'line',
        source: SRC,
        filter: ['all', ['==', ['get', 'kind'], 'done'], ['in', ['get', 'dash'], ['literal', ([] as string[]).concat(dash)]]],
        layout: { 'line-cap': dash === 'solid' ? 'round' : 'butt', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': w, ...(arr ? { 'line-dasharray': arr } : {}) },
      });
    dashLayer('rv-solid', ['solid', 'twotone']);
    dashLayer('rv-dashed', 'dashed', [2, 1.2]);
    dashLayer('rv-dotted', 'dotted', [0.6, 1.1]);
    map.addLayer({
      id: 'rv-twotone',
      type: 'line',
      source: SRC,
      filter: ['all', ['==', ['get', 'kind'], 'done'], ['==', ['get', 'dash'], 'twotone']],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': Math.max(1, w * 0.4), 'line-dasharray': [2.5, 2] },
    });
  }

  private updateLines(st: FrameState) {
    const trip = this.trip!;
    const key = `${st.leg}|${st.phase === 'transition' ? 0 : st.progress.toFixed(5)}|${st.phase}`;
    if (key === this.lastLineKey) return;
    this.lastLineKey = key;
    const features: import('geojson').Feature[] = [];
    for (const leg of trip.legs) {
      const props = { color: leg.color, dash: leg.dash };
      let frac = 0;
      if (leg.index < st.leg) frac = 1;
      else if (leg.index === st.leg) frac = st.phase === 'transition' ? 0 : st.progress;
      if (trip.settings.showUpcoming && frac < 1)
        features.push({ type: 'Feature', properties: { ...props, kind: 'upcoming' }, geometry: { type: 'LineString', coordinates: leg.coords } });
      if (frac > 0)
        features.push({
          type: 'Feature',
          properties: { ...props, kind: 'done' },
          geometry: { type: 'LineString', coordinates: sliceTo(leg.coords, leg.cum, frac) },
        });
    }
    (this.map.getSource(SRC) as GeoJSONSource).setData({ type: 'FeatureCollection', features });
  }

  project = (p: LngLat): { x: number; y: number } | null => {
    const c = this.map.getCenter();
    const ll: LngLat = [nearestLng(p[0], c.lng), p[1]];
    const pt = this.map.project(ll);
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
    // Behind the globe or beyond the horizon? Then unprojecting the screen point lands somewhere
    // else entirely, and drawing it would leave a "ghost" marker on screen.
    const back = this.map.unproject(pt);
    if (!Number.isFinite(back.lat) || angularDeg([back.lng, back.lat], ll) > 0.25) return null;
    return { x: pt.x, y: pt.y };
  };

  /** Draw the trip at time t (seconds). Synchronous for live preview. */
  renderFrame(t: number): FrameState | null {
    if (!this.timeline || !this.trip || !this.map) return null;
    const st = this.timeline.stateAt(t);
    this.lastState = st;
    this.map.jumpTo({ center: st.camera.center, zoom: st.camera.zoom, pitch: this.timeline.pitchAt(st.camera.zoom), bearing: 0 });
    this.updateLines(st);
    this.drawOverlayNow(st);
    return st;
  }

  drawOverlayNow(st = this.lastState) {
    if (!st || !this.trip) return;
    const ctx = this.overlay.getContext('2d')!;
    ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    const def = getStyleDef(this.trip.settings.mapStyle);
    drawOverlay({
      ctx,
      width: this.logical.width,
      height: this.logical.height,
      trip: this.trip,
      state: st,
      project: this.project,
      dark: def.dark,
      attribution: def.attribution,
      pitch: this.map.getPitch(),
      vehicles3d: this.vehicles3d,
    });
  }

  /** Render frame t and wait until every tile and the route data are drawn. */
  async renderFrameSettled(t: number, timeoutMs = 20000): Promise<FrameState | null> {
    const st = this.renderFrame(t);
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      this.map.once('idle', finish);
      this.map.triggerRepaint();
    });
    // the overlay may depend on the final transform; redraw for exactness
    this.drawOverlayNow(st);
    return st;
  }

  /** Map + overlay flattened into one canvas at output resolution. */
  compositeCanvas(): HTMLCanvasElement {
    const w = this.outputWidth;
    const h = this.outputHeight;
    if (!this.composite) this.composite = document.createElement('canvas');
    const c = this.composite;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = getStyleDef(this.trip!.settings.mapStyle).space;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(this.map.getCanvas(), 0, 0, w, h);
    ctx.drawImage(this.overlay, 0, 0, w, h);
    return c;
  }

  /** Convert a point in the stage's on-screen (possibly scaled) box to a map coordinate. */
  unprojectClient(clientX: number, clientY: number): LngLat | null {
    if (!this.map) return null;
    const r = this.root.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * this.logical.width;
    const y = ((clientY - r.top) / r.height) * this.logical.height;
    const ll = this.map.unproject([x, y]);
    return [((((ll.lng + 180) % 360) + 360) % 360) - 180, ll.lat];
  }

  destroy() {
    this.map?.remove();
    this.root.remove();
  }
}
