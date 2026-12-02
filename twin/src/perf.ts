import type { EggName } from './bridge';
import type { FrameStats } from './render';

/**
 * `?perf=1`: an on-screen readout for measuring on a phone (npm run dev -- --host, then open the Mac's address
 * in Safari). Once a second: frames drawn, the worst frame interval while drawing, frame cost (GPU fence), pixel
 * ratio, effects shed, draw calls, triangles, programs. With `&auto=1` it also runs a scripted sequence (idle,
 * orbit, sheet drag, each egg, idle) and shows a per-phase summary. On the dev server every sample and summary is
 * also written to twin/shots/device/safari-perf.jsonl (vite.config.ts), so the numbers come back without copying.
 */
export interface PerfHooks {
  stats(): FrameStats;
  awake(): boolean;
  shownMs(): number | undefined;
  touch(phase: 'down' | 'move' | 'up', id: number, x: number, y: number): void;
  viewport(top: number, bottom: number, interactive: boolean): void;
  egg(name: EggName): void;
  reset(): void;
}

interface Sample {
  t: number;
  fps: number;
  /** Longest gap between two drawn frames in this second (ms), and how many were over 50 ms. */
  worstMs: number;
  long: number;
  frameMs: number;
  gpuMs: number;
  dpr: number;
  shed: string;
  calls: number;
  triangles: number;
  programs: number;
  awake: boolean;
  phase?: string;
}

/** A drawn frame later than this after the previous one is a long frame (the brief's limit). */
const LONG_MS = 50;

const PHASES: { name: string; s: number; egg?: EggName }[] = [
  { name: 'idle', s: 5 },
  { name: 'orbit', s: 8 },
  { name: 'sheet', s: 6 },
  { name: 'party', s: 10, egg: 'party' },
  { name: 'car_rev', s: 4, egg: 'car_rev' },
  { name: 'couch', s: 4, egg: 'comfy_couch' },
  { name: 'diorama', s: 6, egg: 'diorama' },
  { name: 'after', s: 5 },
];

