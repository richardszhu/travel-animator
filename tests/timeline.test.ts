import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Timeline } from '../src/engine/timeline';
import { outputSize } from '../src/engine/size';
import { parseTripJson, resolveTrip } from '../src/trip';

async function load(overrides = {}) {
  const { trip } = parseTripJson(readFileSync('examples/world-tour.json', 'utf8'));
  trip!.settings = { ...trip!.settings, ...overrides };
  return resolveTrip(trip!, { offline: true });
}

describe('Timeline', () => {
  it('has contiguous segments covering the whole duration', async () => {
    const trip = await load();
    const tl = new Timeline(trip, { width: 960, height: 540 });
    expect(tl.segments[0].start).toBe(0);
    for (let i = 1; i < tl.segments.length; i++) expect(tl.segments[i].start).toBeCloseTo(tl.segments[i - 1].end, 9);
    expect(tl.segments.at(-1)!.end).toBeCloseTo(tl.duration, 9);
    expect(tl.segments.filter((s) => s.phase === 'travel')).toHaveLength(trip.legs.length);
    expect(tl.duration).toBeGreaterThan(40);
    expect(tl.duration).toBeLessThan(150);
  });

  it('speed scales the duration', async () => {
    const a = new Timeline(await load({ speed: 1 }), { width: 960, height: 540 });
    const b = new Timeline(await load({ speed: 2 }), { width: 960, height: 540 });
    expect(b.duration).toBeLessThan(a.duration * 0.65);
  });

  it('camera and state change continuously', async () => {
    const trip = await load();
    const tl = new Timeline(trip, { width: 960, height: 540 });
    let prev = tl.stateAt(0);
    const dt = 1 / 30;
    for (let t = dt; t <= tl.duration; t += dt) {
      const s = tl.stateAt(t);
      expect(Number.isFinite(s.camera.zoom)).toBe(true);
      expect(Math.abs(s.camera.zoom - prev.camera.zoom)).toBeLessThan(0.6);
      const dLng = Math.abs((((s.camera.center[0] - prev.camera.center[0]) % 360) + 540) % 360 - 180);
      expect(dLng).toBeLessThan(25);
      expect(s.km).toBeGreaterThanOrEqual(prev.km - 1e-6);
      prev = s;
    }
    const end = tl.stateAt(tl.duration);
    expect(end.phase).toBe('outro');
    expect(end.km).toBeCloseTo(trip.legs.reduce((a, l) => a + l.km, 0), 3);
    expect(end.stopReveal.every((r) => r === 1)).toBe(true);
  });

  it('vehicle is at the origin at departure and at the destination on arrival', async () => {
    const trip = await load();
    const tl = new Timeline(trip, { width: 960, height: 540 });
    const travel = tl.segments.filter((s) => s.phase === 'travel');
    const leg = trip.legs[3];
    const s0 = tl.stateAt(travel[3].start + 1e-6);
    const s1 = tl.stateAt(travel[3].end - 1e-6);
    expect(s0.vehicle!.pos[0]).toBeCloseTo(leg.from.lng, 2);
    expect(s1.vehicle!.pos[1]).toBeCloseTo(leg.to.lat, 2);
  });

  it('output sizes are even and match the aspect', () => {
    expect(outputSize('16:9', 1080)).toEqual({ width: 1920, height: 1080 });
    expect(outputSize('9:16', 1080)).toEqual({ width: 1080, height: 1920 });
    expect(outputSize('4:5', 1080)).toEqual({ width: 1080, height: 1350 });
    expect(outputSize('16:9', 720)).toEqual({ width: 1280, height: 720 });
  });
});
