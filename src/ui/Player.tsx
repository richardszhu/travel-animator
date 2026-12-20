import { useEffect, useRef, useState } from 'react';
import type { Stage } from '../engine/stage';

export function fmtTime(t: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

/** Play/pause + scrubber. Owns the animation loop so the rest of the UI doesn't re-render per frame. */
export function Player({
  stage,
  duration,
  version,
  disabled,
}: {
  stage: Stage | null;
  duration: number;
  /** Changes whenever a new trip has been loaded into the stage. */
  version: number;
  disabled?: boolean;
}) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const timeRef = useRef(0);

  // redraw at the current time after every (re)load
  useEffect(() => {
    if (!stage || !version) return;
    timeRef.current = Math.min(timeRef.current, duration);
    setTime(timeRef.current);
    stage.renderFrame(timeRef.current);
  }, [stage, version, duration]);

  useEffect(() => {
    if (!playing || !stage || disabled) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      let t = timeRef.current + dt;
      if (t >= duration) {
        if (loop) t = 0;
        else {
          t = duration;
          setPlaying(false);
        }
      }
      timeRef.current = t;
      setTime(t);
      stage.renderFrame(t);
      if (t < duration || loop) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, stage, duration, loop, disabled]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toggle = () => {
    if (!playing && timeRef.current >= duration - 0.01) timeRef.current = 0;
    setPlaying(!playing);
  };

  const seek = (t: number) => {
    timeRef.current = t;
    setTime(t);
    stage?.renderFrame(t);
  };

  return (
    <div className="player">
      <button className="play" onClick={toggle} disabled={disabled || !duration} title="Play/pause (space)">
        {playing ? '❚❚' : '▶'}
      </button>
      <button className="ghost" onClick={() => seek(0)} disabled={disabled || !duration} title="Back to start">
        ⏮
      </button>
      <span className="time">{fmtTime(time)}</span>
      <input
        className="scrub"
        type="range"
        min={0}
        max={duration || 1}
        step={0.01}
        value={time}
        disabled={disabled || !duration}
        onChange={(e) => seek(Number(e.target.value))}
      />
      <span className="time">{fmtTime(duration)}</span>
      <label className="loop" title="Loop playback">
        <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> loop
      </label>
    </div>
  );
}
