/**
 * Render a route JSON file to a video from the command line.
 *
 *   npm run render -- examples/world-tour.json -o out/world-tour.mp4
 *   npm run render -- route.json --resolution 720 --fps 30 --aspect 9:16 --style dark
 *   npm run render -- route.json --frame 12.5 -o still.png      # a single frame
 *
 * Starts the app's dev server, drives it with headless Chrome (Playwright) and saves the file the
 * page produces. Uses your installed Google Chrome when available (needed for H.264/MP4), falling
 * back to Playwright's Chromium (which produces WebM/VP9).
 */
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer } from 'vite';

interface Args {
  input: string;
  output?: string;
  frame?: number;
  container?: 'mp4' | 'webm' | 'auto';
  overrides: Record<string, unknown>;
  headed: boolean;
}

function usage(msg?: string): never {
  if (msg) console.error(`error: ${msg}\n`);
  console.error(`usage: npm run render -- <route.json> [options]

options:
  -o, --output <file>     output path (default: out/<name>.<mp4|webm>)
  --frame <seconds>       render one still frame as PNG instead of a video
  --resolution <px>       720 | 1080 | 1440 | 2160
  --fps <n>               24 | 30 | 60
  --aspect <a:b>          16:9 | 9:16 | 1:1 | 4:5
  --style <id>            liberty | bright | positron | dark | fiord | satellite
  --projection <p>        globe | mercator
  --camera <c>            follow | leg | overview
  --speed <x>             speed multiplier
  --webm                  force WebM output
  --headed                show the browser window`);
  process.exit(1);
}

function parseArgs(argv: string[]): Args {
  const a: Args = { input: '', overrides: {}, headed: false };
  const num = (v: string | undefined, name: string) => {
    const n = Number(v);
    if (v === undefined || !Number.isFinite(n)) usage(`${name} needs a number`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    switch (k) {
      case '-o':
      case '--output':
        a.output = v;
        i++;
        break;
      case '--frame':
        a.frame = num(v, k);
        i++;
        break;
      case '--resolution':
      case '--fps':
      case '--speed':
        a.overrides[k.slice(2)] = num(v, k);
        i++;
        break;
      case '--aspect':
      case '--projection':
      case '--camera':
        a.overrides[k.slice(2)] = v;
        i++;
        break;
      case '--style':
        a.overrides.mapStyle = v;
        i++;
        break;
      case '--webm':
        a.container = 'webm';
        break;
      case '--headed':
        a.headed = true;
        break;
      case '-h':
      case '--help':
        usage();
      default:
        if (k.startsWith('-')) usage(`unknown option ${k}`);
        if (a.input) usage('only one input file');
        a.input = k;
    }
  }
  if (!a.input) usage('missing input file');
  return a;
}

async function launch(headed: boolean): Promise<Browser> {
  const args = ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'];
  try {
    return await chromium.launch({ channel: 'chrome', headless: !headed, args });
  } catch {
    console.warn('Google Chrome not found; using Playwright Chromium (WebM output).');
    return await chromium.launch({ headless: !headed, args });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const input = resolve(args.input);
  const trip = JSON.parse(readFileSync(input, 'utf8'));
  const base = input.replace(/\.[^.]+$/, '').split('/').pop()!;

  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const server = await createServer({ root, logLevel: 'error', // no HMR / file watching: editing the source mid-render must not reload the page
    server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } });
  await server.listen();
  const addr = server.httpServer!.address();
  const port = typeof addr === 'object' && addr ? addr.port : 5173;

  const t0 = Date.now();
  const MAX_ATTEMPTS = 3;
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await renderOnce(args, trip, base, port, t0);
        return;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const crashed = /closed|crash|Target|context was destroyed/i.test(msg);
        if (!crashed || attempt >= MAX_ATTEMPTS) throw e;
        console.warn(`browser died mid-render (${msg.split('\n')[0]}); retrying (${attempt + 1}/${MAX_ATTEMPTS})…`);
      }
    }
  } finally {
    await server.close();
  }
}

async function renderOnce(args: Args, trip: unknown, base: string, port: number, t0: number) {
  const browser = await launch(args.headed);
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1280 } });
    page.on('console', (m) => {
      const text = m.text();
      if (text.startsWith('[travel-animator]')) console.log(text.slice('[travel-animator]'.length).trim());
      else if (m.type() === 'error') console.error(`[page] ${text}`);
    });
    page.on('pageerror', (e) => console.error(`[page] ${e.message}`));
    await page.goto(`http://127.0.0.1:${port}/?headless`);
    await page.waitForFunction(() => (window as any).__travelAnimatorReady === true, null, { timeout: 60000 });

    // The page streams the encoded file to us chunk by chunk; write it straight to disk.
    const tmp = resolve(`out/.partial-${process.pid}`);
    mkdirSync(dirname(tmp), { recursive: true });
    const fd = openSync(tmp, 'w');
    let out: string;
    let info: Awaited<ReturnType<Window['travelAnimator']['render']>>;
    try {
      await page.exposeFunction('__writeChunk', (b64: string, position: number) => {
        const buf = Buffer.from(b64, 'base64');
        writeSync(fd, buf, 0, buf.length, position);
      });
      info = await page.evaluate(
        ([t, o]) => window.travelAnimator.render(t, o as any),
        [trip, { overrides: args.overrides, container: args.container, frame: args.frame }] as const,
      );
    } catch (e) {
      closeSync(fd);
      rmSync(tmp, { force: true });
      throw e;
    }
    closeSync(fd);
    out = args.output ?? `out/${base}.${info.extension}`;
    if (args.output && extname(args.output).slice(1) !== info.extension) {
      console.warn(`note: browser produced ${info.extension.toUpperCase()}; saving with .${info.extension}`);
      out = args.output.replace(/\.[^.\/]*$/, '') + `.${info.extension}`;
    }
    mkdirSync(dirname(resolve(out)), { recursive: true });
    renameSync(tmp, out);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(
      `✔ ${out}  ${info.width}x${info.height}  ${info.codec}  ${info.seconds.toFixed(1)}s video  ` +
        `${(info.bytes / 1e6).toFixed(1)} MB  (rendered in ${secs}s)`,
    );
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
