/** Which 3D model each mode uses (kept apart from vehicles3d.ts so three.js only loads when needed). */
import type { ModeId } from '../modes';

export type Model3dKind = 'plane' | 'bus' | 'car' | 'ferry' | 'train';

export function model3dFor(mode: ModeId): Model3dKind | null {
  switch (mode) {
    case 'flight':
      return 'plane';
    case 'bus':
      return 'bus';
    case 'car':
    case 'motorcycle':
      return 'car';
    case 'ferry':
    case 'cruise':
      return 'ferry';
    case 'train':
    case 'subway':
    case 'tram':
      return 'train';
    default:
      return null;
  }
}
