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
        ├── phoenix-app/            # the demo application
        └── phoenix-ui-components/  # a small Angular UI component library
```

### `phoenix-event-display`

- `managers/three-manager/` - `SceneManager`, `RendererManager`,
  `ControlsManager` (OrbitControls), `SelectionManager` (click picking),
  `ColorManager` (default colors per collection type), `ImportManager`
  (detector geometry).
- `managers/` - `LoadingManager` (async progress), `StateManager` (current
  event + collection visibility), `UrlOptionsManager` (`?file=&type=` deep
  links).
- `loaders/` - `EventDataLoader` (abstract contract), `PhoenixLoader` (native
  JSON schema), `JSRootEventLoader` (reads `.root` files in-browser via the
  `jsroot` npm package - no backend service).
- `event-display.ts` - the `EventDisplay` facade that wires everything
  together; this is the class a UI layer (Angular here, but any framework
  would work) talks to.

### `phoenix-ng`

- `phoenix-app` - bootstraps `EventDisplay` on load, fetches a procedural
  "generic detector" geometry and a sample JSON event, and renders them
  immediately. A toolbar lets you reset the camera, toggle geometry
  visibility, load your own `.json`/`.root` file, or load the bundled real
  ROOT sample.
- `phoenix-ui-components` - an Angular library holding the toolbar component
  (`EventDisplayToolbar`).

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

## Running it

```bash
npm install

# core library
npm run build --workspace=phoenix-event-display
npm test --workspace=phoenix-event-display

# Angular app (phoenix-ui-components must be built first - phoenix-app
# consumes it from dist/ via a TS path mapping)
cd packages/phoenix-ng
npx ng build phoenix-ui-components
npx ng serve phoenix-app
```

Then open http://localhost:4200 - the generic detector (barrel + endcaps +
beam pipe) and three sample tracks/hits render immediately. Click "Load ROOT
demo" to load the real bundled ROOT file (143 tracks, ~168k hit points).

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
  (reset camera, toggle geometry, load a file). Phoenix's actual
  `phoenix-ui-components` has a much larger catalog (collection info panels,
  PDG lookup, VR entry point, etc.).
- **No debug GUI panel** (e.g. `dat.gui`/`lil-gui` for tweaking wireframe/
  colors live) - a natural follow-up, not included here.
- **Angular version**: uses Angular 20 (the latest version compatible with
  the available Node.js version) rather than whatever version real Phoenix
  currently targets, and follows Angular 20's standalone-component /
  `public/` asset-folder conventions rather than the older NgModule /
  `src/assets/` layout Phoenix itself still uses.
# physics-uw
