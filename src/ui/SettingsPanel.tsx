import { MAP_STYLES } from '../styles';
import { DEFAULT_SETTINGS, type Settings } from '../types';
import { outputSize } from '../engine/size';

export function SettingsPanel({ settings, onChange }: { settings: Partial<Settings>; onChange: (s: Partial<Settings>) => void }) {
  const s: Settings = { ...DEFAULT_SETTINGS, ...settings };
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });
  const out = outputSize(s.aspect, s.resolution);

  return (
    <div className="settings">
      <h4>Map</h4>
      <div className="style-grid">
        {MAP_STYLES.map((m) => (
          <button key={m.id} className={s.mapStyle === m.id ? 'style-btn on' : 'style-btn'} onClick={() => set('mapStyle', m.id)}>
            <span className={`swatch sw-${m.id}`} />
            {m.label}
          </button>
        ))}
      </div>
      <Seg label="Projection" value={s.projection} options={[['globe', '🌍 Globe'], ['mercator', '🗺️ Flat']]} onChange={(v) => set('projection', v)} />
      <Seg
        label="Camera"
        value={s.camera}
        options={[['follow', 'Follow'], ['leg', 'Per leg'], ['overview', 'Whole trip']]}
        onChange={(v) => set('camera', v)}
      />
      <Range label="Tilt" value={s.pitch} min={0} max={60} step={5} suffix="°" onChange={(v) => set('pitch', v)} />
      <Range label="Stop zoom" value={s.stopZoom} min={0} max={12} step={0.5} onChange={(v) => set('stopZoom', v)} />

      <h4>Video</h4>
      <Seg
        label="Aspect"
        value={s.aspect}
        options={[['16:9', '16:9'], ['9:16', '9:16'], ['1:1', '1:1'], ['4:5', '4:5']]}
        onChange={(v) => set('aspect', v)}
      />
      <Seg
        label="Quality"
        value={String(s.resolution)}
        options={[['720', '720p'], ['1080', '1080p'], ['1440', '1440p'], ['2160', '4K']]}
        onChange={(v) => set('resolution', Number(v) as Settings['resolution'])}
      />
      <div className="muted small">
        Output {out.width} × {out.height}
      </div>
      <Seg label="FPS" value={String(s.fps)} options={[['24', '24'], ['30', '30'], ['60', '60']]} onChange={(v) => set('fps', Number(v) as Settings['fps'])} />
      <Range label="Speed" value={s.speed} min={0.25} max={4} step={0.25} suffix="×" onChange={(v) => set('speed', v)} />
      <Range label="Intro hold" value={s.intro} min={0} max={6} step={0.5} suffix="s" onChange={(v) => set('intro', v)} />
      <Range label="Outro hold" value={s.outro} min={0} max={8} step={0.5} suffix="s" onChange={(v) => set('outro', v)} />

      <h4>Look</h4>
      <Range label="Line width" value={s.lineWidth} min={1} max={10} step={0.5} onChange={(v) => set('lineWidth', v)} />
      <Range label="Icon size" value={s.iconScale} min={0.5} max={2} step={0.1} suffix="×" onChange={(v) => set('iconScale', v)} />
      <Seg label="Markers" value={s.markerStyle} options={[['dot', '● Dots'], ['pin', '📍 Pins']]} onChange={(v) => set('markerStyle', v)} />
      <Seg
        label="Vehicles"
        value={s.vehicleStyle}
        options={[['badge', 'Badges'], ['topdown', 'Top-down'], ['3d', '3D']]}
        onChange={(v) => set('vehicleStyle', v)}
      />
      <Seg label="Units" value={s.units} options={[['km', 'km'], ['mi', 'miles']]} onChange={(v) => set('units', v)} />
      <Check label="Stop labels" value={s.showLabels} onChange={(v) => set('showLabels', v)} />
      <Check label="Title card" value={s.showTitle} onChange={(v) => set('showTitle', v)} />
      <Check label="Leg info bar" value={s.showLegInfo} onChange={(v) => set('showLegInfo', v)} />
      <Check label="Distance counter" value={s.showStats} onChange={(v) => set('showStats', v)} />
      <Check label="Preview upcoming route" value={s.showUpcoming} onChange={(v) => set('showUpcoming', v)} />
    </div>
  );
}

function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="field-row">
      <span>{label}</span>
      <div className="seg">
        {options.map(([v, l]) => (
          <button key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function Range({
  label,
  value,
  min,
  max,
  step,
  suffix = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="field-row">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="val">
        {value}
        {suffix}
      </span>
    </label>
  );
}

function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="field-row check">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
