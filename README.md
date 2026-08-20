# Particle Physics Event Display

A three.js-based particle physics event display that loads detector geometry
and event data (JSON or ROOT) and renders it in 3D, architected like CERN/HSF's
[Phoenix](https://github.com/HSF/phoenix) - the web event display used by
ATLAS, CMS, LHCb and FCC.

## Architecture

This is a two-package monorepo (npm workspaces), mirroring Phoenix's own split
between a framework-agnostic core and a UI reference app:

```
packages/
├── phoenix-event-display/   # plain TypeScript core library - three.js scene
│                              management, geometry import, and JSON/ROOT
│                              event data loaders. No UI framework dependency.
└── phoenix-ng/               # Angular workspace (reference app)
    └── projects/
        └── phoenix-app/      # the demo application
```

### `phoenix-event-display`

- `managers/` - `SceneManager`, `RendererManager`, `ControlsManager`
  (OrbitControls), `SelectionManager` (click picking), `ColorManager`
  (default colors per collection type), `ImportManager` (detector geometry),
  `LoadingManager` (async progress), `StateManager` (current event +
  collection visibility), `UrlOptionsManager` (`?file=&type=` deep links).
- `loaders/` - `EventDataLoader` (abstract contract), `PhoenixLoader` (native
  JSON schema), `JSRootEventLoader` (reads `.root` files in-browser via the
  `jsroot` npm package - no backend service).
- `event-display.ts` - the `EventDisplay` facade that wires everything
  together; this is the class a UI layer (Angular here, but any framework
  would work) talks to.

### `phoenix-ng`

`phoenix-app` bootstraps `EventDisplay` on load, loads a real ROOT detector
geometry (see below) and a sample JSON event, and renders them immediately.
`src/app/components/event-display-toolbar/` holds the one UI component
(`EventDisplayToolbar`) - reset/reframe the camera, switch detector geometry
via a dropdown, toggle geometry visibility, load your own `.json`/`.root`
file, or load the bundled real ROOT event-data sample.

## Detector geometry

Two independent geometry pipelines exist:

- **Procedural** (`ImportManager.loadGeometryFromJSON`) - the small
  declarative JSON primitive format described in "Simplifications" below.
  Selectable in the toolbar as "Generic Detector (procedural)".
- **Real ROOT geometry** (`ImportManager.loadGeometryFromRoot`) - reads a
  ROOT file's `TGeoManager` object (the actual detector volume/shape/material
  tree ROOT uses) and converts it to three.js meshes via jsroot's own
  `build()` function from `jsroot/geom` - the same conversion ROOT's web
  geometry viewer uses. This is real, non-procedural detector geometry.

  The bundled files under `packages/phoenix-ng/projects/phoenix-app/public/assets/geometry/pioneer/`
  are the PIONEER experiment's ATAR detector geometry, copied from a
  separately-imported `phoenix-pioneer` repository (`packages/phoenix-pioneer/`,
  its own git checkout). The toolbar's "Detector geometry" dropdown lists all
  8 files (registered in `assets/config/root-geometries.json`) plus the
  procedural option; selecting one replaces whatever geometry is currently
  shown and the camera automatically reframes to fit it, since the files
  range from ~45 to ~76 units across - very different scales than the
  procedural detector's ~600-unit barrel.

  **A non-obvious pitfall this hit**: jsroot does not use the npm `three`
  package - it vendors a full copy of three.js source directly inside its
  own package (`node_modules/jsroot/modules/three.mjs`, a different revision
  than ours). Feeding jsroot's `build()` output directly into our own
  `THREE.Scene` crashed the renderer (`matrixWorld.determinantAffine is not
  a function`) because the two are entirely separate class hierarchies, even
  at matching version numbers. The fix, in
  `ImportManager.cloneIntoOwnThree()`: walk jsroot's output tree and rebuild
  an equivalent tree using our own three.js classes, copying only plain data
  (buffer attribute arrays, material color/opacity, local transform) across
  the boundary - never passing a jsroot-constructed object into our renderer.