export function startPerfHud(hooks: PerfHooks, opts: { auto: boolean }): void {
  const el = document.createElement('pre');
  el.className = 'perf-hud';
  el.style.cssText =
    'position:fixed;left:8px;top:calc(env(safe-area-inset-top, 0px) + 8px);z-index:20;margin:0;padding:6px 8px;' +
    'font:11px/1.35 ui-monospace,Menlo,monospace;color:#e6ecff;background:rgba(8,12,22,0.78);border-radius:8px;pointer-events:none;white-space:pre';
  document.body.appendChild(el);

  const post = (body: unknown) => {
    if (!import.meta.env.DEV) return;
    fetch('/__perf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
  };
  const session = Math.random().toString(36).slice(2, 8);
  post({ type: 'start', session, ua: navigator.userAgent, gpu: gpuName(), screen: [screen.width, screen.height, devicePixelRatio], tier: hooks.stats().tier, url: location.search, shownMs: hooks.shownMs() });

  // Frame intervals while the twin is awake: the gap from one drawn frame to the next.
  let worst = 0;
  let long = 0;
  let lastFrames = hooks.stats().frames;
  let lastAt = 0;
  const watch = (t: number) => {
    requestAnimationFrame(watch);
    const f = hooks.stats().frames;
    if (f !== lastFrames) {
      if (lastAt) {
        const gap = t - lastAt;
        worst = Math.max(worst, gap);
        if (gap > LONG_MS) long++;
      }
      lastAt = t;
    } else if (!hooks.awake()) lastAt = 0; // asleep: the next frame starts a new run (a 120 Hz skip doesn't)
    lastFrames = f;
  };
  requestAnimationFrame(watch);

  let phase: string | undefined;
  let summary = '';
  const samples: Sample[] = [];
  let last = hooks.stats();
  let lastT = performance.now();
  setInterval(() => {
    const s = hooks.stats();
    const now = performance.now();
    const fps = ((s.frames - last.frames) * 1000) / (now - lastT);
    last = s;
    lastT = now;
    const sample: Sample = {
      t: Math.round(now),
      fps: round(fps),
      worstMs: Math.round(worst),
      long,
      frameMs: s.frameMs,
      gpuMs: s.gpuMs,
      dpr: s.dpr,
      shed: (s.shed ?? []).join('+'),
      calls: s.calls,
      triangles: s.triangles,
      programs: s.programs,
      awake: hooks.awake(),
      phase,
    };
    worst = 0;
    long = 0;
    samples.push(sample);
    post({ type: 'sample', session, ...sample });
    el.textContent =
      `${s.tier} tier${phase ? `  [${phase}]` : ''}  shown ${hooks.shownMs() ?? '-'} ms\n` +
      `drawn ${sample.fps.toFixed(0)} fps  worst ${sample.worstMs} ms  ${sample.awake ? 'awake' : 'asleep'}\n` +
      `frame ${s.frameMs.toFixed(1)} ms  gpu ${s.gpuMs.toFixed(1)} ms\n` +
      `dpr ${s.dpr}${sample.shed ? `  shed ${sample.shed}` : ''}  calls ${s.calls}  tris ${(s.triangles / 1000).toFixed(0)}k  programs ${s.programs}` +
      (summary ? `\n${summary}` : '');
  }, 1000);

  if (!opts.auto) return;
  // Scripted run, after the model settles.
  setTimeout(async () => {
    hooks.reset();
    const W = window.innerWidth;
    const H = window.innerHeight;
    const rows: string[] = ['phase    fps worst long   gpu  dpr'];
    for (const p of PHASES) {
      phase = p.name;
      const from = samples.length;
      const end = performance.now() + p.s * 1000;
      if (p.egg) hooks.egg(p.egg);
      let i = 0;
      while (performance.now() < end) {
        await frame();
        i++;
        if (p.name === 'orbit') {
          // One finger sweeping left and right across the middle, lifted every 2 s (momentum included).
          const k = i % 120;
          if (k === 0) hooks.touch('down', 7, W * 0.3, H * 0.4);
          else if (k < 90) hooks.touch('move', 7, W * 0.3 + Math.sin((k / 90) * Math.PI) * W * 0.4, H * 0.4 + (k % 30) * 0.5);
          else if (k === 90) hooks.touch('up', 7, W * 0.3, H * 0.4);
        } else if (p.name === 'sheet') {
          const k = (Math.sin(i / 20) + 1) / 2;
          hooks.viewport(62, 266 + k * (539 - 266), true);
        } else if (p.name === 'diorama' && i === 200) hooks.egg('diorama'); // land after about 3.3 s up
      }
      if (p.name === 'orbit') hooks.touch('up', 7, W * 0.3, H * 0.4); // never leave the finger down
      if (p.name === 'sheet') hooks.viewport(62, 266, false);
      // The second after a phase ends belongs to it (the last frames and the settle).
      await new Promise((r) => setTimeout(r, 1000));
      const win = samples.slice(from + 1);
      const mean = (f: (s: Sample) => number) => (win.length ? win.reduce((a, s) => a + f(s), 0) / win.length : 0);
      const drawing = win.filter((s) => s.fps > 1);
      const row = {
        phase: p.name,
        // Median of the seconds that drew: the partial first and last seconds of an egg don't drag it down.
        fps: round(drawing.length ? drawing.map((s) => s.fps).sort((a, b) => a - b)[drawing.length >> 1] : 0),
        worstMs: Math.max(0, ...win.map((s) => s.worstMs)),
        long: win.reduce((a, s) => a + s.long, 0),
        frameMs: round(mean((s) => s.frameMs)),
        gpuMs: round(mean((s) => s.gpuMs)),
        dpr: [Math.min(...win.map((s) => s.dpr)), Math.max(...win.map((s) => s.dpr))],
        shed: [...new Set(win.map((s) => s.shed).filter(Boolean))].join(','),
      };
      post({ type: 'phase', session, ...row });
      rows.push(`${p.name.padEnd(8)}${String(row.fps).padStart(4)}${String(row.worstMs).padStart(6)}${String(row.long).padStart(5)}${String(row.gpuMs).padStart(6)} ${row.dpr[0]}-${row.dpr[1]}${row.shed ? ` ${row.shed}` : ''}`);
      summary = rows.join('\n');
    }
    phase = undefined;
  }, 6000);
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const round = (x: number) => Math.round(x * 10) / 10;

function gpuName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
  } catch {
    return '';
  }
}
