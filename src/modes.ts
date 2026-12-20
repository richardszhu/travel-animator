/** How a leg's path is drawn between two stops. */
export type PathKind =
  | 'auto' // use the mode's default
  | 'arc' // great-circle arc with a slight bow (flights)
  | 'straight' // geodesic straight line
  | 'curve' // gentle curve (rail/sea without routing data)
  | 'road' // routed on the road network (car profile)
  | 'bike' // routed on the bike network
  | 'foot' // routed on footpaths
  | 'sea'; // follows real ferry lines from OpenStreetMap (falls back to a curve)

/** `twotone`: a solid line with a white dashed centre stripe. */
export type DashStyle = 'solid' | 'dashed' | 'dotted' | 'twotone';

export interface ModeDef {
  id: ModeId;
  label: string;
  verb: string;
  emoji: string;
  color: string;
  dash: DashStyle;
  path: Exclude<PathKind, 'auto'>;
  /** Whether the vehicle icon is a top-down silhouette that rotates with heading. */
  rotates: boolean;
}

export const MODE_IDS = [
  'flight',
  'helicopter',
  'train',
  'subway',
  'tram',
  'bus',
  'car',
  'motorcycle',
  'bike',
  'walk',
  'ferry',
  'cruise',
] as const;

export type ModeId = (typeof MODE_IDS)[number];

export const MODES: Record<ModeId, ModeDef> = {
  flight: { id: 'flight', label: 'Flight', verb: 'Fly', emoji: '✈️', color: '#e5484d', dash: 'dashed', path: 'arc', rotates: true },
  helicopter: { id: 'helicopter', label: 'Helicopter', verb: 'Helicopter', emoji: '🚁', color: '#d6409f', dash: 'dashed', path: 'straight', rotates: false },
  train: { id: 'train', label: 'Train', verb: 'Train', emoji: '🚆', color: '#8e4ec6', dash: 'solid', path: 'curve', rotates: false },
  subway: { id: 'subway', label: 'Subway', verb: 'Subway', emoji: '🚇', color: '#0090ff', dash: 'solid', path: 'curve', rotates: false },
  tram: { id: 'tram', label: 'Tram', verb: 'Tram', emoji: '🚊', color: '#12a594', dash: 'solid', path: 'road', rotates: false },
  bus: { id: 'bus', label: 'Bus', verb: 'Bus', emoji: '🚌', color: '#f76b15', dash: 'solid', path: 'road', rotates: false },
  car: { id: 'car', label: 'Car', verb: 'Drive', emoji: '🚗', color: '#3e63dd', dash: 'solid', path: 'road', rotates: false },
  motorcycle: { id: 'motorcycle', label: 'Motorcycle', verb: 'Ride', emoji: '🏍️', color: '#ca244d', dash: 'solid', path: 'road', rotates: false },
  bike: { id: 'bike', label: 'Bike', verb: 'Cycle', emoji: '🚲', color: '#30a46c', dash: 'solid', path: 'bike', rotates: false },
  walk: { id: 'walk', label: 'Walk', verb: 'Walk', emoji: '🚶', color: '#ad7f58', dash: 'dotted', path: 'foot', rotates: false },
  ferry: { id: 'ferry', label: 'Ferry', verb: 'Ferry', emoji: '⛴️', color: '#00a2c7', dash: 'dashed', path: 'sea', rotates: false },
  cruise: { id: 'cruise', label: 'Cruise', verb: 'Sail', emoji: '🛳️', color: '#0d74ce', dash: 'dashed', path: 'sea', rotates: false },
};

export const PATH_KINDS: PathKind[] = ['auto', 'arc', 'straight', 'curve', 'road', 'bike', 'foot', 'sea'];

const ALIASES: Record<string, ModeId> = {
  plane: 'flight', fly: 'flight', air: 'flight', airplane: 'flight', aeroplane: 'flight',
  heli: 'helicopter', chopper: 'helicopter',
  rail: 'train', railway: 'train', highspeed: 'train', 'high-speed': 'train', shinkansen: 'train',
  metro: 'subway', underground: 'subway', tube: 'subway',
  streetcar: 'tram', lightrail: 'tram', 'light-rail': 'tram',
  coach: 'bus',
  drive: 'car', driving: 'car', taxi: 'car', uber: 'car', auto: 'car',
  motorbike: 'motorcycle', scooter: 'motorcycle', moto: 'motorcycle',
  bicycle: 'bike', cycle: 'bike', cycling: 'bike',
  foot: 'walk', walking: 'walk', hike: 'walk', hiking: 'walk',
  boat: 'ferry', ship: 'cruise', sail: 'cruise',
};

export function normalizeMode(input: unknown): ModeId | null {
  if (typeof input !== 'string') return null;
  const k = input.trim().toLowerCase();
  if ((MODE_IDS as readonly string[]).includes(k)) return k as ModeId;
  return ALIASES[k] ?? null;
}