## Event data formats

**JSON** (`PhoenixLoader`) uses Phoenix's own nested schema, confirmed against
a real upstream sample (`HSF/phoenix` `assets/files/event_data/atlas.json`):

```json
{ "<run>/<event>": { "<ObjectType>": { "<CollectionName>": [ { "...": "..." } ] } } }
```

This skeleton implements the `Tracks` (`pos: [x,y,z][]`) and `Hits`
(`pos: [x,y,z]`) object types.

**ROOT** (`JSRootEventLoader`) reads a real ROOT file client-side via
`jsroot`. The bundled sample (`assets/files/root/tracks_hits.root`, fetched
from upstream Phoenix) turned out to store its data not as a `TTree`, but as
two `TList` objects at the file's root - `tracks` (a list of `TEveTrack`
objects) and `hits` (a list of `TEvePointSet` objects), each carrying a flat
`fP` array of `[x,y,z]` coordinates and a point count `fN`. The loader reads
exactly that structure. It has no fixed run/event numbering, so the whole
file is treated as one event snapshot.

## ROOT data pipeline

Both kinds of `.root` files this app reads - detector geometry and event
data - go through the same four stages, even though what's actually being
parsed/converted differs:

1. **Fetch** - raw bytes over HTTP (or from a browser file picker), via
   `fetch()`/`arrayBuffer()` in `EventDisplayService`.
2. **Parse** (`jsroot/io`'s `openFile()`/`readObject()`) - deserializes
   ROOT's binary format into plain JS objects. One `readObject()` call
   returns an object's *entire* nested structure at once:
   - Geometry: a `TGeoManager`'s full placement tree -
     `fMasterVolume` (`TGeoVolume`) -> `fNodes` (`TObjArray`) ->
     `TGeoNodeMatrix` entries, each carrying an `fMatrix`
     (`TGeoHMatrix`, holding `fTranslation`/`fRotationMatrix` - *where* a
     shape sits) and an `fVolume.fShape` (a `TGeoShape`, e.g.
     `TGeoCompositeShape` - *what* the shape actually is).
   - Event data: two flat `TList`s, `tracks` and `hits`, of
     `TEveTrack`/`TEvePointSet` objects. Each is just an `fN` point count
     plus a flat `fP` coordinate array (`[x0,y0,z0, x1,y1,z1, ...]`) - no
     transform, no shape, no hierarchy.
3. **Convert to three.js**:
   - Geometry: `jsroot/geom`'s `build()` tessellates each `TGeoShape` into
     a triangle mesh and converts each node's `fMatrix` into a three.js
     `position`/`quaternion`. Since jsroot vendors its own three.js
     internally, `ImportManager.cloneIntoOwnThree()` then rebuilds that
     whole tree a *second* time using this app's own three.js classes (see
     "Detector geometry" above for why).
   - Event data: `JSRootEventLoader.flatPointsToVector3()` decodes each
     object's `fP`/`fN` into `Vector3[]`; tracks become `TubeGeometry`
     meshes (`buildTrack()`), while all hit points across every
     `TEvePointSet` get batched into one shared `THREE.Points` cloud
     (`buildPointCloud()`) rather than one mesh per point, since a real hit
     collection can carry hundreds of thousands of points.
4. **Scene assembly** - both land in the same `THREE.Scene`, under separate
   top-level `Geometries`/`EventData` groups (`SceneManager`), and
   `EventDisplay`'s camera-framing step refits the camera to whatever's
   currently loaded across both groups after every load - without this,
   freshly-loaded data at a different scale/position than the current
   camera view would be added to the scene correctly but never actually
   appear on screen.

