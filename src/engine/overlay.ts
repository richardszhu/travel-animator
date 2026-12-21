import { formatDistance } from '../geo';
import { MODES, type ModeId } from '../modes';
import type { LngLat, ResolvedTrip } from '../types';
import type { FrameState } from './timeline';
import { model3dFor } from './model3d';
import { safeInsets } from './size';
import type { VehicleRenderer } from './vehicles3d';

/** Must match vehicles3d.ts; duplicated so the overlay doesn't import three.js. */
const FRAME_RADIUS = 0.82;

export interface OverlayContext {
  ctx: CanvasRenderingContext2D;
  width: number; // logical px
  height: number; // logical px
  trip: ResolvedTrip;
  state: FrameState;
  /** Project to logical screen px, or null if not visible (e.g. behind the globe). */
  project: (p: LngLat) => { x: number; y: number } | null;
  dark: boolean;
  attribution: string;
  /** Map tilt in degrees. */
  pitch: number;
  /** 3D vehicle renderer, present when vehicleStyle is "3d". */
  vehicles3d?: VehicleRenderer | null;
}

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif';
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

let planePath: Path2D | null = null;
const PLANE_D =
  'M12 1.2c1 0 1.7 1.2 1.7 2.8v5.3l8.6 5.1v2.1l-8.6-2.6v5.1l2.7 2v1.6L12 21.4l-4.4 1.2V21l2.7-2v-5.1L1.7 16.5v-2.1l8.6-5.1V4c0-1.6.7-2.8 1.7-2.8z';
