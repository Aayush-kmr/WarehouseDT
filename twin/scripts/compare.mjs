// npm run compare [-- <ref> [tier]]: the look before and after a change, same tier. Before: shots/<tier>/*.png as committed
// at <ref> (default HEAD), or in <ref>/shots when it is a folder (another checkout: phone shots aren't committed); after: the working tree (npm run shots, TIER=phone for the phone tier). Prints the mean and the
// 99.9th percentile per-channel difference (0..255) for every shot, writes shots/compare/<tier>/diff.json, and a side by
// side (before | after | difference x8, each halved) for every shot that changed visibly.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { ROOT, SHOTS_DIR } from './lib.mjs';

const [ref = 'HEAD', tier = 'phone'] = process.argv.slice(2);
const dir = tier === 'phone' ? join(SHOTS_DIR, 'phone') : SHOTS_DIR;
const gitDir = tier === 'phone' ? 'twin/shots/phone' : 'twin/shots';
const out = join(SHOTS_DIR, 'compare', tier);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
/** Visible: mean over 0.25 levels, or 0.1% of the pixels off by more than 24 levels. */
const VISIBLE = { mean: 0.25, p999: 24 };

/** Box-filter a PNG to half size. */
function half(png) {
  const w = png.width >> 1;
  const h = png.height >> 1;
  const o = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 4; c++) {
        let s = 0;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s += png.data[((y * 2 + dy) * png.width + x * 2 + dx) * 4 + c];
        o.data[(y * w + x) * 4 + c] = s >> 2;
      }
  return o;
}

const results = {};
for (const file of readdirSync(dir).filter((f) => f.endsWith('.png')).sort()) {
  const name = file.slice(0, -4);
  let before;
  try {
    const local = join(ref, 'shots', tier === 'phone' ? 'phone' : '', file);
    before = PNG.sync.read(existsSync(local) ? readFileSync(local) : execFileSync('git', ['show', `${ref}:${gitDir}/${file}`], { cwd: ROOT, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    console.log(`${name}: new`);
    continue;
  }
  const after = PNG.sync.read(readFileSync(join(dir, file)));
  const hist = new Uint32Array(256);
  let sum = 0;
  for (let i = 0; i < before.data.length; i += 4)
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(before.data[i + c] - after.data[i + c]);
      hist[d]++;
      sum += d;
    }
  const n = (before.data.length / 4) * 3;
  let acc = 0;
  let p999 = 0;
  for (let d = 255; d >= 0; d--) {
    acc += hist[d];
    if (acc > n * 0.001) {
      p999 = d;
      break;
    }
  }
  const mean = Math.round((sum / n) * 100) / 100;
  const visible = mean > VISIBLE.mean || p999 > VISIBLE.p999;
  results[name] = { mean, p999, visible };
  console.log(`${name.padEnd(24)} mean ${String(mean).padStart(5)}  p99.9 ${String(p999).padStart(3)}${visible ? '  visible' : ''}`);
  if (!visible) continue;
  const a = half(before);
  const b = half(after);
  const gap = 12;
  const o = new PNG({ width: a.width * 3 + gap * 2, height: a.height });
  o.data.fill(255);
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      a.data.copy(o.data, (y * o.width + x) * 4, i, i + 4);
      b.data.copy(o.data, (y * o.width + x + a.width + gap) * 4, i, i + 4);
      const j = (y * o.width + x + (a.width + gap) * 2) * 4;
      for (let c = 0; c < 3; c++) o.data[j + c] = Math.min(255, Math.abs(a.data[i + c] - b.data[i + c]) * 8);
      o.data[j + 3] = 255;
    }
  writeFileSync(join(out, file), PNG.sync.write(o));
}
writeFileSync(join(out, 'diff.json'), JSON.stringify({ ref, tier, visible: VISIBLE, shots: results }, null, 2) + '\n');