Everything else present in a real file but never read by this pipeline -
ROOT/`TObject`-inherited bookkeeping (`fUniqueID`, `fBits`), navigation and
validation metadata (`fNumber`, `fNovlp`, `fOverlaps`), display hints
(`fMarkerColor`, `fLineColor`), and free-text metadata (`fName`, `fTitle`,
which for a real physics file can encode things like particle momentum) -
gets fully deserialized by jsroot off disk regardless, since there's no way
to selectively parse only "the interesting fields" out of ROOT's binary
format, but is simply never touched by any line of this app's code.

Real numbers, from the bundled files: `assets/geometry/pioneer/default-lyso.root`'s
`TGeoManager` produces 983 meshes / 198,996 vertices across its `mother`
volume's node tree; `assets/files/root/tracks_hits.root`'s two `TList`s
produce 143 track meshes and one ~168k-point hit cloud.

## Running it

```bash
npm install
npm run dev
```

`npm run dev` serves the Angular app directly from the repo root (it proxies
to `phoenix-ng`'s `ng serve`) - no separate library build step, since
`phoenix-app` consumes `phoenix-event-display` via a TS path mapping straight
to its `src/`, not a built `dist/`. `npm test` runs the core library's Jest
suite; `npm run build` produces the production Angular bundle.

Then open http://localhost:4200 - the real PIONEER "Base" ROOT detector
geometry and three sample tracks/hits render immediately. Use the "Detector
geometry" dropdown to switch between the 8 bundled real ROOT geometry files
(or the procedural generic detector); the camera reframes automatically.
Click "Load ROOT demo" to additionally load the bundled ROOT *event* file
(143 tracks, ~168k hit points) on top of whichever geometry is shown.

## Simplifications vs. upstream Phoenix

This is a first-pass skeleton, deliberately right-sized rather than a full
port. Every deviation below is intentional:

- **No Yarn/Lerna** - plain npm workspaces instead.
- **Managers not implemented**: `ui-manager`, `session-manager`,
  `effects-manager` (post-processing), `export-manager`, VR/XR support,
  custom fonts. `import-manager` only supports a small declarative JSON
  geometry format (cylinder/ring primitives), not GLTF/OBJ/GDML - no real
  detector CAD assets are bundled.
- **Only two event data loaders**: `PhoenixLoader` (JSON) and
  `JSRootEventLoader` (ROOT). Experiment-specific formats (JiveXML, CMS,
  EDM4hep, PhysLite, TrackML) are not implemented.
- **Track rendering**: uses `THREE.TubeGeometry` along a `CatmullRomCurve3`
  instead of Phoenix's custom fat-line `BufferGeometry` + shader mesh.
  Visually similar (a thick, colored track), far simpler, no custom shader.
- **Hit rendering**: small hand-written JSON hits render as individual
  sphere meshes; large ROOT hit collections render as a single batched
  `THREE.Points` cloud (individual meshes would be far too many draw calls
  for ~168k points).
- **UI component catalog**: only one real component, `EventDisplayToolbar`
  (reset camera, toggle geometry, load a file), living directly in
  `phoenix-app` rather than a separate library. Upstream Phoenix's actual UI
  component catalog is much larger (collection info panels, PDG lookup, VR
  entry point, etc.) and does warrant its own library package there.
- **No debug GUI panel** (e.g. `dat.gui`/`lil-gui` for tweaking wireframe/
  colors live) - a natural follow-up, not included here.
- **Angular version**: uses Angular 20 (the latest version compatible with
  the available Node.js version) rather than whatever version real Phoenix
  currently targets, and follows Angular 20's standalone-component /
  `public/` asset-folder conventions rather than the older NgModule /
  `src/assets/` layout Phoenix itself still uses.
- **ROOT geometry bundle size**: the 8 PIONEER `.root` geometry files add
  ~6.6MB to the repo/bundle. Real Phoenix instead loads geometry from a
  configurable URL rather than bundling files directly; that's a reasonable
  follow-up if this needs to scale beyond a fixed demo set.
