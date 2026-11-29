// npm run verify: typecheck, build, check:contracts, bridge tests, WebKit textures, shots; exits non-zero on any failure
// or budget breach.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, SHOTS_DIR } from './lib.mjs';
import { SHOTS } from './shots.mjs';

const BUDGET = { drawCalls: 200, triangles: 1_200_000, distBytes: 40 * 1024 * 1024, shotMs: 10_000, fill: 0.8 };
const run = (cmd) => {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
};

run('npx tsc --noEmit');
run('npx vite build');
run('node scripts/check-contracts.mjs');
run('node scripts/test.mjs');
run('node scripts/webkit.mjs');
run('node scripts/shots.mjs');

const s = JSON.parse(readFileSync(join(SHOTS_DIR, 'stats.json'), 'utf8'));
const fails = [];
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) fails.push(msg);
};
check(s.maxDrawCalls <= BUDGET.drawCalls, `draw calls (max over shots, full frame) ${s.maxDrawCalls} <= ${BUDGET.drawCalls}`);
check(s.maxTriangles <= BUDGET.triangles, `triangles (max over shots) ${s.maxTriangles} <= ${BUDGET.triangles}`);
check(s.party?.maxDrawCalls <= BUDGET.drawCalls && s.party?.overview?.running && s.party?.man_cave?.running, `draw calls with the party egg running ${s.party?.maxDrawCalls} <= ${BUDGET.drawCalls}`);
check(s.party?.maxTriangles <= BUDGET.triangles, `triangles with the party egg running ${s.party?.maxTriangles} <= ${BUDGET.triangles}`);
check(s.distBytes <= BUDGET.distBytes, `dist/ ${(s.distBytes / 1e6).toFixed(1)} MB <= 40 MB`);
check(typeof s.shownMs?.median === 'number', `shownMs recorded (${s.shownMs?.median} ms headless)`);
const slow = s.shots.filter((x) => x.renderMs >= BUDGET.shotMs);
check(slow.length === 0, `every shot renders under 10 s (max ${Math.max(...s.shots.map((x) => x.renderMs))} ms)`);
check(s.shots.length === Object.keys(SHOTS).length, `${Object.keys(SHOTS).length} shots (${s.shots.length})`);
for (const [detent, f] of Object.entries(s.framing)) check(f.fits && f.fill >= BUDGET.fill, `framing at ${detent}: fits ${f.fits}, fills ${(f.fill * 100).toFixed(1)}%`);
check(s.errors.length === 0, `no page errors (${s.errors.length})`);

if (fails.length) {
  console.error(`\nverify failed: ${fails.length} problem(s)`);
  process.exit(1);
}
console.log('\nverify passed');
