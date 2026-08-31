# Handoff — Particle Physics Event Display

Written for the next Claude session picking this up cold. You're about to
connect this repo to `PIONEER-Experiment/main` (the real physics
collaboration's GitHub) and build on its actual data structures — read the
"Connecting to the real PIONEER project" section first; it's the load-bearing
part of this handoff, not the general orientation below it.

## What this is

A three.js-based particle-physics event display, architected like CERN/HSF's
[Phoenix](https://github.com/HSF/phoenix), that loads ROOT/JSON detector
geometry and event data and renders it in 3D. Full architecture, the ROOT
parsing pipeline, and design tradeoffs are documented in `README.md` — read
that too, this file is deliberately not a duplicate of it.

npm workspaces monorepo:
```
packages/
├── phoenix-event-display/   # framework-agnostic core: scene management,
│                              geometry import, JSON/ROOT event loaders
├── phoenix-ng/               # Angular reference app (projects/phoenix-app)
└── phoenix-pioneer/           # separately-imported nested git repo - the
                                 SOURCE of the currently-bundled PIONEER ROOT
                                 geometry files (see below). Its own .git;
                                 never `git add` it from the parent repo.
```
Run with `npm install && npm run dev`, open http://localhost:4200.

## Connecting to the real PIONEER project

Two files sit **untracked, at the repo root**, not part of any commit:

- `main.zip` (38MB) — unpacks to the actual `PIONEER-Experiment/main`
  GitHub repo (confirmed via its `.gitmodules` and README). It's a C++/
  Geant4/ROOT simulation-and-analysis framework (CMake-based) with 7 git
  submodules: `shared`, `MonteCarlo`, `DetResponse`, `Reco`, `geometry`,
  `analyser`, `reco_testbeam` (each its own repo under the `PIONEER-Experiment`
  GitHub org). Contact for the real project: Patrick Schwendimann
  (schwenpa@uw.edu), per the bundled README.
- `simulation output.zip` (31MB) — real simulation output, 6 files:
  - `baseline_geometry.root` — **same `TGeoManager` format** as the 8 files
    already bundled under `assets/geometry/pioneer/` (confirmed via
    `openFile()`/`fKeys` — `{name:'PIONEER', class:'TGeoManager'}`, same
    shape as `base.root` etc.). This one should load through the existing
    `ImportManager.loadGeometryFromRoot()` path with no code changes.
  - `baseline_geometry.json` / `.gdml` / `_raw.gdml` — the **same geometry**,
    in three other formats. The `.json` is PIONEER's own native
    geometry-builder config schema (`mother`/`target` with fields like
    `nLayers`, `stripWidth`, `stripMaterial` — a real detector-design
    description), **not** this app's own `DetectorGeometryDescription`
    schema (`ImportManager.loadGeometryFromJSON()`'s cylinder/ring
    primitives) — don't assume compatibility there. `.gdml` is Geant4's
    native XML geometry format; nothing in this app reads GDML today.
  - `michel_sim.root` / `pienu_sim.root` (14MB each) — **real simulated
    physics events** (Michel decay / πeν decay — actual PIONEER physics
    channels). **This is the critical finding**: their one data key is
    ```
    { name: 'sim', class: 'ROOT::RNTuple', cycle: 1 }
    ```
    not a `TList` of `TEveTrack`/`TEvePointSet` like the toy demo file
    (`assets/files/root/tracks_hits.root`) this app was actually built and
    tested against. **`JSRootEventLoader` cannot read these files** — it
    hardcodes `readObject('tracks;1')`/`readObject('hits;1')` and reads
    `.arr`/`fN`/`fP` off the result, none of which exist on an `RNTuple`
    object. Confirmed: `readObject('sim;1')` on `michel_sim.root` returns
    only a small header descriptor (`fSeekHeader`/`fSeekFooter`/byte
    offsets) — **not** the actual entry data. Reading real entries needs a
    different, lower-level jsroot API: `node_modules/jsroot/modules/rntuple.mjs`
    exports `rntupleProcess`/`tupleHierarchy`/`readHeaderFooter`/`RBufferReader`
    (jsroot 7.11.1, confirmed present) — no simple synchronous "give me the
    array" call exists for RNTuple the way `TList.arr` does for the old
    format. **Building real RNTuple support is unstarted, nontrivial work** —
    likely the actual point of the next session. `PIGeoHeader`/`PIMCRunHeader`/
    `PIDetectorHeader<...>` keys also present in these files are
    PIONEER-specific classes this app has never encountered before either.

**Before doing anything else with these zips**: they're both untracked and
uncommitted (`git status` will show them, along with `phoenix-pioneer/`).
Combined ~70MB is large for a plain git repo — decide deliberately (ask the
user if unsure) whether to commit them as-is, `.gitignore` them and keep
them as local-only working files, or extract just what's needed (e.g. just
`baseline_geometry.root`) into `assets/`. Don't `git add -A` blindly here.

## The ROOT pipeline you'll be extending

Fully documented with real traced examples in `README.md`'s "ROOT data
pipeline" section and — in much more exhaustive, line-by-line, "print the
file and highlight what maps to what code" detail — earlier in this
session's own transcript, if you need it. Short version: `openFile()`/
`readObject()` (jsroot) deserialize the binary format; geometry goes through
`build()` (jsroot/geom) + `ImportManager.cloneIntoOwnThree()`
(`packages/phoenix-event-display/src/managers/import-manager.ts`); event
data goes through `JSRootEventLoader`
(`packages/phoenix-event-display/src/loaders/jsroot-event-loader.ts`), which
is the file you'll most likely need to extend or replace to add RNTuple
support.

## Known non-obvious gotchas (already solved, don't re-discover)

- **jsroot vendors its own private three.js copy**, separate from the npm
  `three` package — feeding jsroot's `build()` output directly into this
  app's `THREE.Scene` crashes (`matrixWorld.determinantAffine is not a
  function`). Fixed via `ImportManager.cloneIntoOwnThree()` — always route
  new jsroot-derived Object3D trees through something equivalent, never pass
  them straight into the renderer.
- **jsroot is ESM-only** (`import.meta`), so Jest can't transform its real
  source — every test touching it uses `jest.mock('jsroot/io', ...)`/
  `jest.mock('jsroot/geom', ...)` instead of the real module. A new RNTuple
  loader's tests will need the same treatment for `jsroot/io` (and possibly
  a manual mock of whatever `rntuple.mjs` exports you end up using).
- **`phoenix-event-display/tsconfig.json` vs `tsconfig.build.json`**: the
  plain `tsconfig.json` (what VSCode auto-uses) covers `src`+`tests` with
  `noEmit`+jest types, for IDE correctness; `tsconfig.build.json` (rootDir/
  outDir) is what `npm run build` actually uses. Keep both in sync if you
  add new source directories.
- **Event data loads must reframe the camera** (`EventDisplay.frameScene()`,
  called at the end of `loadEvent()`) — otherwise newly-loaded data at a
  different scale/position than whatever's currently in view silently fails
  to appear on screen with no error. If you add a new loader, make sure
  whatever facade method you call still routes through `loadEvent()` (or
  calls `frameScene()` itself) rather than manipulating the scene directly.
- **Loading a new event file should clear the previous one first**
  (`EventDisplayService.clearCurrentEvent()`) — event data groups don't
  auto-replace each other, they stack, unless the caller explicitly clears.

## Running / verifying

```bash
npm install
npm run dev                 # serves phoenix-app at localhost:4200
npm test                    # phoenix-event-display's Jest suite (15 tests currently)
npm run build                # production Angular build
```
`cd packages/phoenix-event-display && npx tsc -p tsconfig.json --noEmit` for
a quick IDE-equivalent typecheck.

## Git state as of this handoff

Clean except: `main.zip`, `simulation output.zip` (untracked, see above),
`packages/phoenix-pioneer/` (untracked nested repo, intentionally excluded
from every commit — has its own `.git`, would embed as a broken gitlink if
`git add`ed). Recent commit history (`git log --oneline`) covers, in order:
adding the real ROOT geometry/event pipeline, an IDE tsconfig fix, wiring
ROOT geometry + a toggleable ROOT-demo overlay into the Angular app, merging
a one-component UI library into the main app, root-level npm scripts, and
two README passes documenting the ROOT pipeline.
