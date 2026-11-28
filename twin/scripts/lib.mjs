// Shared helpers for shots, record and verify: serve dist/ and drive headless Chrome.
import { preview } from 'vite';
import { chromium } from 'playwright';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = join(ROOT, 'dist');
export const SHOTS_DIR = join(ROOT, 'shots');

export const PRESETS = ['overview', 'man_cave', 'garage', 'parking'];
export const STATES = ['idle', 'party', 'garage_open', 'co_alert', 'night'];
/** Frozen clock time per state: late enough that every transition has settled. */
export const STATE_TIME = { idle: 8, party: 8.6, garage_open: 8, co_alert: 8.45, night: 8 };

/** iPhone 15 Pro: 393x852 points at 3x = 1179x2556 pixels. */
export const PHONE = { width: 393, height: 852, deviceScaleFactor: 3 };

export async function serveDist() {
  const server = await preview({ root: ROOT, preview: { port: 0, host: '127.0.0.1', strictPort: false }, logLevel: 'error' });
  const url = server.resolvedUrls.local[0];
  return { url, close: () => new Promise((r) => server.httpServer.close(r)) };
}

export async function launch() {
  return chromium.launch({
    headless: true,
    args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
}

/** Open the twin in shots mode and wait until the model is loaded. */
export async function openTwin(browser, url, viewport = PHONE, query = 'shots') {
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
  await page.goto(`${url}?${query}&dpr=${viewport.deviceScaleFactor ?? 1}`);
  await page.waitForFunction(() => window.__twin?.debug, null, { timeout: 30000 });
  await page.evaluate(() => window.__twin.debug.ready);
  return { page, ctx, errors };
}

/** Put the twin in a state and camera preset with time frozen at `t`. */
export async function stage(page, state, preset, t) {
  await page.evaluate(
    ({ state, preset, t }) => {
      const d = window.__twin.debug;
      d.pause();
      d.setTime(0);
      d.setState(state);
      d.camera(preset, true);
      d.render();
      d.setTime(t);
      d.camera(preset, true);
      d.render();
      d.render();
    },
    { state, preset, t },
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
