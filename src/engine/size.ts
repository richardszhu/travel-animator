import type { Aspect } from '../types';

export function outputSize(aspect: Aspect, resolution: number): { width: number; height: number } {
  const [a, b] = aspect.split(':').map(Number);
  // `resolution` is the short side
  const even = (v: number) => Math.round(v / 2) * 2;
  if (a >= b) return { width: even((resolution * a) / b), height: resolution };
  return { width: resolution, height: even((resolution * b) / a) };
}

/** Logical (CSS) size of the map: short side is always 540px so text/icons scale with resolution. */
export function logicalSize(aspect: Aspect): { width: number; height: number } {
  return outputSize(aspect, 540);
}
