// npm run verify: typecheck, build, check:contracts, shots; exits non-zero on any failure or budget breach.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, SHOTS_DIR } from './lib.mjs';

const BUDGET = { drawCalls: 200, triangles: 1_200_000, distBytes: 40 * 1024 * 1024, shotMs: 10_000 };
const run = (cmd) => {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
};

run('npx tsc --noEmit');
run('npx vite build');
run('node scripts/check-contracts.mjs');
run('node scripts/shots.mjs');

const s = JSON.parse(readFileSync(join(SHOTS_DIR, 'stats.json'), 'utf8'));
const fails = [];
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) fails.push(msg);
};
check(s.overviewIdle.drawCalls <= BUDGET.drawCalls, `draw calls (overview, idle) ${s.overviewIdle.drawCalls} <= ${BUDGET.drawCalls}`);
check(s.maxTriangles <= BUDGET.triangles, `triangles (max over shots) ${s.maxTriangles} <= ${BUDGET.triangles}`);
check(s.distBytes <= BUDGET.distBytes, `dist/ ${(s.distBytes / 1e6).toFixed(1)} MB <= 40 MB`);
const slow = s.shots.filter((x) => x.renderMs >= BUDGET.shotMs);
check(slow.length === 0, `every shot renders under 10 s (max ${Math.max(...s.shots.map((x) => x.renderMs))} ms)`);
check(s.shots.length === 20, `20 shots (${s.shots.length})`);
for (const [aspect, ok] of Object.entries(s.frameFits)) check(ok, `frameFits at ${aspect}`);
check(s.errors.length === 0, `no page errors (${s.errors.length})`);

if (fails.length) {
  console.error(`\nverify failed: ${fails.length} problem(s)`);
  process.exit(1);
}
console.log('\nverify passed');
