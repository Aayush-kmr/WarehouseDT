// npm run perf [-- <label>] (also part of npm run verify): headless frame cost on an iPhone 15 Pro sized web view
// (393 x 852 points at 3x), per quality tier. GPU-synced (a 1 pixel readback after every frame), so the numbers are
// render cost on this Mac's GPU, not the phone's: compare them run to run, and check the phone with ?perf=1.
//   idle, orbit (one-finger drag), sheet (interactive viewport drag), party (egg running), climate (heating)
//   on demand: frames drawn by the live page (not shots mode) in 3 s with nothing changing, and after a state change
// Writes shots/perf.json (or shots/perf-<label>.json).
import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIST, INSETS, SHOTS_DIR, launch, openTwin, serveDist, stage } from './lib.mjs';

/** iPhone 15 Pro web view (full screen). */
export const IPHONE15 = { width: 393, height: 852, deviceScaleFactor: 3 };
const FRAMES = 90;

/** Count draw calls the page issues (works on any build, so a before/after compare is fair). */
function countDraws() {
  window.__draws = 0;
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) {
    for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) {
      const f = C.prototype[k];
      if (!f) continue;
      C.prototype[k] = function (...a) {
        window.__draws++;
        return f.apply(this, a);
      };
    }
  }
}

/** Frame cost (ms, GPU-synced) of `n` frames of a scenario, after a short warm-up. */
async function bench(page, scenario) {
  return page.evaluate(
    ({ scenario, n, insets }) => {
      const d = window.__twin.debug;
      const gl = document.querySelector('canvas').getContext('webgl2');
      const px = new Uint8Array(4);
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const W = window.innerWidth;
      const H = window.innerHeight;
      let i = 0;
      const before = {
        idle() {},
        orbit() {
          d.send({ type: 'dragMode', mode: 'orbit' });
          d.touch('down', 1, W / 2, H / 2);
        },
        sheet() {},
        party() {
          d.egg('party');
          for (let k = 0; k < 90; k++) d.step(1 / 60); // ball down, spots on
        },
        climate() {},
      };
      const each = {
        idle: () => d.step(1 / 60),
        orbit: () => {
          d.touch('move', 1, W / 2 + ((i % 120) < 60 ? i % 60 : 60 - (i % 60)) * 4, H / 2);
          d.step(1 / 60);
        },
        sheet: () => {
          const k = (Math.sin(i / 12) + 1) / 2;
          d.send({ type: 'viewport', insetTop: insets.peek[0], insetBottom: insets.peek[1] + k * (insets.half[1] - insets.peek[1]), interactive: true });
          d.step(1 / 60);
        },
        party: () => d.step(1 / 60),
        climate: () => d.step(1 / 60),
      };
      before[scenario]();
      for (let k = 0; k < 12; k++, i++) {
        each[scenario]();
        sync();
      }
      const times = [];
      for (let k = 0; k < n; k++, i++) {
        const t0 = performance.now();
        each[scenario]();
        sync();
        times.push(performance.now() - t0);
      }
      if (scenario === 'orbit') {
        d.touch('up', 1, W / 2, H / 2);
        d.send({ type: 'dragMode', mode: 'pan' });
      }
      times.sort((a, b) => a - b);
      const s = d.stats();
      return {
        ms: Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 100) / 100,
        p90: Math.round(times[Math.floor(times.length * 0.9)] * 100) / 100,
        calls: s.calls,
        triangles: s.triangles,
        programs: s.programs,
        dpr: s.dpr,
        canvas: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      };
    },
    { scenario, n: FRAMES, insets: INSETS },
  );
}

/** Frames the live page draws with nothing changing, then after one state change. */
async function onDemand(browser, url, tier) {
  const ctx = await browser.newContext({ viewport: { width: IPHONE15.width, height: IPHONE15.height }, deviceScaleFactor: IPHONE15.deviceScaleFactor });
  const page = await ctx.newPage();
  await page.addInitScript(countDraws);
  await page.goto(`${url}?${tier ? `tier=${tier}` : ''}`);
  await page.waitForFunction(() => window.__twin?.debug, null, { timeout: 30000 });
  await page.evaluate(() => window.__twin.debug.ready);
  const frames = async (ms) =>
    page.evaluate(
      (ms) =>
        new Promise((r) => {
          const s0 = window.__twin.debug.stats().frames ?? 0;
          const d0 = window.__draws;
          setTimeout(() => r({ frames: (window.__twin.debug.stats().frames ?? 0) - s0, draws: window.__draws - d0 }), ms);
        }),
      ms,
    );
  // Let the login and first transitions finish (the mock panel's idle scenario, the camera settle).
  await page.waitForTimeout(4000);
  const idle = await frames(3000);
  await page.evaluate(() => window.__twin.debug.send({ type: 'state', state: { entity_id: 'light.man_cave', state: 'on', attributes: { brightness: 255 } } }));
  const change = await frames(1500);
  const settled = await frames(2000);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await ctx.close();
  return { idle, change, settled };
}

const isMain = process.argv[1]?.endsWith('perf.mjs');
if (isMain) {
  const label = process.argv[2];
  if (!existsSync(DIST)) {
    console.error('dist/ missing: run npm run build first');
    process.exit(1);
  }
  const server = await serveDist();
  const browser = await launch();
  const tiers = (process.env.TIERS ?? 'full,phone').split(',');
  const result = { date: new Date().toISOString(), view: IPHONE15, frames: FRAMES, tiers: {} };
  for (const tier of tiers) {
    // shots mode keeps the clock under the script's control; no dpr in the URL lets the tier pick it.
    const { page, ctx, errors } = await openTwin(browser, server.url, { ...IPHONE15 }, { query: `shots&tier=${tier}`, dpr: process.env.DPR ? Number(process.env.DPR) : null });
    const out = { scenarios: {}, errors };
    for (const [name, spec] of Object.entries({ idle: {}, orbit: {}, sheet: {}, party: { preset: 'man_cave' }, climate: { tab: 'climate', state: 'heating' } })) {
      await stage(page, spec);
      out.scenarios[name] = await bench(page, name);
      const r = out.scenarios[name];
      console.log(`${tier.padEnd(5)} ${name.padEnd(8)} ${String(r.ms).padStart(6)} ms (p90 ${r.p90})  ${r.calls} calls  ${r.triangles} tris  ${r.programs} programs  dpr ${r.dpr}  canvas ${r.canvas.join('x')}`);
    }
    await ctx.close();
    out.onDemand = await onDemand(browser, server.url, tier);
    console.log(`${tier.padEnd(5)} on demand: idle ${out.onDemand.idle.frames} frames / ${out.onDemand.idle.draws} draws in 3 s; state change ${out.onDemand.change.frames} frames; settled ${out.onDemand.settled.frames} frames in 2 s`);
    result.tiers[tier] = out;
  }
  writeFileSync(join(SHOTS_DIR, label ? `perf-${label}.json` : 'perf.json'), JSON.stringify(result, null, 2) + '\n');
  await browser.close();
  await server.close();
}
