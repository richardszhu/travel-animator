import { useEffect, useState } from 'react';
import { MODE_IDS, PATH_KINDS } from '../modes';
import { STYLE_IDS } from '../styles';
import { bakeTrip, formatTrip, parseTripJson } from '../trip';
import type { ResolvedTrip, TripInput } from '../types';

export function JsonEditor({
  trip,
  resolved,
  onApply,
}: {
  trip: TripInput;
  resolved: ResolvedTrip | null;
  onApply: (t: TripInput) => void;
}) {
  const [text, setText] = useState(() => formatTrip(trip));
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [copied, setCopied] = useState('');

  // follow outside edits while the user has no unsaved changes
  useEffect(() => {
    if (!dirty) setText(formatTrip(trip));
  }, [trip, dirty]);

  const apply = () => {
    const r = parseTripJson(text);
    setErrors(r.errors);
    setWarnings(r.warnings);
    if (r.trip) {
      onApply(r.trip);
      setDirty(false);
    }
  };

  const download = (text: string, name: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyBaked = async () => {
    if (!resolved) return;
    await navigator.clipboard.writeText(JSON.stringify(bakeTrip(trip, resolved), null, 2));
    setCopied('Copied with routes baked in');
    setTimeout(() => setCopied(''), 2000);
  };

  return (
    <div className="json-editor">
      <p className="hint">
        Paste a route in the format below and press <b>Apply</b>. Each stop's <code>mode</code> is how you travelled <i>to</i> it.
      </p>
      <textarea
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setDirty(true);
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') apply();
        }}
      />
      {errors.length > 0 && (
        <ul className="errors">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && errors.length === 0 && (
        <ul className="warnings">
          {warnings.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <div className="row">
        <button className="primary" onClick={apply} disabled={!dirty}>
          Apply {dirty ? '' : '✓'}
        </button>
        <button
          onClick={() => {
            setText(formatTrip(trip));
            setDirty(false);
            setErrors([]);
          }}
          disabled={!dirty}
        >
          Revert
        </button>
        <button onClick={() => download(formatTrip(trip), 'route.json')}>Download</button>
        <button onClick={copyBaked} disabled={!resolved} title="Copy JSON with coordinates and road geometry included, for offline/CLI rendering">
          Copy baked
        </button>
        {copied && <span className="ok">{copied}</span>}
      </div>
      <details className="reference">
        <summary>Format reference</summary>
        <pre>{REFERENCE}</pre>
      </details>
    </div>
  );
}

const REFERENCE = `{
  "title": "Optional title",
  "settings": { ...optional, see Style tab... },
  "stops": [
    { "name": "London", "lat": 51.507, "lng": -0.128 },
    { "mode": "train", "name": "Paris", "lat": 48.857, "lng": 2.352 },
    { "mode": "flight", "name": "Tokyo", "query": "Tokyo, Japan" },
    "Kyoto"                      // a bare string is looked up by name
  ]
}

Stop fields
  name        label shown on the map
  lat, lng    coordinates (or "coords": [lng, lat])
  query       place to look up when no coordinates are given
  mode        how you got here: ${MODE_IDS.join(', ')}
              (aliases: plane, metro, tube, taxi, boat, bicycle, …)
  path        ${PATH_KINDS.join(' | ')}
              road/bike/foot follow real streets (OSRM);
              sea follows real ferry lines from OpenStreetMap
  via         [[lng, lat], …] points to pass through
  geometry    [[lng, lat], …] exact line to draw (no routing)
  duration    seconds to animate the leg into this stop
  dwell       seconds to pause after arriving
  color       line colour override, e.g. "#ff0066"
  hideLabel   true to hide the stop name
  layover     true for a place you only passed through (smaller, tagged "layover")

Settings
  aspect      "16:9" | "9:16" | "1:1" | "4:5"
  resolution  720 | 1080 | 1440 | 2160   (short side)
  fps         24 | 30 | 60
  mapStyle    ${STYLE_IDS.join(' | ')}
  projection  "globe" | "mercator"
  camera      "follow" | "leg" | "overview"
  speed       0.1 – 10  (2 = twice as fast)
  pitch       0 – 60 degrees
  lineWidth   1 – 16
  iconScale   0.3 – 3
  intro/outro seconds to hold the overview
  units       "km" | "mi"
  stopZoom    0 – 16  minimum zoom at each stop (default 5)
  markerStyle "dot" | "pin"
  vehicleStyle "badge" | "topdown" | "3d"
  modeStyles  { "flight": { "color": "#8ec5ff", "dash": "twotone" }, … }
              dash: solid | dashed | dotted | twotone
  showLabels, showTitle, showLegInfo, showStats, showUpcoming: true/false`;
