import type { StyleSpecification } from 'maplibre-gl';
import type { ProjectionKind } from './types';

export interface MapStyleDef {
  id: string;
  label: string;
  /** Colour behind the globe / around the map. */
  space: string;
  dark: boolean;
  attribution: string;
  load: () => Promise<StyleSpecification>;
}

const OFM_ATTR = '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors';

const styleCache = new Map<string, StyleSpecification>();

async function fetchStyle(url: string): Promise<StyleSpecification> {
  const hit = styleCache.get(url);
  if (hit) return structuredClone(hit);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load map style (${res.status})`);
  const json = (await res.json()) as StyleSpecification;
  styleCache.set(url, json);
  return structuredClone(json);
}

const ofm = (id: string, label: string, space: string, dark = false): MapStyleDef => ({
  id,
  label,
  space,
  dark,
  attribution: OFM_ATTR,
  load: () => fetchStyle(`https://tiles.openfreemap.org/styles/${id}`),
});

export const MAP_STYLES: MapStyleDef[] = [
  ofm('liberty', 'Liberty', '#0b1a2e'),
  ofm('bright', 'Bright', '#0b1a2e'),
  ofm('positron', 'Light', '#dfe6ee'),
  ofm('dark', 'Dark', '#05070c', true),
  ofm('fiord', 'Fiord', '#0e1a24', true),
  {
    id: 'satellite',
    label: 'Satellite',
    space: '#02040a',
    dark: true,
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    load: async () => ({
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        esri: {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 17,
        },
      },
      layers: [
        // deep-ocean colour shows through where high-zoom imagery is missing (open sea)
        { id: 'bg', type: 'background', paint: { 'background-color': '#0b3048' } },
        { id: 'esri', type: 'raster', source: 'esri' },
      ],
    }),
  },
];

export const STYLE_IDS = MAP_STYLES.map((s) => s.id);

export function getStyleDef(id: string): MapStyleDef {
  return MAP_STYLES.find((s) => s.id === id) ?? MAP_STYLES[0];
}

export async function loadStyle(id: string, projection: ProjectionKind): Promise<StyleSpecification> {
  const def = getStyleDef(id);
  const style = await def.load();
  style.projection = { type: projection };
  if (projection === 'globe') {
    style.sky = {
      'sky-color': def.dark ? '#0b1530' : '#a9cdf0',
      'horizon-color': def.dark ? '#24365c' : '#e8f1fb',
      'fog-color': def.dark ? '#24365c' : '#e8f1fb',
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
    } as any;
  }
  return style;
}
