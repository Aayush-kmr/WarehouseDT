// Validates contracts/*.json against contracts/schema. Run: npm run check:contracts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../contracts');
const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const ajv = new Ajv2020({ allErrors: true });

let failed = false;
for (const [file, schema] of [
  ['layout.json', 'schema/layout.schema.json'],
  ['devices.json', 'schema/devices.schema.json'],
  ['people.json', 'schema/people.schema.json'],
]) {
  const validate = ajv.compile(read(schema));
  if (validate(read(file))) {
    console.log(`ok   ${file}`);
  } else {
    failed = true;
    console.error(`FAIL ${file}`, validate.errors);
  }
}

// Cross-checks the schemas cannot express.
const layout = read('layout.json');
const devices = read('devices.json').devices;
const zoneIds = new Set(layout.zones.map((z) => z.id));
const ids = new Set();
const overrides = read('devices.dev.json').overrides;
for (const d of devices) {
  if (ids.has(d.id)) (failed = true), console.error(`FAIL duplicate device id ${d.id}`);
  ids.add(d.id);
  if (d.zone && !zoneIds.has(d.zone)) (failed = true), console.error(`FAIL ${d.id}: unknown zone ${d.zone}`);
  const [x, , z] = d.position;
  const { width, length } = layout.building;
  if (x < 0 || x > width || z < 0 || z > length) (failed = true), console.error(`FAIL ${d.id}: outside the building`);
}
for (const k of Object.keys(overrides)) {
  if (!ids.has(k)) (failed = true), console.error(`FAIL devices.dev.json: unknown device ${k}`);
}


// people.json: unique ids, spots inside the building, activities name known people and spots.
const people = read('people.json');
const fail = (msg) => ((failed = true), console.error(`FAIL people.json: ${msg}`));
const spotIds = new Set();
for (const s of people.spots) {
  if (spotIds.has(s.id)) fail(`duplicate spot ${s.id}`);
  spotIds.add(s.id);
  const [x, z] = s.position;
  if (x < 0 || x > layout.building.width || z < 0 || z > layout.building.length) fail(`spot ${s.id} outside the building`);
}
const personIds = new Set();
for (const p of people.people) {
  if (personIds.has(p.id)) fail(`duplicate person ${p.id}`);
  personIds.add(p.id);
  if (!spotIds.has(p.home_spot)) fail(`${p.id}: unknown home spot ${p.home_spot}`);
}
const activityIds = new Set();
const NEEDS = new Set(['ps5 on', 'tv on', 'party mood', 'late night']);
for (const a of people.activities) {
  if (activityIds.has(a.id)) fail(`duplicate activity ${a.id}`);
  activityIds.add(a.id);
  for (const w of a.who) if (!personIds.has(w)) fail(`${a.id}: unknown person ${w}`);
  for (const s of a.spots) if (!spotIds.has(s)) fail(`${a.id}: unknown spot ${s}`);
  if (a.needs && !NEEDS.has(a.needs)) fail(`${a.id}: the twin does not know the condition "${a.needs}"`);
}
if (!failed) console.log(`ok   people.json cross-checks (${personIds.size} people, ${spotIds.size} spots, ${activityIds.size} activities)`);

process.exit(failed ? 1 : 0);
