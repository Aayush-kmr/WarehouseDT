// npm run compare [-- <ref> <name> ...]: side-by-side before/after shots for the perf report. Left: shots/<name>.png as
// committed at <ref> (default HEAD, the full tier the phone used to run), right: shots/phone/<name>.png (npm run shots
// with TIER=phone). Both are halved to 603 x 1311 and written to shots/compare/<name>.png with the mean
// per-channel difference (0..255) of the two halves.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { ROOT, SHOTS_DIR } from './lib.mjs';

const [ref = 'HEAD', ...names] = process.argv.slice(2);
const list = names.length ? names : ['tab-devices', 'preset-parking', 'preset-man_cave', 'tab-glow', 'tab-moods', 'tab-climate', 'egg-party-peak', 'select-light'];
const out = join(SHOTS_DIR, 'compare');
mkdirSync(out, { recursive: true });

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
for (const name of list) {
  const after = join(SHOTS_DIR, 'phone', `${name}.png`);
  if (!existsSync(after)) {
    console.log(`${name}: no shots/phone/${name}.png (TIER=phone npm run shots)`);
    continue;
  }
  const before = execFileSync('git', ['show', `${ref}:twin/shots/${name}.png`], { cwd: ROOT, maxBuffer: 64 << 20 });
  const a = half(PNG.sync.read(before));
  const b = half(PNG.sync.read(readFileSync(after)));
  const gap = 12;
  const o = new PNG({ width: a.width * 2 + gap, height: a.height });
  o.data.fill(255);
  let diff = 0;
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      for (const [img, ox] of [[a, 0], [b, a.width + gap]]) img.data.copy(o.data, (y * o.width + x + ox) * 4, i, i + 4);
      for (let c = 0; c < 3; c++) diff += Math.abs(a.data[i + c] - b.data[i + c]);
    }
  const mean = diff / (a.width * a.height * 3);
  results[name] = Math.round(mean * 100) / 100;
  writeFileSync(join(out, `${name}.png`), PNG.sync.write(o));
  console.log(`${name}: mean difference ${results[name]}`);
}
writeFileSync(join(out, 'diff.json'), JSON.stringify({ ref, left: 'full tier (before)', right: 'phone tier (after)', meanAbsDiff: results }, null, 2) + '\n');
