# twin

three.js 3D twin of the warehouse: a Blender-built mesh scene lit like a product render, with the four real cars and a cozy man cave. Runs standalone in a browser (with a mock control panel) or inside the iOS app's `WKWebView`, served from the app bundle at `homedt://twin/`.

```bash
npm install && npx playwright install chromium
npm run dev              # browser at http://localhost:5173, mock panel bottom left
npm run build            # typecheck + build the dist/ folder (index.html + assets, all local)
npm run build:ios        # build, then copy dist/ into ios/HomeDT/Resources/twin/
npm run check:contracts  # validate contracts/*.json
npm run model            # rebuild public/models/warehouse.glb with Blender (about 1.5 min)
npm run test             # bridge 1.2, anchors, framing and gesture tests -> shots/tests.json
npm run shots            # the Round 2 shots at 1206x2622 + shots/stats.json
npm run record [-- clip] # WebM clips into shots/motion/
npm run verify           # typecheck, build, contracts, tests, shots; fails on any budget breach
```

- **Model:** `model/build_warehouse.py` rebuilds the scene from `contracts/layout.json` and `devices.json` (Blender 5.x), bakes AO and a soft base light, and calls `model/compress.mjs` (meshopt + KTX2). It also adds the cozy props (cushions, throw, pouf, plants, string lights, lamp, books, print) with three vertex-colored materials. Node and material conventions are in the script header.
- **Cars:** `twin/cars/<model>.glb` are bundled by Vite and loaded with the meshopt and KTX2 decoders (the basis transcoder ships in `assets/`). Each car is parked nose out (facing the garage door), flattened to one mesh per material, keeps its own paint, and gets a low-poly proxy that only draws into shadow maps and the floor reflection. Lamps use the files' `userData.emissive`; `CarRig.setLights(head, tail)` and `blink('welcome' | 'hazard')`.
- **Camera:** `src/camera.ts`. A lens-shifted camera puts the principal point in the middle of the visible band (`viewport` insets), so fits, presets and fly-tos land between the status bar and the sheet. The building fills its tighter axis exactly with a 4% margin. Insets ease on the sheet spring; flights use 0.9 s cubic-bezier(0.32, 0.72, 0, 1) and return in 0.7 s; `top` is a 1 degree lens straight down (orthographic within 0.4%). Gestures: drag pans, pinch zooms, two-finger twist turns, two-finger vertical drag tilts (20 to 70 degrees), double tap frames a zone.
- **Looks:** `src/look.ts` cross-fades the tab emphasis (design.md 5.2) and patches lit materials so non-emissive light can be desaturated and darkened (Glow, selection dim). `src/render.ts` adds the post look (offline desaturation, Climate heat shimmer) and the Reduce Motion dissolve. Device behavior per action is in `src/scene/devices.ts`.
- **App link:** all communication goes through `src/bridge.ts` (`contracts/bridge-protocol.md`, v1.2). `shown` is sent after the first presented frame with the warehouse and all cars. In the browser, tapping a device toggles it; in the app, a tap opens the native control card.
- **Debug:** `window.__twin.debug` (stats, frameFit, cameraState, anchors, setState, camera, select, viewport, tab, step, settle, and more). All animations run on one clock, so shots and clips are deterministic. Add `?shots` to the URL to hide the panel and labels and start with time paused.
- **Headless renders** use Playwright's Chromium. Clips are encoded in the page with WebCodecs, so no ffmpeg is needed.
