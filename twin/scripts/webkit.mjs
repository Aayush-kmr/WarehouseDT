// npm run check:webkit (also part of npm run verify): the twin in WebKit, the app's engine.
//   textures: every texture the scene uses is uploaded through WebKit's WebGL exactly as three.js
//             uploads it, then read back. A near-transparent texel with saturated color fails: that is
//             the speckle bug (WebKit dithers 2D-canvas gradients per channel, and the un-premultiply
//             on upload blows the dither up into red, green and blue dots). Chromium can't show it.
//   shot:     preset-overview rendered in WebKit into shots/webkit/, with no page errors.
// Needs dist/ and `npx playwright install webkit`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHOTS_DIR, launch, openTwin, serveDist, stage } from './lib.mjs';
import { SHOTS } from './shots.mjs';

process.env.TWIN_BROWSER = 'webkit';
const OUT = join(SHOTS_DIR, 'webkit');
const NAMES = ['preset-overview'];

const server = await serveDist();
const browser = await launch().catch((e) => {
  console.error(`${e.message.split('\n')[0]}\nInstall WebKit with: npx playwright install webkit`);
  process.exit(1);
});
const { page, errors } = await openTwin(browser, server.url);

const textures = await page.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  const fb = gl.createFramebuffer();
  const out = [];
  for (const { where, texture: t } of window.__twin.debug.textures()) {
    const img = t.image;
    const kind = t.isDataTexture ? 'data' : t.isCanvasTexture ? 'canvas' : t.isCompressedTexture ? 'compressed' : 'texture';
    const source = img instanceof HTMLCanvasElement ? 'canvas' : img instanceof ImageBitmap ? 'bitmap' : img instanceof HTMLImageElement ? 'image' : img?.data ? 'array' : 'none';
    const row = { where, kind, source, width: img?.width, height: img?.height };
    out.push(row);
    const isArray = img?.data instanceof Uint8Array || img?.data instanceof Uint8ClampedArray;
    if (t.isCompressedTexture || t.isRenderTargetTexture || !img || (img.data && !isArray) || !img.width) {
      row.skipped = true;
      continue;
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, t.premultiplyAlpha);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (isArray) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(img.data.buffer, img.data.byteOffset, img.width * img.height * 4));
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const px = new Uint8Array(img.width * img.height * 4);
    gl.readPixels(0, 0, img.width, img.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.deleteTexture(tex);
    // Speckle texel: faint (alpha 1..16) but strongly colored (channels 96+ apart).
    let speckles = 0;
    const examples = [];
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] === 0 || px[i + 3] > 16) continue;
      if (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]) < 96) continue;
      speckles++;
      if (examples.length < 4) examples.push(Array.from(px.slice(i, i + 4)).join(','));
    }
    Object.assign(row, { speckles, examples });
  }
  return out;
});

let fails = 0;
for (const t of textures.filter((t) => !t.skipped)) {
  if (t.speckles) fails++;
  const what = `${t.speckles} speckle texels${t.examples.length ? `, e.g. ${t.examples.join(' ')}` : ''}`;
  console.log(`${t.speckles ? 'FAIL' : 'ok  '} ${t.where} (${t.kind} from ${t.source}, ${t.width}x${t.height}): ${what}`);
}

mkdirSync(OUT, { recursive: true });
for (const name of NAMES) {
  await stage(page, SHOTS[name]);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log(`webkit/${name}.png`);
}
await browser.close();
await server.close();

if (errors.length) console.log('FAIL page errors:', errors);
writeFileSync(join(OUT, 'textures.json'), JSON.stringify({ date: new Date().toISOString(), textures, errors }, null, 2) + '\n');
const checked = textures.filter((t) => !t.skipped).length;
console.log(`${checked} textures read back in WebKit (${textures.length - checked} compressed ones skipped), ${fails} with speckles; ${errors.length} page errors`);
if (fails || errors.length) process.exit(1);
