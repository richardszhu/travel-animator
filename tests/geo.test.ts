import { describe, expect, it } from 'vitest';
import {
  bbox, catmullRom, compactLngs, cumulativeKm, fitBounds, flightArc, greatCircle, haversineKm,
  pointAt, simplify, sliceTo, unwrap, wrapLng,
} from '../src/geo';
import type { LngLat } from '../src/types';

const LON: LngLat = [-0.1276, 51.5072];
const PAR: LngLat = [2.3522, 48.8566];
const TYO: LngLat = [139.6503, 35.6762];
const HNL: LngLat = [-157.8583, 21.3069];

describe('geo', () => {
  it('haversine matches known distances', () => {
    expect(haversineKm(LON, PAR)).toBeCloseTo(344, -1);
    expect(haversineKm(TYO, HNL)).toBeGreaterThan(6100);
    expect(haversineKm(TYO, HNL)).toBeLessThan(6300);
  });

  it('great circle endpoints and length', () => {
    const gc = greatCircle(LON, TYO, 50);
    expect(gc).toHaveLength(51);
    expect(gc[0]).toEqual(LON);
    expect(gc[50]).toEqual(TYO);
    const len = cumulativeKm(gc).at(-1)!;
    expect(len).toBeCloseTo(haversineKm(LON, TYO), -1);
  });

  it('unwraps across the antimeridian', () => {
    const arc = flightArc(TYO, HNL);
    for (let i = 1; i < arc.length; i++) expect(Math.abs(arc[i][0] - arc[i - 1][0])).toBeLessThan(10);
    expect(arc.at(-1)![0]).toBeCloseTo(360 - 157.8583, 3); // HNL expressed east of TYO
    expect(unwrap([[170, 0], [-170, 0]])[1][0]).toBe(190);
    expect(wrapLng(190)).toBe(-170);
  });

  it('compacts longitudes into the narrowest window', () => {
    const c = compactLngs([TYO, HNL]);
    const [minLng, , maxLng] = bbox(c);
    expect(maxLng - minLng).toBeLessThan(70);
  });

  it('slices and samples along a line', () => {
    const line: LngLat[] = [[0, 0], [1, 0], [2, 0]];
    const cum = cumulativeKm(line);
    expect(pointAt(line, cum, 0.5)[0]).toBeCloseTo(1, 5);
    expect(pointAt(line, cum, 0.25)[0]).toBeCloseTo(0.5, 5);
    const s = sliceTo(line, cum, 0.75);
    expect(s.at(-1)![0]).toBeCloseTo(1.5, 5);
    expect(sliceTo(line, cum, 1)).toBe(line);
    expect(sliceTo(line, cum, 0)).toHaveLength(2);
  });

  it('simplifies collinear points away', () => {
    const line: LngLat[] = Array.from({ length: 100 }, (_, i) => [i / 10, 0]);
    expect(simplify(line, 0.001)).toHaveLength(2);
  });

  it('catmull-rom passes through its control points', () => {
    const pts: LngLat[] = [[0, 0], [1, 1], [2, 0]];
    const sp = catmullRom(pts, 10);
    expect(sp[0]).toEqual(pts[0]);
    expect(sp.at(-1)).toEqual(pts[2]);
    expect(sp.some((p) => Math.abs(p[0] - 1) < 1e-6 && Math.abs(p[1] - 1) < 1e-3)).toBe(true);
  });

  it('fitBounds zooms in for small boxes and out for large ones', () => {
    const pad = { top: 0, right: 0, bottom: 0, left: 0 };
    const city = fitBounds([-0.15, 51.49, -0.12, 51.51], 960, 540, pad);
    const world = fitBounds([-150, -40, 150, 60], 960, 540, pad);
    expect(city.zoom).toBeGreaterThan(11);
    expect(world.zoom).toBeLessThan(2);
    expect(city.center[0]).toBeCloseTo(-0.135, 2);
  });
});
