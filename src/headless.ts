/**
 * Minimal page mode used by the CLI renderer (scripts/render.ts): no UI, just a stage and a
 * `window.travelAnimator.render(json)` entry point. Video bytes are streamed to the CLI through
 * `window.__writeChunk` (exposed by Playwright) so long videos never sit in browser memory.
 */
import { exportVideo, type ContainerPref } from './engine/exporter';
import { Stage } from './engine/stage';
import { resolveTrip, validateTrip } from './trip';
import type { Settings } from './types';

export interface HeadlessResult {
  frames: number;
  seconds: number;
  codec: string;
  extension: string;
  width: number;
  height: number;
  bytes: number;
}

declare global {
  interface Window {
    travelAnimator: {
      render: (
        trip: unknown,
        opts?: { overrides?: Partial<Settings>; container?: ContainerPref; frame?: number },
      ) => Promise<HeadlessResult>;
    };
    /** Provided by the CLI: write base64 `data` at byte `position` of the output file. */
    __writeChunk?: (base64: string, position: number) => Promise<void>;
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function installHeadlessApi() {
  const host = document.getElementById('root')!;
  host.style.cssText = 'position:relative;width:100vw;height:100vh;overflow:hidden';
  const stage = new Stage(host);
  const log = (msg: string) => console.log(`[travel-animator] ${msg}`);
  const write = async (data: Uint8Array, position: number) => {
    if (!window.__writeChunk) throw new Error('No output sink (window.__writeChunk) available');
    await window.__writeChunk(toBase64(data), position);
  };

  window.travelAnimator = {
    async render(raw, opts = {}) {
      const parsed = validateTrip(raw);
      parsed.warnings.forEach((w) => log(`warning: ${w}`));
      if (!parsed.trip) throw new Error(parsed.errors.join('\n'));
      const input = { ...parsed.trip, settings: { ...parsed.trip.settings, ...opts.overrides } };
      const trip = await resolveTrip(input, { onStatus: (m) => m && log(m) });
      for (const l of trip.legs)
        if (l.routingFallback) log(`warning: routing failed for ${l.from.name} → ${l.to.name}; drew a curve instead`);
      await stage.load(trip);
      log(`timeline ${stage.timeline!.duration.toFixed(2)}s at ${stage.outputWidth}x${stage.outputHeight}`);
      const size = { width: stage.outputWidth, height: stage.outputHeight };

      if (opts.frame !== undefined) {
        await stage.renderFrameSettled(opts.frame);
        const c = stage.compositeCanvas();
        const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
        await write(new Uint8Array(await blob.arrayBuffer()), 0);
        return { frames: 1, seconds: 0, codec: 'png', extension: 'png', bytes: blob.size, ...size };
      }

      let lastPct = -1;
      const r = await exportVideo(stage, {
        container: opts.container,
        sink: write,
        onProgress: (p) => {
          const pct = Math.floor((p.frame / p.frames) * 100);
          if (pct !== lastPct && pct % 5 === 0) {
            lastPct = pct;
            log(`progress ${p.frame}/${p.frames} (${pct}%) ${(p.frame / p.elapsed).toFixed(1)} fps`);
          }
        },
      });
      return { frames: r.frames, seconds: r.seconds, codec: r.codec, extension: r.extension, bytes: r.bytes, ...size };
    },
  };
  log('ready');
  (window as any).__travelAnimatorReady = true;
}
