# twin

three.js 3D twin of the warehouse: a Blender-built mesh scene lit like a product render. Runs standalone in a browser (with a mock control panel) or inside the iOS app's `WKWebView`, served from the app bundle at `homedt://twin/`.

```bash
npm install
npm run dev              # browser at http://localhost:5173, mock panel bottom left
npm run build            # typecheck + build the dist/ folder (index.html + assets, all local)
npm run build:ios        # build, then copy dist/ into ios/HomeDT/Resources/twin/
npm run check:contracts  # validate contracts/*.json
npm run model            # rebuild public/models/warehouse.glb with Blender (about 1 min)
npm run shots            # 20 shots (4 presets x 5 states) at 1179x2556 + shots/stats.json
npm run record [-- clip] # 4-6 s WebM clips into shots/motion/
npm run verify           # typecheck, build, contracts, shots; fails on any budget breach
```

- **Model:** `model/build_warehouse.py` rebuilds the whole scene from `contracts/layout.json` and `devices.json` (Blender 5.x, `brew install --cask blender`), bakes AO and a soft base light, and calls `model/compress.mjs` (meshopt + KTX2). Node names, materials and conventions are documented in the script header.
- **Cars:** `twin/cars/<model>.glb` (twin-cars session) is picked up at build time; bays without one get a placeholder sedan, SUV or coupe from the model. Cars follow glTF convention (meters, Y up, nose toward +Z) and are turned to face the back wall. Lights are driven through the `headlight` and `taillight` materials; `paint` takes the bay color.
- **Runtime:** `src/main.ts` wires it together; `src/scene/` holds the warehouse, garage door, cars, devices, effects and floor reflection; `src/camera.ts` fits presets to any aspect; `src/render.ts` runs bloom, AgX tone mapping, SMAA and adaptive quality.
- **App link:** all communication goes through `src/bridge.ts` (see `contracts/bridge-protocol.md`, v1.1). In the browser, tapping a device toggles it; in the app, a tap opens the native control card.
- **Debug:** `window.__twin.debug` has `stats()`, `frameFits()`, `setTime(s)`, `pause()`, `step(dt)`, `setState(name)` and `camera(preset)`. All animations run on one clock, so shots and clips are deterministic. Add `?shots` to the URL to hide the panel and labels and start with time paused.
- **Headless renders** use Playwright's Chromium (`npx playwright install chromium`). Clips are encoded in the page with WebCodecs, so no ffmpeg is needed.
