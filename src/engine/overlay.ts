import { formatDistance } from '../geo';
import { MODES } from '../modes';
import type { LngLat, ResolvedTrip } from '../types';
import type { FrameState } from './timeline';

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
  ctx.clearRect(0, 0, width, height);
  ctx.textBaseline = 'middle';

  const legColorInto = (i: number) => (i === 0 ? trip.legs[0]?.color ?? '#333' : trip.legs[i - 1].color);

  // ---- stop markers -------------------------------------------------------------------------
  const occupied: Box[] = [];
  const shown: { i: number; x: number; y: number; r: number }[] = [];
  trip.stops.forEach((stop, i) => {
    const r = state.stopReveal[i];
    if (r <= 0) return;
    const p = o.project([stop.lng, stop.lat]);
    if (!p) return;
    shown.push({ i, x: p.x, y: p.y, r });
  });
  for (const m of shown) {
    const rad = 5.5 * unit * s.iconScale * m.r;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 4 * unit;
    ctx.beginPath();
    ctx.arc(m.x, m.y, Math.max(0, rad), 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(m.x, m.y, Math.max(0, rad * 0.55), 0, Math.PI * 2);
    ctx.fillStyle = legColorInto(m.i);
    ctx.fill();
  }

  // ---- vehicle -----------------------------------------------------------------------------
  let vehicleBox: Box | null = null;
  if (state.vehicle && state.phase !== 'outro') {
    const leg = trip.legs[state.vehicle.leg];
    const p = o.project(state.vehicle.pos);
    const q = o.project(state.vehicle.ahead);
    if (p) {
      const mode = MODES[leg.mode];
      const size = 30 * unit * s.iconScale;
      vehicleBox = { x: p.x - size / 2, y: p.y - size / 2, w: size, h: size };
      ctx.save();
      ctx.translate(p.x, p.y);
      if (mode.rotates) {
        const ang = q && (q.x !== p.x || q.y !== p.y) ? Math.atan2(q.x - p.x, -(q.y - p.y)) : 0;
        ctx.rotate(ang);
        const k = size / 24;
        ctx.scale(k, k);
        ctx.translate(-12, -12);
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 3;
        ctx.lineJoin = 'round';
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke(plane());
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = leg.color;
        ctx.fill(plane());
      } else {
        const rad = size * 0.62;
        ctx.shadowColor = 'rgba(0,0,0,0.4)';
        ctx.shadowBlur = 8 * unit;
        ctx.shadowOffsetY = 2 * unit;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = 2.5 * unit * s.iconScale;
        ctx.strokeStyle = leg.color;
        ctx.stroke();
        ctx.font = `${Math.round(size * 0.66)}px ${EMOJI_FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(mode.emoji, 0, size * 0.04);
      }
      ctx.restore();
    }
  }
  if (vehicleBox) occupied.push(vehicleBox);

  // ---- stop labels (newest first gets priority) --------------------------------------------
  if (s.showLabels) {
    const fs = 12.5 * unit;
    ctx.font = `600 ${fs}px ${FONT}`;
    const ordered = [...shown].sort((a, b) => b.i - a.i);
    // keep the current origin and destination labels on top priority
    for (const m of ordered) {
      const stop = trip.stops[m.i];
      if (stop.hideLabel) continue;
      const text = stop.name;
      const tw = ctx.measureText(text).width;
      const w = tw + fs * 1.3;
      const h = fs * 1.9;
      const gap = 9 * unit;
      const candidates: Box[] = [
        { x: m.x + gap, y: m.y - h / 2, w, h },
        { x: m.x - gap - w, y: m.y - h / 2, w, h },
        { x: m.x - w / 2, y: m.y - gap - h, w, h },
        { x: m.x - w / 2, y: m.y + gap, w, h },
      ];
      const box = candidates.find(
        (b) => b.x >= 2 && b.y >= 2 && b.x + b.w <= width - 2 && b.y + b.h <= height - 2 && !occupied.some((o2) => overlaps(o2, b)),
      );
      if (!box) continue;
      occupied.push(box);
      const sc = Math.max(0, m.r);
      ctx.save();
      ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
      ctx.scale(sc, sc);
      ctx.globalAlpha = Math.min(1, sc);
      ctx.shadowColor = 'rgba(0,0,0,0.25)';
      ctx.shadowBlur = 6 * unit;
      ctx.shadowOffsetY = 1.5 * unit;
      roundRect(ctx, -w / 2, -h / 2, w, h, h / 2);
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#1c2024';
      ctx.textAlign = 'center';
      ctx.fillText(text, 0, 0.5 * unit);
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
    roundRect(ctx, pad, pad, tw + 24 * unit, fs * 2.1, 10 * unit);
    ctx.fillStyle = 'rgba(17,20,28,0.72)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(trip.title, pad + 12 * unit, pad + fs * 1.05 + 0.5 * unit);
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
    roundRect(ctx, width - pad - w, pad, w, h, 10 * unit);
    ctx.fillStyle = 'rgba(17,20,28,0.72)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText(text, width - pad - w / 2, pad + h / 2 + 0.5 * unit);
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
    const y = height - h - 22 * unit + slide;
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