const plane = () => (planePath ??= new Path2D(PLANE_D));

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export function drawOverlay(o: OverlayContext) {
  const { ctx, width, height, trip, state } = o;
  const s = trip.settings;
  const unit = Math.min(width, height) / 540; // scale UI with the short side
  // Vertical video is mostly watched on Reels/TikTok/Shorts, whose buttons and caption cover the
  // top and bottom of the frame: keep the title and route info clear of them.
  const safe = safeInsets(width, height);
  ctx.clearRect(0, 0, width, height);
  ctx.textBaseline = 'middle';

  // ---- stop markers -------------------------------------------------------------------------
  // A place visited several times (e.g. a home airport) gets one marker and one label.
  interface Place {
    key: string;
    name: string;
    hideLabel: boolean;
    /** Every visit was only a layover (one real stay makes it a real place). */
    layover: boolean;
    lng: number;
    lat: number;
    reveal: number;
    last: number; // most recent revealed stop index
    color: string;
    x: number;
    y: number;
  }
  const places = new Map<string, Place>();
  trip.stops.forEach((stop, i) => {
    const r = state.stopReveal[i];
    if (r <= 0) return;
    const key = placeKey(stop);
    const color = i === 0 ? trip.legs[0]?.color ?? '#e5484d' : trip.legs[i - 1].color;
    const prev = places.get(key);
    if (prev) {
      prev.reveal = Math.max(prev.reveal, r);
      prev.last = i;
      prev.layover = prev.layover && stop.layover;
    } else
      places.set(key, { key, name: stop.name, hideLabel: stop.hideLabel, layover: stop.layover, lng: stop.lng, lat: stop.lat, reveal: r, last: i, color, x: 0, y: 0 });
  });
  const shown: Place[] = [];
  for (const pl of places.values()) {
    const p = o.project([pl.lng, pl.lat]);
    if (!p) continue;
    pl.x = p.x;
    pl.y = p.y;
    shown.push(pl);
  }
  const pin = s.markerStyle === 'pin';
  const pinH = 17 * unit * s.iconScale;
  for (const m of shown) {
    const k = Math.max(0, m.reveal);
    ctx.save();
    if (pin) {
      // map pin whose tip sits on the location, popping up from the tip
      ctx.translate(m.x, m.y);
      ctx.scale(k, k);
      const r = pinH * 0.36;
      const cy = -pinH + r;
      ctx.shadowColor = 'rgba(0,0,0,0.4)';
      ctx.shadowBlur = 4 * unit;
      ctx.shadowOffsetY = 1.5 * unit;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-r * 0.35, -pinH * 0.3, -r, cy + r * 0.55, -r, cy);
      ctx.arc(0, cy, r, Math.PI, 0);
      ctx.bezierCurveTo(r, cy + r * 0.55, r * 0.35, -pinH * 0.3, 0, 0);
      ctx.fillStyle = '#e5484d';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.arc(0, cy, r * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
    } else if (m.layover) {
      // hollow ring: passed through, not visited
      const rad = 4 * unit * s.iconScale * k;
      ctx.shadowColor = 'rgba(0,0,0,0.3)';
      ctx.shadowBlur = 3 * unit;
      ctx.beginPath();
      ctx.arc(m.x, m.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.arc(m.x, m.y, rad * 0.62, 0, Math.PI * 2);
      ctx.lineWidth = rad * 0.3;
      ctx.strokeStyle = m.color;
      ctx.stroke();
    } else {
      const rad = 5.5 * unit * s.iconScale * k;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 4 * unit;
      ctx.beginPath();
      ctx.arc(m.x, m.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.arc(m.x, m.y, rad * 0.55, 0, Math.PI * 2);
      ctx.fillStyle = m.color;
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- vehicle -----------------------------------------------------------------------------
  const occupied: Box[] = [];
  if (state.vehicle && state.phase !== 'outro') {
    const leg = trip.legs[state.vehicle.leg];
    const p = o.project(state.vehicle.pos);
    const q = o.project(state.vehicle.ahead);
    // fade in at the origin, fade out on arrival so nothing is left parked on top of a stop
    const alpha =
      state.phase === 'transition' ? Math.min(1, state.segT * 2.5) : state.phase === 'dwell' ? Math.max(0, 1 - state.segT * 2.5) : 1;
    if (p && alpha > 0) {
      const mode = MODES[leg.mode];
      const heading = q && (q.x !== p.x || q.y !== p.y) ? Math.atan2(q.x - p.x, -(q.y - p.y)) : 0;
      const kind3d = s.vehicleStyle === '3d' && o.vehicles3d ? model3dFor(mode.id) : null;
      if (kind3d && o.vehicles3d) {
        const box3d = draw3dVehicle(ctx, o.vehicles3d, kind3d, leg.color, p, q, o.pitch, 30 * unit * s.iconScale, state.progress, alpha, unit);
        if (alpha > 0.5) occupied.push(box3d);
      } else {
      let size = 30 * unit * s.iconScale;
      if (mode.rotates && s.vehicleStyle === 'topdown') size *= 1.15 + 0.3 * Math.sin(Math.PI * state.progress); // "climb"
      if (alpha > 0.5) occupied.push({ x: p.x - size / 2, y: p.y - size / 2, w: size, h: size });
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      drawVehicle(ctx, mode.id, heading, size, leg.color, s.vehicleStyle === 'topdown' ? 'topdown' : 'badge', unit, state.progress);
      ctx.restore();
      }
    }
  }

  // ---- stop labels ---------------------------------------------------------------------------
  if (s.showLabels) {
    const fs = 14 * unit;
    ctx.font = `650 ${fs}px ${FONT}`;
    // current destination and origin first, then the most recently visited
    const cur = trip.legs[state.leg];
    const rank = (m: Place) => {
      if (cur && m.lng === cur.to.lng && m.lat === cur.to.lat && m.name === cur.to.name) return 1e6;
      if (cur && m.lng === cur.from.lng && m.lat === cur.from.lat && m.name === cur.from.name) return 1e6 - 1;
      return m.last;
    };
    const ordered = [...shown].sort((a, b) => rank(b) - rank(a));
    // A place you also stayed at keeps its solid dot, but while a layover visit to it is under way
    // (flying in, or leaving again) its label still says "layover".
    const layoverNow = new Set<string>();
    for (const i of [state.leg, state.leg + 1]) {
      const st = trip.stops[i];
      if (st?.layover && state.phase !== 'intro' && state.phase !== 'outro') layoverNow.add(placeKey(st));
    }
    const pinBoxes: Box[] = pin ? shown.map((m) => ({ x: m.x - pinH * 0.36, y: m.y - pinH, w: pinH * 0.72, h: pinH })) : [];
    for (const m of ordered) {
      if (m.hideLabel) continue;
      const text = m.name;
      // a layover gets a smaller label with a muted "layover" tag after the name
      const isLayover = m.layover || layoverNow.has(m.key);
      const lfs = m.layover ? fs * 0.82 : fs;
      const nameFont = m.layover ? `600 ${lfs}px ${FONT}` : `650 ${fs}px ${FONT}`;
      const tagFont = `500 ${lfs * 0.85}px ${FONT}`;
      const tag = 'layover';
      ctx.font = nameFont;
      const nameW = ctx.measureText(text).width;
      ctx.font = tagFont;
      const tagGap = lfs * 0.45;
      const tagW = isLayover ? tagGap + ctx.measureText(tag).width : 0;
      const tw = nameW + tagW;
      const w = tw + lfs * 1.3;
      const h = lfs * 1.9;
      const gap = 8 * unit;
      const candidates: Box[] = pin
        ? [
            { x: m.x - w / 2, y: m.y + 3 * unit, w, h },
            { x: m.x + pinH * 0.45, y: m.y - pinH * 0.64 - h / 2, w, h },
            { x: m.x - pinH * 0.45 - w, y: m.y - pinH * 0.64 - h / 2, w, h },
            { x: m.x - w / 2, y: m.y - pinH - 3 * unit - h, w, h },
          ]
        : [
            { x: m.x + gap, y: m.y - h / 2, w, h },
            { x: m.x - gap - w, y: m.y - h / 2, w, h },
            { x: m.x - w / 2, y: m.y - gap - h, w, h },
            { x: m.x - w / 2, y: m.y + gap, w, h },
          ];
      const fits = (b: Box) =>
        b.x >= 2 && b.y >= 2 && b.x + b.w <= width - 2 && b.y + b.h <= height - 2 && !occupied.some((o2) => overlaps(o2, b));
      const box = candidates.find((b) => fits(b) && !pinBoxes.some((pb) => overlaps(pb, b))) ?? candidates.find(fits);
      if (!box) continue;
      occupied.push(box);
      const sc = Math.max(0, m.reveal);
      ctx.save();
      ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
      ctx.scale(sc, sc);
      ctx.globalAlpha = Math.min(1, sc);
      ctx.shadowColor = 'rgba(0,0,0,0.3)';
      ctx.shadowBlur = 6 * unit;
      ctx.shadowOffsetY = 1.5 * unit;
      roundRect(ctx, -w / 2, -h / 2, w, h, h / 2);
      ctx.fillStyle = 'rgba(255,255,255,0.97)';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.textAlign = 'left';
      ctx.font = nameFont;
      ctx.fillStyle = m.layover ? '#3b4048' : '#1c2024';
      ctx.fillText(text, -tw / 2, 0.5 * unit);
      if (isLayover) {
        ctx.font = tagFont;
        ctx.fillStyle = '#8b8d98';
        ctx.fillText(tag, -tw / 2 + nameW + tagGap, 0.5 * unit);
      }
      ctx.restore();
    }
  }

  // ---- intro title card ---------------------------------------------------------------------
  const hasTitle = s.showTitle && (trip.title || trip.subtitle);
  if (hasTitle && state.introAlpha > 0) {
    ctx.save();
    ctx.globalAlpha = state.introAlpha;
    const tfs = 34 * unit;
    const sfs = 16 * unit;
    ctx.font = `800 ${tfs}px ${FONT}`;
    const tw = trip.title ? ctx.measureText(trip.title).width : 0;
    ctx.font = `500 ${sfs}px ${FONT}`;
    const sw = trip.subtitle ? ctx.measureText(trip.subtitle).width : 0;
    const w = Math.min(width * 0.92, Math.max(tw, sw) + 48 * unit);
    const h = (trip.title ? tfs * 1.35 : 0) + (trip.subtitle ? sfs * 1.6 : 0) + 30 * unit;
    const x = (width - w) / 2;
    const y = height * 0.5 - h / 2;
    ctx.shadowColor = 'rgba(0,0,0,0.3)';
    ctx.shadowBlur = 24 * unit;
    roundRect(ctx, x, y, w, h, 18 * unit);
    ctx.fillStyle = 'rgba(17,20,28,0.78)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.textAlign = 'center';
    let cy = y + 15 * unit;
    if (trip.title) {
      ctx.font = `800 ${tfs}px ${FONT}`;
      ctx.fillStyle = '#fff';
      ctx.fillText(trip.title, width / 2, cy + (tfs * 1.35) / 2, w - 24 * unit);
      cy += tfs * 1.35;
    }
    if (trip.subtitle) {
      ctx.font = `500 ${sfs}px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.fillText(trip.subtitle, width / 2, cy + (sfs * 1.6) / 2, w - 24 * unit);
    }
    ctx.restore();
  }

  // ---- corner title (after intro) --------------------------------------------------------------
  if (hasTitle && trip.title && state.introAlpha < 1) {
    ctx.save();
    ctx.globalAlpha = 1 - state.introAlpha;
    const fs = 15 * unit;
    ctx.font = `750 ${fs}px ${FONT}`;
    const tw = ctx.measureText(trip.title).width;
    const pad = 12 * unit;
    roundRect(ctx, pad, pad + safe.top, tw + 24 * unit, fs * 2.1, 10 * unit);
    ctx.fillStyle = 'rgba(17,20,28,0.72)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(trip.title, pad + 12 * unit, pad + safe.top + fs * 1.05 + 0.5 * unit);
    ctx.restore();
  }

  // ---- stats (distance + leg counter) -------------------------------------------------------------
  if (s.showStats && trip.legs.length) {
    const fs = 12 * unit;
    const legNo = Math.max(0, Math.min(trip.legs.length, state.phase === 'outro' ? trip.legs.length : state.leg + 1));
    const text = `${formatDistance(state.km, s.units)}  ·  ${legNo}/${trip.legs.length}`;
    ctx.font = `650 ${fs}px ${FONT}`;
    const tw = ctx.measureText(text).width;
    const w = tw + 22 * unit;
    const h = fs * 2.1;
    const pad = 12 * unit;
    roundRect(ctx, width - pad - w, pad + safe.top, w, h, 10 * unit);
    ctx.fillStyle = 'rgba(17,20,28,0.72)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText(text, width - pad - w / 2, pad + safe.top + h / 2 + 0.5 * unit);
  }

  // ---- leg info chip -------------------------------------------------------------------------
  if (s.showLegInfo && state.legInfoAlpha > 0 && trip.legs[state.leg]) {
    const leg = trip.legs[state.leg];
    const mode = MODES[leg.mode];
    const fs = 14 * unit;
    const route = `${leg.from.name}  →  ${leg.to.name}`;
    const dist = formatDistance(leg.km, s.units);
    ctx.save();
    ctx.globalAlpha = state.legInfoAlpha;
    const slide = (1 - state.legInfoAlpha) * 10 * unit;
    ctx.font = `700 ${fs}px ${FONT}`;
    const labelW = ctx.measureText(mode.label).width;
    ctx.font = `500 ${fs}px ${FONT}`;
    const routeW = ctx.measureText(route).width;
    const distW = ctx.measureText(dist).width;
    const emojiW = fs * 1.5;
    const sep = 14 * unit;
    const maxRoute = width * 0.92 - (emojiW + labelW + distW + sep * 4 + 40 * unit);
    const rW = Math.min(routeW, Math.max(60 * unit, maxRoute));
    const w = 18 * unit + emojiW + 8 * unit + labelW + sep + rW + sep + distW + 18 * unit;
    const h = fs * 2.6;
    const x = (width - w) / 2;
    const y = height - safe.bottom - h - 22 * unit + slide;
    ctx.shadowColor = 'rgba(0,0,0,0.3)';
    ctx.shadowBlur = 16 * unit;
    roundRect(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = 'rgba(255,255,255,0.97)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    // colour accent dot behind emoji
    const cy = y + h / 2;
    let cx = x + 18 * unit;
    ctx.beginPath();
    ctx.arc(cx + emojiW / 2, cy, emojiW * 0.62, 0, Math.PI * 2);
    ctx.fillStyle = leg.color + '26';
    ctx.fill();
    ctx.font = `${Math.round(fs * 1.15)}px ${EMOJI_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#000';
    ctx.fillText(mode.emoji, cx + emojiW / 2, cy + fs * 0.05);
    cx += emojiW + 8 * unit;
    ctx.textAlign = 'left';
    ctx.font = `700 ${fs}px ${FONT}`;
    ctx.fillStyle = leg.color;
    ctx.fillText(mode.label, cx, cy + 0.5 * unit);
    cx += labelW + sep;
    ctx.font = `500 ${fs}px ${FONT}`;
    ctx.fillStyle = '#1c2024';
    ctx.fillText(route, cx, cy + 0.5 * unit, rW);
    cx += rW + sep;
    ctx.fillStyle = '#60646c';
    ctx.fillText(dist, cx, cy + 0.5 * unit);
    ctx.restore();
  }

  // ---- attribution -------------------------------------------------------------------------
  if (o.attribution) {
    const fs = 7.5 * unit;
    ctx.font = `500 ${fs}px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 2 * unit;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(o.attribution, width - 6 * unit, height - 6 * unit);
    ctx.restore();
  }
}

/** Draw a vehicle centred at the origin. `heading` is screen radians, 0 = up. */
function drawVehicle(
  ctx: CanvasRenderingContext2D,
  mode: ModeId,
  heading: number,
  size: number,
  color: string,
  style: 'badge' | 'topdown',
  unit: number,
  progress: number,
) {
  const def = MODES[mode];
  if (def.rotates) {
    ctx.rotate(heading);
    const k = size / 24;
    ctx.scale(k, k);
    ctx.translate(-12, -12);
    ctx.lineJoin = 'round';
    if (style === 'topdown') {
      // white airliner with a shadow that drops further away while it is "up in the air"
      const alt = Math.sin(Math.PI * progress);
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 3 + 5 * alt;
      ctx.shadowOffsetX = 1 + 4 * alt;
      ctx.shadowOffsetY = 1.5 + 5 * alt;
      ctx.fillStyle = '#ffffff';
      ctx.fill(plane());
      ctx.shadowColor = 'transparent';
      // a firm outline so the white plane also stands out on pale street maps
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = 'rgba(25,35,55,0.75)';
      ctx.stroke(plane());
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 3;
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke(plane());
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = color;
      ctx.fill(plane());
    }
    return;
  }

  const shape = topdownShape(mode);
  if (style === 'topdown' && shape) {
    ctx.rotate(heading);
    const k = size / 24;
    ctx.scale(k, k);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1.5;
    shape(ctx, color);
    return;
  }

  // round badge with an emoji
  const rad = size * 0.62;
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 8 * unit;
  ctx.shadowOffsetY = 2 * unit;
  ctx.beginPath();
  ctx.arc(0, 0, rad, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2.5 * unit;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.font = `${Math.round(size * 0.66)}px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText(def.emoji, 0, size * 0.04);
}

type ShapeFn = (ctx: CanvasRenderingContext2D, color: string) => void;

/** Simple top-down silhouettes in a 24-unit box centred on 0,0, facing up. */
function topdownShape(mode: ModeId): ShapeFn | null {
  const rr = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number | number[]) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  };
  const outline = (ctx: CanvasRenderingContext2D) => {
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  };
  switch (mode) {
    case 'car':
    case 'motorcycle':
      return (ctx, color) => {
        const w = mode === 'motorcycle' ? 6 : 10;
        rr(ctx, -w / 2, -10, w, 20, 3.5);
        ctx.fillStyle = color;
        ctx.fill();
        outline(ctx);
        // windscreen + rear window
        ctx.fillStyle = 'rgba(20,30,45,0.85)';
        rr(ctx, -w / 2 + 1.3, -5.5, w - 2.6, 3.6, 1);
        ctx.fill();
        rr(ctx, -w / 2 + 1.5, 4.5, w - 3, 2.4, 1);
        ctx.fill();
      };
    case 'bus':
      return (ctx, color) => {
        rr(ctx, -5, -12, 10, 24, 2.5);
        ctx.fillStyle = color;
        ctx.fill();
        outline(ctx);
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        rr(ctx, -3.2, -9, 6.4, 17, 1.5);
        ctx.fill();
        ctx.fillStyle = color;
        for (let y = -6; y < 8; y += 4.5) ctx.fillRect(-3.2, y, 6.4, 1);
      };
    case 'train':
    case 'subway':
    case 'tram':
      return (ctx, color) => {
        // one streamlined trainset seen from above: a pointed nose, then two carriages,
        // white body with a coloured stripe down the middle
        const w = 6.2;
        const top = -14;
        const bottom = 13;
        const body = new Path2D();
        body.moveTo(0, top);
        body.bezierCurveTo(w * 0.42, top + 0.4, w / 2, top + 4.5, w / 2, top + 7.5);
        body.lineTo(w / 2, bottom - 1.2);
        body.quadraticCurveTo(w / 2, bottom, w / 2 - 1.2, bottom);
        body.lineTo(-w / 2 + 1.2, bottom);
        body.quadraticCurveTo(-w / 2, bottom, -w / 2, bottom - 1.2);
        body.lineTo(-w / 2, top + 7.5);
        body.bezierCurveTo(-w / 2, top + 4.5, -w * 0.42, top + 0.4, 0, top);
        ctx.fillStyle = '#ffffff';
        ctx.fill(body);
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = 0.6;
        ctx.strokeStyle = 'rgba(30,40,60,0.6)';
        ctx.stroke(body);
        ctx.save();
        ctx.clip(body);
        ctx.fillStyle = color;
        ctx.fillRect(-1.25, top + 6.5, 2.5, bottom - top - 7.5); // roof stripe
        ctx.fillStyle = 'rgba(25,35,55,0.9)'; // windscreen
        ctx.beginPath();
        ctx.moveTo(0, top + 2.2);
        ctx.quadraticCurveTo(w * 0.36, top + 3.6, w * 0.36, top + 5.4);
        ctx.lineTo(-w * 0.36, top + 5.4);
        ctx.quadraticCurveTo(-w * 0.36, top + 3.6, 0, top + 2.2);
        ctx.fill();
        ctx.fillStyle = 'rgba(30,40,60,0.55)'; // gaps between carriages
        for (const y of [-3.2, 4.6]) ctx.fillRect(-w / 2, y, w, 0.7);
        ctx.restore();
      };
    case 'ferry':
    case 'cruise':
      return (ctx, color) => {
        ctx.beginPath();
        ctx.moveTo(0, -12);
        ctx.quadraticCurveTo(6, -5, 5.5, 4);
        ctx.lineTo(5, 11);
        ctx.lineTo(-5, 11);
        ctx.lineTo(-5.5, 4);
        ctx.quadraticCurveTo(-6, -5, 0, -12);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = color;
        rr(ctx, -3, -3, 6, 10, 1.5);
        ctx.fill();
      };
    default:
      return null;
  }
}

/**
 * Draw a 3D vehicle at screen point p, heading towards q, with a soft ground shadow.
 * Planes climb off the ground mid-flight: the model rises above its shadow and grows a little.
 * Returns the box it occupies, for label collision.
 */
function draw3dVehicle(
  ctx: CanvasRenderingContext2D,
  r: VehicleRenderer,
  kind: ReturnType<typeof model3dFor> & string,
  color: string,
  p: { x: number; y: number },
  q: { x: number; y: number } | null,
  pitch: number,
  base: number,
  progress: number,
  alpha: number,
  unit: number,
): Box {
  const tilt = (Math.min(Math.max(pitch, 0), 85) * Math.PI) / 180;
  // screen direction -> direction on the ground (the tilt foreshortens screen y)
  const yaw = q && (q.x !== p.x || q.y !== p.y) ? Math.atan2(q.x - p.x, -(q.y - p.y) / Math.cos(tilt)) : 0;
  const alt = kind === 'plane' ? Math.sin(Math.PI * progress) : 0;
  const size = base * 1.35 * (FRAME_RADIUS / 0.62) * (1 + 0.22 * alt); // model image incl. margin, logical px
  const lift = alt * base * 0.7 * (0.35 + Math.sin(tilt));
  const dpr = ctx.getTransform().a || 1;
  const px = size * dpr;

  // shadow: the model seen from straight above, flattened onto the tilted ground
  const top = r.render({ kind, color, yaw, pitch: 0, px });
  ctx.save();
  ctx.globalAlpha = alpha * (0.38 - 0.1 * alt);
  ctx.filter = `brightness(0) blur(${(1.2 + 2 * alt) * unit}px)`;
  const sx = p.x + alt * 5 * unit;
  const sy = p.y + alt * 3 * unit;
  ctx.translate(sx, sy);
  ctx.scale(1, Math.cos(tilt));
  ctx.drawImage(top, -size / 2, -size / 2, size, size);
  ctx.restore();

  // the vehicle itself, seen at the map's tilt
  const img = r.render({ kind, color, yaw, pitch, px });
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, p.x - size / 2, p.y - lift - size / 2, size, size);
  ctx.restore();
  const b = base * 0.8;
  return { x: p.x - b / 2, y: p.y - lift - b / 2, w: b, h: b };
}

/** One marker and label per place, however many times it is visited. */
function placeKey(stop: { name: string; lat: number; lng: number }): string {
  return `${stop.name}|${stop.lat.toFixed(3)}|${stop.lng.toFixed(3)}`;
}

