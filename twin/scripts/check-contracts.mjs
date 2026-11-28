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

process.exit(failed ? 1 : 0);
