import { useState } from 'react';
import { formatDistance } from '../geo';
import { MODES, MODE_IDS, PATH_KINDS, normalizeMode, type PathKind } from '../modes';
import type { ResolvedTrip, StopInput, TripInput } from '../types';
import { PlaceSearch } from './PlaceSearch';

export function RouteEditor({
  trip,
  resolved,
  onChange,
  pickMode,
  setPickMode,
}: {
  trip: TripInput;
  resolved: ResolvedTrip | null;
  onChange: (t: TripInput) => void;
  pickMode: boolean;
  setPickMode: (v: boolean) => void;
}) {
  const [searchAt, setSearchAt] = useState<number | null>(null);
  const stops = trip.stops;
  const setStops = (s: StopInput[]) => onChange({ ...trip, stops: s });
  const update = (i: number, patch: Partial<StopInput>) =>
    setStops(stops.map((s, j) => (j === i ? clean({ ...s, ...patch }) : s)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= stops.length) return;
    const next = [...stops];
    [next[i], next[j]] = [next[j], next[i]];
    // modes describe the leg INTO a stop; keep them attached to leg positions
    const mi = next[i].mode;
    next[i] = { ...next[i], mode: next[j].mode };
    next[j] = { ...next[j], mode: mi };
    setStops(next.map(clean));
  };
  const remove = (i: number) => setStops(stops.filter((_, j) => j !== i));

  return (
    <div className="route-editor">
      <label className="field">
        <span>Title</span>
        <input value={trip.title ?? ''} placeholder="My trip" onChange={(e) => onChange({ ...trip, title: e.target.value })} />
      </label>
      <label className="field">
        <span>Subtitle</span>
        <input
          value={trip.subtitle ?? ''}
          placeholder="Summer 2026"
          onChange={(e) => onChange({ ...trip, subtitle: e.target.value })}
        />
      </label>

      <ol className="stops">
        {stops.map((s, i) => {
          const leg = resolved && resolved.stops.length === stops.length ? resolved.legs[i - 1] : undefined;
          const mode = normalizeMode(s.mode);
          return (
            <li key={i}>
              {i > 0 && (
                <div className="leg-row" style={{ ['--leg' as any]: leg?.color ?? (mode ? MODES[mode].color : '#888') }}>
                  <select
                    value={mode ?? ''}
                    onChange={(e) => update(i, { mode: e.target.value || undefined })}
                    title="How you travel to this stop"
                  >
                    <option value="">🧭 Auto</option>
                    {MODE_IDS.map((m) => (
                      <option key={m} value={m}>
                        {MODES[m].emoji} {MODES[m].label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={s.path ?? 'auto'}
                    onChange={(e) => update(i, { path: e.target.value as PathKind })}
                    title="Path shape"
                  >
                    {PATH_KINDS.map((p) => (
                      <option key={p} value={p}>
                        {p === 'auto' ? 'path: auto' : p}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    placeholder="auto s"
                    title="Seconds to animate this leg"
                    value={s.duration ?? ''}
                    onChange={(e) => update(i, { duration: e.target.value ? Number(e.target.value) : undefined })}
                  />
                  {leg && (
                    <span className="leg-meta" title={leg.routingFallback ? 'Routing failed — drawn as a curve' : ''}>
                      {formatDistance(leg.km, resolved!.settings.units)}
                      {leg.routingFallback ? ' ⚠︎' : ''}
                    </span>
                  )}
                </div>
              )}
              <div className="stop-row">
                <span className="stop-num">{i + 1}</span>
                <div className="stop-main">
                  {searchAt === i ? (
                    <PlaceSearch
                      autoFocus
                      placeholder="Replace with…"
                      onCancel={() => setSearchAt(null)}
                      onPick={(p) => {
                        update(i, { name: p.name, lat: p.lat, lng: p.lng, coords: undefined, query: undefined });
                        setSearchAt(null);
                      }}
                    />
                  ) : (
                    <>
                      <input
                        className="stop-name"
                        value={s.name ?? s.query ?? ''}
                        onChange={(e) => update(i, { name: e.target.value })}
                      />
                      <span className="coords">{coordText(s, resolved?.stops[i])}</span>
                    </>
                  )}
                </div>
                <div className="stop-actions">
                  <button title="Change place" onClick={() => setSearchAt(i)}>
                    ⌕
                  </button>
                  <button title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                    ↑
                  </button>
                  <button title="Move down" disabled={i === stops.length - 1} onClick={() => move(i, 1)}>
                    ↓
                  </button>
                  <button title="Remove" className="danger" onClick={() => remove(i)}>
                    ✕
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="add-stop">
        <PlaceSearch
          placeholder={stops.length ? 'Add next stop…' : 'Add first stop…'}
          onPick={(p) => setStops([...stops, clean({ name: p.name, lat: p.lat, lng: p.lng })])}
        />
        <button className={pickMode ? 'toggle on' : 'toggle'} onClick={() => setPickMode(!pickMode)} title="Click on the map to add stops">
          📍 {pickMode ? 'Click the map…' : 'Pick on map'}
        </button>
      </div>
      {stops.length < 2 && <p className="hint">Add at least two stops to build a route.</p>}
    </div>
  );
}

function coordText(s: StopInput, r?: { lat: number; lng: number }) {
  const lat = s.lat ?? s.coords?.[1] ?? r?.lat;
  const lng = s.lng ?? s.coords?.[0] ?? r?.lng;
  if (lat === undefined || lng === undefined) return s.query ? `lookup: ${s.query}` : '';
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

function clean(s: StopInput): StopInput {
  const out: any = {};
  for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== '' && !(k === 'path' && v === 'auto')) out[k] = v;
  return out;
}
