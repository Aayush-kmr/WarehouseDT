// Unit tests for the avatars' brain and walking paths (design.md 11.3): bundles src/people/brain.ts and paths.ts
// with esbuild and checks activity choice, overrides, house states, time of day, togetherness, spot
// reservation, timers and routes. Run: npm run test:people (also part of npm run verify).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT, SHOTS_DIR } from './lib.mjs';

const out = join(tmpdir(), `homedt-people-${process.pid}.mjs`);
await build({
  stdin: {
    contents: "export * from './src/people/brain.ts'; export * from './src/people/paths.ts';",
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  logLevel: 'error',
});
const { Brain, PathGraph, segmentHits, obstacles, isLate, pathLength } = await import(out);

const people = JSON.parse(readFileSync(join(ROOT, '../contracts/people.json'), 'utf8'));
const layout = JSON.parse(readFileSync(join(ROOT, '../contracts/layout.json'), 'utf8'));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
};
const here = (id, extra = {}) => ({
  id,
  present: true,
  ghost: false,
  override: null,
  since: null,
  ...extra,
});
const away = (id) => ({
  id,
  present: false,
  ghost: false,
  override: null,
  since: null,
});
const WORLD = { ps5: false, tv: false, party: false, hour: 15 };
const fresh = (seed = 3) => new Brain(people, seed);
const activity = (id) => people.activities.find((a) => a.id === id);

// --- Presence.
{
  const b = fresh();
  b.setWorld(WORLD);
  b.setPresence([away('aayush'), away('sid')]);
  check('nobody here: no plans', b.update(0).length === 0 && !b.plan('aayush') && !b.plan('sid'));
  b.setPresence([here('aayush'), away('sid')]);
  const c = b.update(10);
  const p = b.plan('aayush');
  check('Aayush arrives: one plan', c.length === 1 && c[0].id === 'aayush' && !!p, p && `${p.activity} at ${p.spot}`);
  check('his choice is in his routine', ['coding', 'working', 'chilling'].includes(p.activity));
  check('the plan uses a spot of the activity', activity(p.activity).spots.includes(p.spot));
  check("Sid's home spot stays free while Sid is away", p.spot !== 'workbench_desk');
  b.setPresence([away('aayush'), away('sid')]);
  const gone = b.update(20);
  check('leaving clears the plan', gone.length === 1 && gone[0].plan === undefined && !b.plan('aayush'));
  b.setPresence([here('sid', { ghost: true })]);
  check('ghost mode counts as away', b.update(30).length === 0 && !b.plan('sid'));
  b.setPresence([here('nobody'), here('sid', { override: 'not_an_activity' })]);
  b.update(40);
  check('unknown people and overrides are ignored', !b.plan('nobody') && b.plan('sid')?.forced === null);
}

// --- Routines over many choices.
{
  const seen = { aayush: new Set(), sid: new Set() };
  for (let seed = 1; seed <= 60; seed++) {
    for (const id of ['aayush', 'sid']) {
      const b = fresh(seed);
      b.setWorld(WORLD);
      // Both here (an away person's home spot stays reserved, so Aayush only works at the desk while Sid is in).
      b.setPresence([here('aayush'), here('sid')]);
      for (let t = 0; t < 4000; t += 700) {
        b.update(t);
        seen[id].add(b.plan(id).activity);
      }
    }
  }
  check(
    'Aayush codes, works and chills',
    ['coding', 'working', 'chilling'].every((a) => seen.aayush.has(a)),
    [...seen.aayush].join(', '),
  );
  check('Aayush never fixes cars on his own', !seen.aayush.has('fixing_car'));
  check(
    'Sid fixes cars, sorts parts, is handy and chills',
    ['fixing_car', 'parts_bench', 'being_handy', 'chilling'].every((a) => seen.sid.has(a)),
    [...seen.sid].join(', '),
  );
  check('Sid never codes', !seen.sid.has('coding'));
  check('nobody games while the PS5 is off', !seen.aayush.has('gaming') && !seen.sid.has('gaming'));
}

// --- Timers: 4 to 10 minutes.
{
  const b = fresh(9);
  b.setWorld(WORLD);
  b.setPresence([here('sid')]);
  b.update(0);
  const p0 = b.plan('sid');
  const span = p0.until - p0.since;
  check('an unforced plan lasts 4 to 10 minutes', span >= 240 && span <= 600, `${span.toFixed(0)} s`);
  check('nothing changes before the timer', b.update(p0.until - 1).length === 0);
  b.update(p0.until + 1);
  check('the plan is reconsidered when the timer runs out', b.plan('sid').since === p0.until + 1);
}

