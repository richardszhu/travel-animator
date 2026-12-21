import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeMode } from '../src/modes';
import { autoMode, formatTrip, parseTripJson, resolveTrip, validateTrip } from '../src/trip';

describe('parseTripJson', () => {
  it('parses the bundled example', () => {
    const r = parseTripJson(readFileSync('examples/world-tour.json', 'utf8'));
    expect(r.errors).toEqual([]);
    expect(r.trip!.stops).toHaveLength(14);
    expect(r.trip!.stops[3]).toMatchObject({ mode: 'train', name: 'Paris Gare du Nord' });
  });

  it('reports useful errors', () => {
    const r = validateTrip({
      stops: [{ lat: 100, lng: 0 }, { mode: 'spaceship', coords: [1, 2] }],
      settings: { fps: 12, mapStyle: 'nope' },
    });
    expect(r.trip).toBeUndefined();
    expect(r.errors.join('\n')).toMatch(/lat\/lng/);
    expect(r.errors.join('\n')).toMatch(/spaceship/);
    expect(r.errors.join('\n')).toMatch(/settings.fps/);
    expect(r.errors.join('\n')).toMatch(/settings.mapStyle/);
  });

  it('accepts aliases, bare strings and arrays', () => {
    const r = validateTrip(['London', { query: 'Paris', mode: 'Eurostar' }]);
    expect(r.errors[0]).toMatch(/Eurostar/);
    const ok = validateTrip(['London', { query: 'Paris', mode: 'TUBE' }, { coords: [1, 2], mode: 'plane' }]);
    expect(ok.errors).toEqual([]);
    expect(ok.trip!.stops[1].mode).toBe('subway');
    expect(ok.trip!.stops[2].mode).toBe('flight');
    expect(ok.trip!.stops[0].query).toBe('London');
  });

  it('marks layovers and keeps them when reformatting', () => {
    const r = validateTrip({
      stops: [
        { name: 'A', lat: 0, lng: 0 },
        { mode: 'flight', name: 'B', lat: 10, lng: 10, layover: true },
        { mode: 'flight', name: 'C', lat: 20, lng: 20 },
      ],
    });
    expect(r.errors).toEqual([]);
    expect(r.trip!.stops[1].layover).toBe(true);
    expect(r.trip!.stops[2].layover).toBeUndefined();
    expect(formatTrip(r.trip!)).toContain('"layover": true');
    expect(validateTrip({ stops: [{ lat: 0, lng: 0 }, { lat: 1, lng: 1, layover: 'yes' }] }).errors[0]).toMatch(/layover/);
  });

  it('rejects invalid JSON and single-stop routes', () => {
    expect(parseTripJson('{').errors[0]).toMatch(/Invalid JSON/);
    expect(validateTrip({ stops: [{ lat: 0, lng: 0 }] }).errors[0]).toMatch(/at least 2/);
  });

  it('normalizes modes', () => {
    expect(normalizeMode('Metro')).toBe('subway');
    expect(normalizeMode('bicycle')).toBe('bike');
    expect(normalizeMode('x')).toBeNull();
    expect(autoMode(5000)).toBe('flight');
    expect(autoMode(50)).toBe('car');
    expect(autoMode(1)).toBe('walk');
  });
});

describe('resolveTrip (offline)', () => {
  it('builds one leg per hop with continuous geometry', async () => {
    const { trip } = parseTripJson(readFileSync('examples/world-tour.json', 'utf8'));
    const r = await resolveTrip(trip!, { offline: true });
    expect(r.legs).toHaveLength(13);
    for (const leg of r.legs) {
      expect(leg.coords.length).toBeGreaterThanOrEqual(2);
      expect(leg.cum).toHaveLength(leg.coords.length);
      expect(leg.km).toBeGreaterThan(0);
      expect(leg.coords[0][0]).toBeCloseTo(leg.from.lng, 4);
      expect(leg.coords[0][1]).toBeCloseTo(leg.from.lat, 4);
      const end = leg.coords.at(-1)!;
      expect(((end[0] - leg.to.lng) % 360 + 360) % 360).toBeCloseTo(0, 4);
      expect(end[1]).toBeCloseTo(leg.to.lat, 4);
    }
    const modes = new Set(r.legs.map((l) => l.mode));
    expect(modes.size).toBeGreaterThanOrEqual(10);
    // the train via the Channel Tunnel passes near Calais
    const train = r.legs.find((l) => l.to.name === 'Paris Gare du Nord')!;
    expect(train.coords.some(([x, y]) => Math.abs(x - 1.81) < 0.05 && Math.abs(y - 50.93) < 0.05)).toBe(true);
  });
});

describe('sea path', () => {
  it('ferries default to the sea path and fall back to a curve offline', async () => {
    const r = await resolveTrip(
      { stops: [{ name: 'Nice', lat: 43.70313, lng: 7.26608 }, { name: 'Bastia', lat: 42.70278, lng: 9.45, mode: 'ferry' }] },
      { offline: true },
    );
    expect(r.legs[0].path).toBe('sea');
    expect(r.legs[0].coords.length).toBeGreaterThan(10);
    expect(r.legs[0].routingFallback).toBeUndefined();
  });
});

describe('formatTrip', () => {
  it('writes one stop per line and round-trips through the parser', () => {
    const trip = validateTrip({
      title: 'T',
      settings: { speed: 1.5, fps: 30 },
      stops: [
        { name: 'San Diego', lat: 32.7157, lng: -117.1611 },
        { name: 'New York', mode: 'flight' },
        { name: 'Hampi', mode: 'train', path: 'road', lat: 15.335, lng: 76.46, via: [[75, 15]] },
        'Bengaluru',
      ],
    }).trip!;
    const text = formatTrip(trip);
    expect(text).toContain('{ "mode": "flight", "name": "New York" }');
    expect(text).toContain('{ "mode": "train", "name": "Hampi", "lat": 15.335, "lng": 76.46, "path": "road", "via": [[75, 15]] }');
    expect(text).not.toContain('"fps"'); // default
    const again = parseTripJson(text).trip!;
    expect(again.stops.slice(0, 3)).toEqual(trip.stops.slice(0, 3));
    expect(again.stops[3]).toEqual({ name: 'Bengaluru' }); // looked up by name, same as before
    expect(again.settings).toEqual({ speed: 1.5 });
  });
});
