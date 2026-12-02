// npm run verify: typecheck, build, check:contracts, people (brain and path) tests, bridge tests, WebKit textures, shots (both tiers), perf; exits non-zero on any failure
// or budget breach.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, SHOTS_DIR } from './lib.mjs';
import { SHOTS } from './shots.mjs';

const BUDGET = { drawCalls: 185, triangles: 1_200_000, distBytes: 40 * 1024 * 1024, shotMs: 10_000, fill: 0.8 };
/** Phone tier: every shot, full frame including post (Round 5: 121 draw calls at most, 57 programs). */
const PHONE_BUDGET = { drawCalls: 125, triangles: 400_000, programs: 60 };
const run = (cmd) => {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
};

run('npx tsc --noEmit');
run('npx vite build');
run('node scripts/check-contracts.mjs');
run('node scripts/people-test.mjs');
run('node scripts/test.mjs');
run('node scripts/webkit.mjs');
run('node scripts/shots.mjs');
run('TIER=phone node scripts/shots.mjs');
run('node scripts/perf.mjs');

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

const ph = JSON.parse(readFileSync(join(SHOTS_DIR, 'phone', 'stats.json'), 'utf8'));
check(ph.maxDrawCalls <= PHONE_BUDGET.drawCalls, `phone tier draw calls (max over shots) ${ph.maxDrawCalls} <= ${PHONE_BUDGET.drawCalls}`);
check(ph.maxTriangles <= PHONE_BUDGET.triangles, `phone tier triangles (max over shots) ${ph.maxTriangles} <= ${PHONE_BUDGET.triangles}`);
check(ph.party?.maxDrawCalls <= PHONE_BUDGET.drawCalls && ph.party?.overview?.running, `phone tier draw calls with the party egg ${ph.party?.maxDrawCalls} <= ${PHONE_BUDGET.drawCalls}`);
check(ph.overviewIdle.programs <= PHONE_BUDGET.programs, `phone tier shader programs ${ph.overviewIdle.programs} <= ${PHONE_BUDGET.programs}`);
check(ph.errors.length === 0, `phone tier: no page errors (${ph.errors.length})`);
const perf = JSON.parse(readFileSync(join(SHOTS_DIR, 'perf.json'), 'utf8'));
for (const [tier, t] of Object.entries(perf.tiers)) {
  check(t.onDemand.idle.frames === 0 && t.onDemand.idle.draws === 0, `${tier} tier draws nothing while idle (${t.onDemand.idle.frames} frames in 3 s)`);
  check(t.onDemand.change.frames > 0 && t.onDemand.settled.frames === 0, `${tier} tier draws for a state change, then sleeps (${t.onDemand.change.frames} frames, then ${t.onDemand.settled.frames})`);
}
for (const [name, r] of Object.entries(perf.tiers.phone.scenarios)) {
  const full = perf.tiers.full.scenarios[name];
  check(r.ms <= full.ms * 0.6, `phone tier ${name} costs ${r.ms} ms vs ${full.ms} ms full (headless, <= 60%)`);
}

if (fails.length) {
  console.error(`\nverify failed: ${fails.length} problem(s)`);
  process.exit(1);
}
console.log('\nverify passed');