// --- The house decides.
const both = (world, extra = {}) => {
  const b = fresh(5);
  b.setWorld({ ...WORLD, ...world });
  b.setPresence([here('aayush', extra.aayush), here('sid', extra.sid)]);
  b.update(0);
  return b;
};
{
  const b = both({ ps5: true, ps5Title: 'Gran Turismo 7' });
  const a = b.plan('aayush');
  const s = b.plan('sid');
  check(
    'PS5 on: both game on the couch',
    a.activity === 'gaming' && s.activity === 'gaming' && a.spot.startsWith('couch') && s.spot.startsWith('couch'),
  );
  check('gaming together: with each other', a.with === 'sid' && s.with === 'aayush');
  check('the game title rides along', a.title === 'Gran Turismo 7');
  check('two people never share a seat', a.spot !== s.spot, `${a.spot}, ${s.spot}`);
  check('gaming holds a controller', a.variant === 'gamepad');
}
{
  const b = both({ tv: true });
  check('TV on, PS5 off: watching TV', b.plan('aayush').activity === 'watching_tv' && b.plan('sid').activity === 'watching_tv');
  const b2 = both({ tv: true, ps5: true });
  check('PS5 wins over the TV', b2.plan('sid').activity === 'gaming');
  const b3 = both({ party: true, ps5: true });
  check('party mood: dancing (over the PS5)', b3.plan('aayush').activity === 'dancing' && b3.plan('sid').activity === 'dancing');
  const b4 = both({ hour: 2, party: true });
  check(
    'after 1 AM: napping on the couch (over the party)',
    b4.plan('aayush').activity === 'sleeping' && b4.plan('sid').activity === 'sleeping',
  );
  check(
    'nappers take different couch spots',
    b4.plan('aayush').spot !== b4.plan('sid').spot && ['couch_left', 'couch_right'].includes(b4.plan('aayush').spot),
  );
  check('late night is 1 to 6 AM', isLate(1) && isLate(5.9) && !isLate(0.9) && !isLate(6) && !isLate(13));
}
{
  const b = both({ ps5: true }, { aayush: { override: 'coding' } });
  check('an override beats the house', b.plan('aayush').activity === 'coding' && b.plan('sid').activity === 'gaming');
  b.update(100000);
  check('an override holds until changed', b.plan('aayush').activity === 'coding');
  b.setPresence([here('aayush'), here('sid')]);
  b.update(100001);
  check('clearing the override hands back to the house', b.plan('aayush').activity === 'gaming');
  b.setWorld({ ...WORLD, ps5: false });
  const ch = b.update(100002);
  check(
    'PS5 off: both pick something else',
    ch.some((c) => c.id === 'aayush') && b.plan('aayush').activity !== 'gaming' && b.plan('sid').activity !== 'gaming',
  );
}

// --- Togetherness and reservations over long runs.
{
  let shared = 0;
  let together = 0;
  let total = 0;
  let violations = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const b = fresh(seed);
    b.setWorld(WORLD);
    b.setPresence([here('aayush'), here('sid')]);
    for (let t = 0; t < 20000; t += 157) {
      b.update(t);
      const a = b.plan('aayush');
      const s = b.plan('sid');
      total++;
      if (a.spot === s.spot && a.variant !== 'watch_work' && s.variant !== 'watch_work') violations++;
      if (a.with) together++;
      if (a.spot === s.spot) shared++;
    }
  }
  check('spot reservation: never the same spot (watching a car job aside)', violations === 0, `${total} moments`);
  check('both here: often together', together / total > 0.15, `${((together / total) * 100).toFixed(0)}% of the time`);
}
{
  const pos = new Map([
    ['aayush', [10.9, 3.7]],
    ['sid', [8.2, 13.6]],
  ]);
  const b = both({});
  check('the garage greeter is whoever is nearest the door', b.nearest(pos, [3.6, 0.6]) === 'aayush');
}

// --- Paths.
{
  const g = new PathGraph(layout, people.spots);
  const cars = layout.parking.map((p) => [
    p.center[0] - p.size[0] / 2,
    p.center[1] - p.size[1] / 2,
    p.center[0] + p.size[0] / 2,
    p.center[1] + p.size[1] / 2,
  ]);
  const raw = obstacles(layout);
  check(
    'every spot has a free approach point',
    people.spots.every((s) => g.free(g.approach.get(s.id))),
  );
  let worst = 0;
  let crossings = 0;
  let pairs = 0;
  for (const a of people.spots)
    for (const b of people.spots) {
      if (a.id === b.id) continue;
      pairs++;
      const r = g.route([...a.position], b.id);
      worst = Math.max(worst, pathLength(r));
      // Every leg except stepping off a seat and onto the next one stays clear of cars and furniture.
      const legs = r.slice(0, -1).map((p, i) => [p, r[i + 1]]);
      const inner = legs.filter(([p, q], i) => g.free(p) && g.free(q));
      for (const [p, q] of inner)
        if (raw.some((o) => segmentHits(p, q, o))) (crossings++, process.env.DEBUG && console.log('furniture', a.id, b.id, p, q));
      for (const [p, q] of legs)
        if (cars.some((o) => segmentHits(p, q, o))) (crossings++, process.env.DEBUG && console.log('car', a.id, b.id, p, q));
    }
  check('routes between all spots go around cars and furniture', crossings === 0, `${pairs} routes`);
  check('routes stay short', worst < 40, `longest ${worst.toFixed(1)} m`);
  const fromDoor = g.route([3.6, 0.6], 'couch_corner');
  check(
    'the door to the couch corner walks around the BMW and the TV wall',
    fromDoor.length >= 3,
    `${fromDoor.length} points, ${pathLength(fromDoor).toFixed(1)} m`,
  );
}

const failed = results.filter((r) => !r.ok);
mkdirSync(SHOTS_DIR, { recursive: true });
writeFileSync(
  join(SHOTS_DIR, 'people-tests.json'),
  JSON.stringify(
    {
      date: new Date().toISOString(),
      passed: results.length - failed.length,
      failed: failed.length,
      results,
    },
    null,
    2,
  ),
);
console.log(`\n${results.length - failed.length}/${results.length} people tests passed`);
process.exit(failed.length ? 1 : 0);
