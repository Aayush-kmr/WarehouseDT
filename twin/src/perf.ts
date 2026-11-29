import type { FrameStats } from './render';

/**
 * `?perf=1`: an on-screen readout for measuring on a phone (npm run dev -- --host, then open the Mac's address
 * in Safari). Once a second: frames drawn, frame interval, frame cost (GPU fence), pixel ratio, draw calls,
 * triangles, programs. With `&auto=1` it also runs a scripted sequence (idle, orbit, sheet drag, party, idle)
 * and shows a per-phase summary. On the dev server every sample and summary is also written to
 * twin/shots/device/safari-perf.jsonl (vite.config.ts), so the numbers come back without copying them by hand.
 */
export interface PerfHooks {
  stats(): FrameStats;
  awake(): boolean;
  touch(phase: 'down' | 'move' | 'up', id: number, x: number, y: number): void;
  viewport(top: number, bottom: number, interactive: boolean): void;
  party(): void;
  reset(): void;
}

interface Sample {
  t: number;
  fps: number;
  frameMs: number;
  gpuMs: number;
  dpr: number;
  calls: number;
  triangles: number;
  programs: number;
  awake: boolean;
  phase?: string;
}

const PHASES: { name: string; s: number }[] = [
  { name: 'idle', s: 6 },
  { name: 'orbit', s: 8 },
  { name: 'sheet', s: 6 },
  { name: 'party', s: 9 },
  { name: 'after', s: 6 },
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
  const gpu = gpuName();
  const session = Math.random().toString(36).slice(2, 8);
  post({ type: 'start', session, ua: navigator.userAgent, gpu, screen: [screen.width, screen.height, devicePixelRatio], tier: hooks.stats().tier });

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
      fps: Math.round(fps * 10) / 10,
      frameMs: s.frameMs,
      gpuMs: s.gpuMs,
      dpr: s.dpr,
      calls: s.calls,
      triangles: s.triangles,
      programs: s.programs,
      awake: hooks.awake(),
      phase,
    };
    samples.push(sample);
    post({ type: 'sample', session, ...sample });
    el.textContent =
      `${s.tier} tier${phase ? `  [${phase}]` : ''}\n` +
      `drawn ${sample.fps.toFixed(0)} fps  ${sample.awake ? 'awake' : 'asleep'}\n` +
      `frame ${s.frameMs.toFixed(1)} ms  gpu ${s.gpuMs.toFixed(1)} ms\n` +
      `dpr ${s.dpr}  calls ${s.calls}  tris ${(s.triangles / 1000).toFixed(0)}k  programs ${s.programs}` +
      (summary ? `\n${summary}` : '');
  }, 1000);

  if (!opts.auto) return;
  // Scripted run, after the model settles.
  setTimeout(async () => {
    hooks.reset();
    const W = window.innerWidth;
    const H = window.innerHeight;
    const rows: string[] = [];
    for (const p of PHASES) {
      phase = p.name;
      const from = samples.length;
      const end = performance.now() + p.s * 1000;
      if (p.name === 'party') hooks.party();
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
        }
      }
      if (p.name === 'orbit') hooks.touch('up', 7, W * 0.3, H * 0.4); // never leave the finger down
      if (p.name === 'sheet') hooks.viewport(62, 266, false);
      const win = samples.slice(from + 1);
      const mean = (f: (s: Sample) => number) => (win.length ? win.reduce((a, s) => a + f(s), 0) / win.length : 0);
      const row = { phase: p.name, fps: round(mean((s) => s.fps)), frameMs: round(mean((s) => s.frameMs)), gpuMs: round(mean((s) => s.gpuMs)), dpr: win.at(-1)?.dpr };
      post({ type: 'phase', session, ...row });
      rows.push(`${p.name.padEnd(6)} ${String(row.fps).padStart(5)} fps ${String(row.frameMs).padStart(5)} ms gpu ${String(row.gpuMs).padStart(5)} dpr ${row.dpr}`);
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
