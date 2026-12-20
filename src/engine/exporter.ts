import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  WebMOutputFormat,
  canEncodeVideo,
  type VideoCodec,
} from 'mediabunny';
import type { Stage } from './stage';

export interface ExportProgress {
  frame: number;
  frames: number;
  /** Seconds elapsed in wall-clock time. */
  elapsed: number;
}

export interface ExportResult {
  /** The encoded file, unless it was streamed to `opts.sink`. */
  blob: Blob | null;
  bytes: number;
  extension: 'mp4' | 'webm';
  codec: VideoCodec;
  frames: number;
  seconds: number;
}

export type ContainerPref = 'mp4' | 'webm' | 'auto';

async function pickFormat(width: number, height: number, pref: ContainerPref) {
  const candidates: { codec: VideoCodec; ext: 'mp4' | 'webm' }[] = [];
  if (pref !== 'webm') candidates.push({ codec: 'avc', ext: 'mp4' }, { codec: 'hevc', ext: 'mp4' });
  candidates.push({ codec: 'vp9', ext: 'webm' }, { codec: 'av1', ext: 'webm' }, { codec: 'vp8', ext: 'webm' });
  if (pref === 'webm') candidates.push({ codec: 'avc', ext: 'mp4' });
  for (const c of candidates) {
    if (await canEncodeVideo(c.codec, { width, height })) return c;
  }
  throw new Error('This browser cannot encode video (WebCodecs unavailable). Try Chrome, Edge or Safari 17+.');
}

/**
 * Render every frame of the stage's timeline deterministically (waiting for tiles each frame)
 * and encode it into an MP4 (H.264) or WebM file.
 */
export async function exportVideo(
  stage: Stage,
  opts: {
    onProgress?: (p: ExportProgress) => void;
    signal?: AbortSignal;
    container?: ContainerPref;
    /** Stream the file out in chunks instead of keeping it in memory (used by the CLI for long videos). */
    sink?: (data: Uint8Array, position: number) => Promise<void>;
  } = {},
): Promise<ExportResult> {
  const tl = stage.timeline;
  const trip = stage.trip;
  if (!tl || !trip) throw new Error('Nothing to export');
  const fps = trip.settings.fps;
  const frames = Math.max(1, Math.round(tl.duration * fps));
  const canvas = stage.compositeCanvas();
  const { codec, ext } = await pickFormat(canvas.width, canvas.height, opts.container ?? 'auto');

  let bytes = 0;
  const sink = opts.sink;
  const target = sink
    ? new StreamTarget(
        new WritableStream({
          async write(chunk) {
            bytes = Math.max(bytes, chunk.position + chunk.data.byteLength);
            await sink(chunk.data, chunk.position);
          },
        }),
        { chunked: true, chunkSize: 4 * 1024 * 1024 },
      )
    : new BufferTarget();
  const output = new Output({
    format: ext === 'mp4' ? new Mp4OutputFormat({ fastStart: sink ? false : 'in-memory' }) : new WebMOutputFormat(),
    target,
  });
  // ~8 Mbps at 1080p30, scaled with pixel count and frame rate
  const bitrate = Math.round(Math.min(60e6, Math.max(2e6, canvas.width * canvas.height * fps * 0.13)));
  const source = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();

  const t0 = performance.now();
  try {
    for (let i = 0; i < frames; i++) {
      if (opts.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      await stage.renderFrameSettled(i / fps);
      stage.compositeCanvas();
      await source.add(i / fps, 1 / fps);
      opts.onProgress?.({ frame: i + 1, frames, elapsed: (performance.now() - t0) / 1000 });
    }
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  const buf = target instanceof BufferTarget ? target.buffer! : null;
  return {
    blob: buf ? new Blob([buf], { type: ext === 'mp4' ? 'video/mp4' : 'video/webm' }) : null,
    bytes: buf ? buf.byteLength : bytes,
    extension: ext,
    codec,
    frames,
    seconds: frames / fps,
  };
}
