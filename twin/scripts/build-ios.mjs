// npm run build:ios: copy dist/ into the app bundle folder ios/HomeDT/Resources/twin/ (served as
// homedt://twin/ by the app). Keeps the folder's tracked .gitkeep. Run after npm run build.
import { cpSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIST, ROOT } from './lib.mjs';

const dest = join(ROOT, '../ios/HomeDT/Resources/twin');
if (!existsSync(DIST)) throw new Error('dist/ missing: run npm run build first');
for (const name of existsSync(dest) ? readdirSync(dest) : []) if (name !== '.gitkeep') rmSync(join(dest, name), { recursive: true });
cpSync(DIST, dest, { recursive: true });
console.log(`copied dist/ -> ${dest}`);
