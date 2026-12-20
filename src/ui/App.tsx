import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { exportVideo, type ExportProgress, type ExportResult } from '../engine/exporter';
import { Stage } from '../engine/stage';
import { formatDistance } from '../geo';
import { resolveTrip, validateTrip } from '../trip';
import type { ResolvedTrip, Settings, TripInput } from '../types';
import { SAMPLE_TRIP } from '../sample';
import { JsonEditor } from './JsonEditor';
import { Player, fmtTime } from './Player';
import { RouteEditor } from './RouteEditor';
import { SettingsPanel } from './SettingsPanel';

const STORAGE_KEY = 'travel-animator:trip:v1';

function loadSaved(): TripInput {
  try {
    // fall back to the key used before the rename so saved trips survive
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('route-animator:trip:v1');
    if (raw) {
      // run it through the parser so shorthand (bare place-name strings, aliases) is normalised
      const r = validateTrip(JSON.parse(raw));
      if (r.trip) return r.trip;
    }
  } catch {
    /* ignore */
  }
  return SAMPLE_TRIP;
}

type Tab = 'route' | 'json' | 'style';

export function App() {
  const [trip, setTrip] = useState<TripInput>(loadSaved);
  const [resolved, setResolved] = useState<ResolvedTrip | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('route');
  const [stage, setStage] = useState<Stage | null>(null);
  const [version, setVersion] = useState(0);
  const [duration, setDuration] = useState(0);
  const [pickMode, setPickMode] = useState(false);
  const [exporting, setExporting] = useState<{ progress?: ExportProgress; result?: ExportResult; error?: string; url?: string } | null>(null);
  const exportAbort = useRef<AbortController | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const loadChain = useRef<Promise<unknown>>(Promise.resolve());

  // create the stage once
  useEffect(() => {
    const s = new Stage(hostRef.current!);
    setStage(s);
    (window as any).__stage = s; // handy for debugging from the console
    return () => s.destroy();
  }, []);

  // persist
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trip));
  }, [trip]);

  // resolve + load whenever the trip changes (debounced)
  useEffect(() => {
    if (!stage) return;
    if (trip.stops.length < 2) {
      setResolved(null);
      return;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      loadChain.current = loadChain.current.then(async () => {
        if (ctl.signal.aborted) return;
        try {
          setError('');
          const r = await resolveTrip(trip, { signal: ctl.signal, onStatus: setStatus });
          if (ctl.signal.aborted) return;
          setStatus('Loading map…');
          await stage.load(r);
          if (ctl.signal.aborted) return;
          setResolved(r);
          setDuration(stage.timeline!.duration);
          setVersion((v) => v + 1);
          setStatus('');
          fitStage();
        } catch (e) {
          if (ctl.signal.aborted) return;
          setStatus('');
          setError((e as Error).message);
        }
      });
    }, 450);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [trip, stage]);

  // scale the fixed-size stage to fit the preview area
  const fitStage = useCallback(() => {
    const host = hostRef.current;
    if (!host || !stage) return;
    const { width, height } = stage.logical;
    const r = host.getBoundingClientRect();
    const scale = Math.min((r.width - 32) / width, (r.height - 32) / height);
    const x = (r.width - width * scale) / 2;
    const y = (r.height - height * scale) / 2;
    stage.root.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }, [stage]);

  useLayoutEffect(() => {
    if (!hostRef.current) return;
    const ro = new ResizeObserver(fitStage);
    ro.observe(hostRef.current);
    return () => ro.disconnect();
  }, [fitStage]);

  const onStageClick = (e: React.MouseEvent) => {
    if (!pickMode || !stage) return;
    const ll = stage.unprojectClient(e.clientX, e.clientY);
    if (!ll) return;
    setTrip((t) => ({
      ...t,
      stops: [...t.stops, { name: `Stop ${t.stops.length + 1}`, lat: round(ll[1]), lng: round(ll[0]) }],
    }));
  };

  const setSettings = (s: Partial<Settings>) => setTrip((t) => ({ ...t, settings: s }));

  const startExport = async () => {
    if (!stage || !resolved) return;
    const ctl = new AbortController();
    exportAbort.current = ctl;
    setExporting({});
    try {
      const result = await exportVideo(stage, {
        signal: ctl.signal,
        onProgress: (p) => setExporting((x) => ({ ...x, progress: p })),
      });
      setExporting({ result, url: URL.createObjectURL(result.blob!) });
    } catch (e) {
      if ((e as Error).name === 'AbortError') setExporting(null);
      else setExporting({ error: (e as Error).message });
    } finally {
      stage.renderFrame(0);
    }
  };

  const closeExport = () => {
    if (exporting?.url) URL.revokeObjectURL(exporting.url);
    exportAbort.current?.abort();
    setExporting(null);
  };

  const totalKm = resolved?.legs.reduce((a, l) => a + l.km, 0) ?? 0;
  const fileName = (resolved?.title || 'route').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'route';

  return (
    <div className="app">
      <aside className="sidebar">
        <header className="brand">
          <img className="logo" src="/favicon.svg" alt="" width={26} height={26} />
          <div>
            <h1>Travel Animator</h1>
            <p>Animated travel maps for every mode of transport</p>
          </div>
        </header>
        <nav className="tabs">
          {(['route', 'json', 'style'] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t === 'route' ? 'Route' : t === 'json' ? 'JSON' : 'Style'}
            </button>
          ))}
        </nav>
        <div className="panel">
          {tab === 'route' && (
            <RouteEditor trip={trip} resolved={resolved} onChange={setTrip} pickMode={pickMode} setPickMode={setPickMode} />
          )}
          {tab === 'json' && <JsonEditor trip={trip} resolved={resolved} onApply={setTrip} />}
          {tab === 'style' && <SettingsPanel settings={trip.settings ?? {}} onChange={setSettings} />}
        </div>
        <footer className="side-foot">
          <button onClick={() => setTrip(SAMPLE_TRIP)}>Load sample trip</button>
          <button onClick={() => setTrip({ title: '', stops: [], settings: trip.settings })}>Clear</button>
        </footer>
      </aside>

      <main className="main">
        <div className="topbar">
          <div className="summary">
            {resolved ? (
              <>
                <b>{resolved.stops.length}</b> stops · <b>{resolved.legs.length}</b> legs ·{' '}
                <b>{formatDistance(totalKm, resolved.settings.units)}</b> · <b>{fmtTime(duration)}</b>
              </>
            ) : (
              <span className="muted">No route yet</span>
            )}
            {status && (
              <span className="status">
                <span className="spinner small" /> {status}
              </span>
            )}
            {error && <span className="error-pill">⚠︎ {error}</span>}
          </div>
          <button className="primary big" onClick={startExport} disabled={!resolved || !!status || !!exporting}>
            ⬇ Export video
          </button>
        </div>
        <div className={pickMode ? 'stage-host picking' : 'stage-host'} ref={hostRef} onClick={onStageClick}>
          {!resolved && !status && (
            <div className="empty">
              <p>Add stops in the sidebar or paste a JSON route to get started.</p>
            </div>
          )}
        </div>
        <Player stage={stage} duration={duration} version={version} disabled={!!exporting || !resolved} />
      </main>

      {exporting && (
        <div className="modal-back">
          <div className="modal">
            {exporting.result && exporting.url ? (
              <>
                <h3>Your video is ready 🎉</h3>
                <video src={exporting.url} controls autoPlay muted loop />
                <p className="muted">
                  {exporting.result.extension.toUpperCase()} · {exporting.result.codec.toUpperCase()} · {stage?.outputWidth}×
                  {stage?.outputHeight} · {exporting.result.seconds.toFixed(1)}s ·{' '}
                  {(exporting.result.bytes / 1e6).toFixed(1)} MB
                </p>
                <div className="row">
                  <a className="button primary" href={exporting.url} download={`${fileName}.${exporting.result.extension}`}>
                    Download
                  </a>
                  <button onClick={closeExport}>Close</button>
                </div>
              </>
            ) : exporting.error ? (
              <>
                <h3>Export failed</h3>
                <p className="error">{exporting.error}</p>
                <button onClick={closeExport}>Close</button>
              </>
            ) : (
              <>
                <h3>Rendering video…</h3>
                <p className="muted">Each frame waits for map tiles, so this takes a little while. Keep this tab visible.</p>
                <div className="progress">
                  <div style={{ width: `${((exporting.progress?.frame ?? 0) / (exporting.progress?.frames ?? 1)) * 100}%` }} />
                </div>
                <p className="muted small">
                  {exporting.progress
                    ? `Frame ${exporting.progress.frame} / ${exporting.progress.frames} · ${eta(exporting.progress)}`
                    : 'Preparing encoder…'}
                </p>
                <button onClick={closeExport}>Cancel</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function eta(p: ExportProgress) {
  const rate = p.frame / Math.max(0.001, p.elapsed);
  const left = (p.frames - p.frame) / Math.max(0.001, rate);
  return `${rate.toFixed(1)} fps · ~${Math.ceil(left)}s left`;
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;
