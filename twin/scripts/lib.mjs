// Shared helpers for shots, record, test and verify: serve dist/ and drive headless Chrome (or WebKit).
import { preview } from 'vite';
import { chromium, webkit } from 'playwright';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = join(ROOT, 'dist');
export const SHOTS_DIR = join(ROOT, 'shots');

/** iPhone 17 Pro: 402 x 874 points at 3x = 1206 x 2622 pixels (design.md target). */
export const PHONE = { width: 402, height: 874, deviceScaleFactor: 3 };
/** Sheet detents as web view insets [top, bottom] (design 2.2, brief step 2). */
export const INSETS = { peek: [62, 266], half: [62, 539], full: [62, 768] };

export async function serveDist() {
  const server = await preview({ root: ROOT, preview: { port: 0, host: '127.0.0.1', strictPort: false }, logLevel: 'error' });
  const url = server.resolvedUrls.local[0];
  return { url, close: () => new Promise((r) => server.httpServer.close(r)) };
}

/** Headless Chrome, or WebKit (the engine the app's web view uses) with TWIN_BROWSER=webkit. */
export async function launch() {
  if (process.env.TWIN_BROWSER === 'webkit') return webkit.launch({ headless: true });
  // Metal on a Mac; software GL elsewhere (slow, for machines without a GPU). TWIN_CHROME points at another Chromium.
  const gl = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  return chromium.launch({
    headless: true,
    executablePath: process.env.TWIN_CHROME || undefined,
    args: [...gl, '--ignore-gpu-blocklist'],
  });
}

/**
 * Open the twin and wait until the model is loaded. `native` installs a fake
 * window.webkit.messageHandlers.homedt that records outbound messages in window.__out, so the page
 * behaves exactly as inside the app (waits for init, sends anchors and shown).
 */
export async function openTwin(browser, url, viewport = PHONE, { query = 'shots', native = false, dpr } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor ?? 1,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`);
  });
  if (native) {
    await page.addInitScript(() => {
      window.__out = [];
      window.webkit = { messageHandlers: { homedt: { postMessage: (m) => window.__out.push({ t: performance.now(), ...JSON.parse(JSON.stringify(m)) }) } } };
    });
  }
  // `dpr: null` leaves the pixel ratio to the twin's quality tier.
  const q = [query, dpr === null ? '' : `dpr=${dpr ?? viewport.deviceScaleFactor ?? 1}`].filter(Boolean).join('&');
  await page.goto(`${url}?${q}`);
  await page.waitForFunction(() => window.__twin?.debug, null, { timeout: 30000 });
  await page.evaluate(() => window.__twin.debug.ready);
  return { page, ctx, errors };
}

/**
 * Stage a shot with the clock frozen. `spec`: state, tab, insets (name), preset (or `tabCamera` for
 * the tab's own camera, `login` for the login pose, `frame: { box, az, el }` for a layout box), reduce, online, actions [{ t, call, args }] run on
 * the twin clock from t = 0 (the scene settles first), and `at`, the capture time.
 */
export async function stage(page, spec) {
  await page.evaluate(
    ({ spec, insets }) => {
      const d = window.__twin.debug;
      const [top, bottom] = insets[spec.insets ?? 'peek'];
      d.pause();
      d.setTime(0);
      d.send({ type: 'prefs', reduceMotion: !!spec.reduce });
      d.send({ type: 'status', online: true });
      d.send({ type: 'mood', name: 'none', color: [0, 0, 0] });
      d.send({ type: 'layer', security: true });
      d.carLights(0, 0);
      d.select(null, true);
      d.resetEggs();
      d.clearShotCam?.();
      d.resetPeople?.();
      d.tilt(0, 0, true);
      d.setState(spec.state ?? 'idle');
      d.snapGarage();
      d.viewport(top, bottom, true);
      d.send({ type: 'viewport', insetTop: top, insetBottom: bottom });
      d.viewport(top, bottom, true);
      d.tab(spec.tab ?? 'devices', true);
      if (spec.login) d.login();
      else if (spec.tabCamera) d.tabCamera(spec.tab ?? 'devices', true);
      else if (spec.frame) d.frameLayout(spec.frame.box, spec.frame.az, spec.frame.el, true);
      else d.camera(spec.preset ?? 'overview', true);
      d.settle();
      d.render();
      // Let every state transition finish, then run the shot's own actions on a fresh timeline.
      d.setTime(20);
      d.settle();
      d.render();
      const base = 20;
      const actions = [...(spec.actions ?? [])].sort((a, b) => a.t - b.t);
      const end = spec.at ?? 0;
      let t = 0;
      const step = 0.1;
      while (true) {
        while (actions.length && actions[0].t <= t + 1e-6) {
          const a = actions.shift();
          d[a.call](...(a.args ?? []));
        }
        if (t >= end - 1e-6) break;
        const next = Math.min(end, t + step, actions.length ? actions[0].t : Infinity);
        d.setTime(base + next);
        d.render();
        t = next;
      }
      d.setTime(base + end);
      if (spec.settle) d.settle();
      d.render();
      d.render();
    },
    { spec, insets: INSETS },
  );
}

export function folderBytes(dir) {
  let bytes = 0;
  let gzip = 0;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else {
        bytes += s.size;
        gzip += gzipSync(readFileSync(p), { level: 9 }).length;
      }
    }
  };
  walk(dir);
  return { bytes, gzip };
}
