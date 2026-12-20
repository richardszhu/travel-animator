/**
 * Minimal page mode used by the CLI renderer (scripts/render.ts): no UI, just a stage and a
 * `window.travelAnimator.render(json)` entry point that resolves, renders and downloads the video.
 */
import { exportVideo, type ContainerPref } from './engine/exporter';
import { Stage } from './engine/stage';
import { resolveTrip, validateTrip } from './trip';
import type { Settings } from './types';

declare global {
  interface Window {
    travelAnimator: {
      render: (
        trip: unknown,
        opts?: { overrides?: Partial<Settings>; fileName?: string; container?: ContainerPref; frame?: number },
      ) => Promise<{ frames: number; seconds: number; codec: string; extension: string; width: number; height: number; bytes: number }>;
    };
  }
}

export function installHeadlessApi() {
  const host = document.getElementById('root')!;
  host.style.cssText = 'position:relative;width:100vw;height:100vh;overflow:hidden';
  const stage = new Stage(host);
  const log = (msg: string) => console.log(`[travel-animator] ${msg}`);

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

      let blob: Blob;
      let info: { frames: number; seconds: number; codec: string; extension: string };
      if (opts.frame !== undefined) {
        // single still frame as PNG
        await stage.renderFrameSettled(opts.frame);
        const c = stage.compositeCanvas();
        blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
        info = { frames: 1, seconds: 0, codec: 'png', extension: 'png' };
      } else {
        let lastPct = -1;
        const r = await exportVideo(stage, {
          container: opts.container,
          onProgress: (p) => {
            const pct = Math.floor((p.frame / p.frames) * 100);
            if (pct !== lastPct && pct % 5 === 0) {
              lastPct = pct;
              log(`progress ${p.frame}/${p.frames} (${pct}%) ${(p.frame / p.elapsed).toFixed(1)} fps`);
            }
          },
        });
        blob = r.blob;
        info = { frames: r.frames, seconds: r.seconds, codec: r.codec, extension: r.extension };
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${opts.fileName ?? 'route'}.${info.extension}`;
      document.body.append(a);
      a.click();
      return { ...info, width: stage.outputWidth, height: stage.outputHeight, bytes: blob.size };
    },
  };
  log('ready');
  (window as any).__travelAnimatorReady = true;
}
