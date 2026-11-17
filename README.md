# PIONEER Event Display

A three.js-based 3D event display for the PIONEER experiment: it loads
PIONEER's real detector geometry from ROOT `TGeoManager` files and real
Monte Carlo simulation data from ROOT `RNTuple` files, and renders both
together in the browser. Architected like CERN/HSF's
[Phoenix](https://github.com/HSF/phoenix) — the web event display used by
ATLAS, CMS, LHCb and FCC — but purpose-built for PIONEER rather than a
generic/arbitrary-detector demo.

## Architecture

Two-package monorepo (npm workspaces), mirroring Phoenix's own split between
a framework-agnostic core and a UI reference app:

```
packages/
├── phoenix-event-display/   # plain TypeScript core library - three.js scene
│                              management, ROOT geometry import, and RNTuple
│                              event data loading. No UI framework dependency.
└── phoenix-ng/               # Angular workspace (reference app)
    └── projects/
        └── phoenix-app/      # the PIONEER event display application
```

### `phoenix-event-display`

- `managers/` — `SceneManager`, `RendererManager`, `ControlsManager`
  (freeform WASD fly controls, not orbit), `SelectionManager` (hover/click
  picking), `ColorManager` (default colors per particle species),
  `ImportManager` (real ROOT detector geometry import, ATAR LOD proxy
  construction, geometry-group renaming for visibility toggles),
  `LoadingManager` (async progress), `StateManager` (current event +
  collection visibility), `UrlOptionsManager` (`?file=&type=` deep links).
- `loaders/` — `EventDataLoader` (abstract contract), `RntupleEventLoader`
  (reads PIONEER's real `ROOT::RNTuple` simulation format — tracker/ATAR/calo
  hits, MC-truth info, time-tagged data), `JSRootEventLoader` (a thin probe
  used only to sniff whether an uploaded `.root` file is actually an RNTuple
  before handing it to `RntupleEventLoader`).
- `event-display.ts` — the `EventDisplay` facade that wires everything
  together; this is the class a UI layer (Angular here, but any framework
  would work) talks to.

### `phoenix-ng`

`phoenix-app` bootstraps `EventDisplay` on load, loads the first PIONEER
detector geometry, and — if any bundled simulation files are present —
automatically loads event 0 of the first one (see "Running it" below), so
something real is visible immediately with no user interaction.
`src/app/components/event-display-toolbar/` holds the toolbar
(`EventDisplayToolbar`): reset/reframe the camera, focus the ATAR, switch
detector geometry, toggle geometry group visibility
(AtarDetailed/AtarProxy/TrackerSupport/HaloInstallation/Cabling), pick a
bundled simulation file, browse events within an RNTuple file, scrub/play
back an event chronologically (with an activity-scaled pacing mode for
decay chains that span nanoseconds to microseconds), and load your own
`.root` file. `src/app/components/data-inspector-panel/` shows every raw
field of the currently loaded event.

## Detector geometry

`ImportManager.loadGeometryFromRoot()` reads a ROOT file's `TGeoManager`
object (the actual detector volume/shape/material tree ROOT uses) and
converts it to three.js meshes via jsroot's own `build()` function from
`jsroot/geom` — the same conversion ROOT's web geometry viewer uses. This is
real, non-procedural detector geometry; there is no synthetic/placeholder
geometry format in this app.

The bundled files under
`packages/phoenix-ng/projects/phoenix-app/public/assets/geometry/pioneer/`
are the PIONEER experiment's real detector geometry (ATAR, tracker,
calorimeter, support structures), copied from a separately-imported
`phoenix-pioneer` repository. The toolbar's "Detector geometry" dropdown
lists all 8 files (registered in `assets/config/root-geometries.json`);
selecting one replaces whatever geometry is currently shown and the camera
automatically reframes to fit it.

Within a loaded geometry, several structures are exposed as independently
toggleable groups (`SceneManager.setGeometryVisibility()`, driven by
`ImportManager`'s renaming pass over the ROOT volume tree):

- `AtarDetailed` / `AtarProxy` — LOD pair for the ATAR target, switched
  automatically by camera distance (manual toggling overrides the LOD).
- `TrackerSupport`, `HaloInstallation` — large support/enclosure structures
  that otherwise occlude the ATAR and calorimeter crystals from most camera
  angles; default visible.
- `Cabling` — ~240 cable/conduit meshes forming a dense shell around the
  whole inner detector; pure engineering clutter with no physics meaning,
  default hidden.
- `TrackerLayers`, `CrystalShell` — detector infrastructure (sensors and
  calorimeter crystals); default visible, with a distinct visual treatment
  (muted blue-cyan, slightly transparent) to distinguish them from event
  data particles.

**A non-obvious pitfall this hit**: jsroot does not use the npm `three`
package — it vendors a full copy of three.js source directly inside its own
package (`node_modules/jsroot/modules/three.mjs`, a different revision than
ours). Feeding jsroot's `build()` output directly into our own `THREE.Scene`
crashed the renderer (`matrixWorld.determinantAffine is not a function`)
because the two are entirely separate class hierarchies, even at matching
version numbers. The fix, in `ImportManager.cloneIntoOwnThree()`: walk
jsroot's output tree and rebuild an equivalent tree using our own three.js
classes, copying only plain data (buffer attribute arrays, material
color/opacity, local transform) across the boundary — never passing a
jsroot-constructed object into our renderer.

## Simulation event data

**RNTuple** (`RntupleEventLoader`) reads PIONEER's real Monte Carlo
simulation output — `ROOT::RNTuple` objects written by PIONEER's simulation
framework, via jsroot's lower-level `jsroot/rntuple` + `jsroot/tree` APIs.
Four decay-chain samples are bundled locally (see `.gitignore` — these are
local-only, not committed to the repo) and registered in
`assets/config/root-simulations.json`:

- Michel (π⁺→μ⁺→e⁺ chain)
- Pienu (π⁺→e⁺ direct)
- Pidif (π⁺ decay-in-flight)
- Mudif (μ decay-in-flight)

Each file holds hundreds of real events; `RntupleEventLoader` renders the
`tracker`, `atar`, and `calo` collections as three sibling groups, all with
real time-tagged hits (nanosecond MC-truth timing), enabling the toolbar's
time scrubber/playback and per-species particle counts. Simulation files
carry no detector geometry of their own — selecting one from the toolbar's
"Simulation" dropdown automatically switches to the one PIONEER geometry
file confirmed to match their calorimeter/DTAR volume IDs
(`assets/geometry/pioneer/default-lyso.root`) if it isn't already selected.

Uploading your own `.root` file via "Load event file" is also supported, but
only real RNTuple files are accepted — `EventDisplayService.loadRootFile()`
opens the file, confirms it's an RNTuple via `isRNTupleFile()`, and throws a
clear error for anything else (there is no other/legacy event data format
in this app).

## How the simulation files are generated

The `*_sim.root` files come from PIONEER's `pioneer-workspace` run scripts
(one `<name>.sh` / `<name>.mac` / `<name>.py` triple per sample, plus a shared
`config.mac` and `baseline.py`). Each run is three steps:

1. `geometry-build baseline_geometry.json` — writes the GDML geometry
   (config, SHA1, and the ATAR bounding box are embedded as trailing comments).
2. `G4Pioneer <name>.mac` — Geant4 (`QGSP_BERT_EM4`), producing `<name>_sim.root`.
3. `gaudirun.py <name>.py` — detector response and reconstruction, producing
   `<name>_rec.root` (reco RNTuple) and `<name>_hst*.root` (histograms for truth,
   "realistic", and truth-guided ATAR reco).

This app reads only step 2's raw Geant4 truth. The four bundled samples differ
by a single macro line: Michel is the default run with no decay forcing, Pienu
adds `/decay/pienu_incl`, Pidif `/decay/pilifetimecap 100 ps`, and Mudif
`/decay/mulifetimecap 50 ps`.

Things worth knowing when interpreting what's on screen:

- **Hits only.** `config.mac` saves Init/Decay/Atar/Tracker/Calo/Sipm/Upstream
  (the fields the loader reads); full trajectories (`SaveTrack`, ghost, and
  splitoff output) are off.
- **Beam.** Gaussian, starting at z = −500 mm with 6 mm x/y waist sigmas and
  slope sigmas 0.17/0.07. Momentum defaults live in the C++ source, not the
  macro.
- **Events are unmixed.** Pileup is added downstream (`mix.py`, stream rate
  419580), and the DAQ readout window is −300 to +1684 ns relative to the
  trigger. Raw sim hit times can run far past that (several µs), so the time
  scrubber shows more than a real readout would record.
- **ATAR extent.** The generated GDML reports the ATAR box as
  [−10.6, −10.6, −0.1315] to [10.6, 10.6, 6.7555] mm (center z ≈ 3.31 mm); the
  histogrammer's fiducial cut is the smaller ±8 mm × 1.31–5.34 mm region.
- **Units.** `baseline_geometry.json` detector parameters are in cm, but the
  `mother` world volume is in mm. `geometry-build` also retunes the calorimeter
  `alpha` (40 in the JSON, ≈41.34 in the generated GDML).
- **Radioactivity** is a separate one-decay-per-event Lu-176 stream (tagged
  LYSO crystals, forced 1 ps lifetime) mixed in at 20 MHz — roughly 40 decays
  per readout window — by `ml.py`. None of it is present in the `*_sim.root`
  files shown here.

### Trajectory sample and reconstruction (`michel_track_sim.root`, `*_rec.root`)

The four samples above save hits only. The app also bundles a small
"Michel + trajectories" sample (50 events, about 3.6 MB) with full per-step
Geant4 trajectories (the `track` field, `RVec<PIMCTrack>`). It also bundles
PIONEER's own **reconstruction** output for Michel, Pienu and that sample,
stored next to each sim file as `<name>_rec.root`.

Both are produced in PIONEER's Docker image
(`ghcr.io/pioneer-experiment/pioneer:latest-arm64`). The native macOS build
has `BUILD_DER`/`BUILD_REC` off, so it can't run reconstruction. From a work
directory holding `baseline.py`, `baseline_geometry.json`, `config.mac`,
`config_beam_gaus.mac` and the macros:

```bash
docker run --rm -v "$PIONEERSYS:/simulation" -v "$PWD:/workdir" \
  ghcr.io/pioneer-experiment/pioneer:latest-arm64 -ic \
  'cd /workdir && geometry-build baseline_geometry.json \
     && G4Pioneer michel_track.mac && gaudirun.py michel_track.py'
```

(The image's entrypoint is already `bash`, so pass `-ic '...'`, not `bash -ic`.)

- **`michel_track.mac`:** `/control/verbose 1`, `/output/SaveTrack true`,
  `/output/FileName ./michel_track_sim`, `/control/execute config.mac`,
  `/run/beamOn 50`. `SaveTrack` is PreInit-only, so it must come before
  `config.mac`'s `/run/initialize`.
- **`<name>.py`:** a copy of `pioneer-workspace/test.py` with
  `RunConfiguration("<name>")`. It reads `./<name>_sim.root` and writes
  `<name>_rec.root` (plus `_hst` histograms the app ignores). Don't use
  `all.py`; see below.
- **Run `geometry-build` first.** Reconstruction segfaults (in the
  `PIGaudiTruth` → `PIRECTrackletHit` transformer) on sim files without an
  `AtarHeader`. That header is only written when the GDML comes from
  `geometry-build`. `g4run/`'s old `baseline_geometry.gdml` lacks it.
- **Speed:** the 715 Michel events reconstruct in about 5 s.

**`PIMCTrack`** is one record per Geant4 track. Its scalars are `pdgid,
trackID, parentID, parentProcess, pre_x/y/z, pre_time`, and its per-step
vectors are `processID, volume, radlen, edep, post_x/y/z, post_px/py/pz,
postTime` (mm/ns/MeV). The file's `MCRunHeader` maps process IDs to names
(e.g. 1091 → Transportation, 2002 → hIoni).

Observation, not a fix: the workspace's `all.py` appears out of sync with
`baseline.py` (it calls `schedule_full_baseline(cfg)` without the required
`classes` argument and indexes an output named `"Histogrammer"` that no longer
exists), so `all.sh` would likely fail as written.

## ROOT data pipeline

Both kinds of `.root` files this app reads — detector geometry and
simulation event data — go through the same four stages, even though what's
actually being parsed/converted differs:

1. **Fetch** — raw bytes over HTTP (or from a browser file picker), via
   `fetch()`/`arrayBuffer()` in `EventDisplayService`.
2. **Parse** (`jsroot/io`'s `openFile()`/`readObject()`, or `jsroot/rntuple`'s
   `readHeaderFooter()`/`rntupleProcess()` for RNTuple data) — deserializes
   ROOT's binary format into plain JS objects:
   - Geometry: a `TGeoManager`'s full placement tree — `fMasterVolume`
     (`TGeoVolume`) → `fNodes` (`TObjArray`) → `TGeoNodeMatrix` entries,
     each carrying an `fMatrix` (`TGeoHMatrix`, holding
     `fTranslation`/`fRotationMatrix` — *where* a shape sits) and an
     `fVolume.fShape` (a `TGeoShape`, e.g. `TGeoCompositeShape` — *what* the
     shape actually is).
   - Event data: an `RNTuple`'s field tree, read entry-by-entry via a
     `TSelector` — each entry holds `RVec<PIMCTracker>`/`RVec<PIMCAtar>`/
     `PIMCCaloRaw` style structures with real per-hit position, energy
     deposit, PDG ID, and time.
3. **Convert to three.js**:
   - Geometry: `jsroot/geom`'s `build()` tessellates each `TGeoShape` into a
     triangle mesh and converts each node's `fMatrix` into a three.js
     `position`/`quaternion`. Since jsroot vendors its own three.js
     internally, `ImportManager.cloneIntoOwnThree()` then rebuilds that
     whole tree a *second* time using this app's own three.js classes (see
     "Detector geometry" above for why).
   - Event data: `RntupleEventLoader` turns tracker hits into
     `TubeGeometry`-based tracks (`buildTrack()`), and ATAR/calo hits into
     point markers (`buildHit()`), tagging every object's `userData` with
     its real MC time and PDG ID for the scrubber and species legend.
4. **Scene assembly** — both land in the same `THREE.Scene`, under separate
   top-level `Geometries`/`EventData` groups (`SceneManager`), and
   `EventDisplay`'s camera-framing step refits the camera to whatever's
   currently loaded after every load.

## Running it

```bash
npm install
npm run dev
```

`npm run dev` serves the Angular app directly from the repo root (it proxies
to `phoenix-ng`'s `ng serve`) — no separate library build step, since
`phoenix-app` consumes `phoenix-event-display` via a TS path mapping straight
to its `src/`, not a built `dist/`. `npm test` runs the core library's Jest
suite; `npm run build` produces the production Angular bundle.

Then open http://localhost:4200. If the bundled simulation files (see
`.gitignore` — `assets/files/root/simulations/`, not committed; ask a
teammate for them) are present locally, the app loads the matching PIONEER
detector geometry and event 0 of the first simulation automatically.
Otherwise it falls back to showing just the first real ROOT detector
geometry with no event data. Use the "Detector geometry" dropdown to switch
between the 8 bundled real geometry files, and the "Simulation" dropdown to
load any of the four decay-chain samples — the camera reframes automatically
either way.

## Simplifications vs. upstream Phoenix

This is a right-sized, PIONEER-specific skeleton rather than a full port.
Every deviation below is intentional:

- **No Yarn/Lerna** — plain npm workspaces instead.
- **Managers not implemented**: `ui-manager`, `session-manager`,
  `effects-manager` (post-processing), `export-manager`, VR/XR support,
  custom fonts.
- **Only real ROOT geometry/event data** — no GLTF/OBJ, no generic/
  procedural detector format, and no JSON event-data schema. `import-manager`
  only reads real ROOT `TGeoManager` files; `loaders/` only reads real
  RNTuple simulation data. Experiment-specific non-ROOT formats (JiveXML,
  CMS, EDM4hep, PhysLite, TrackML) are not implemented.
- **Track rendering**: uses `THREE.TubeGeometry` along a `CatmullRomCurve3`
  instead of Phoenix's custom fat-line `BufferGeometry` + shader mesh.
  Visually similar (a thick, colored track), far simpler, no custom shader.
- **UI component catalog**: two real components, `EventDisplayToolbar` and
  `DataInspectorPanel`, living directly in `phoenix-app` rather than a
  separate library. Upstream Phoenix's actual UI component catalog is much
  larger (collection info panels, PDG lookup, VR entry point, etc.) and does
  warrant its own library package there.
- **No debug GUI panel** (e.g. `dat.gui`/`lil-gui` for tweaking wireframe/
  colors live) — a natural follow-up, not included here.
- **Angular version**: uses Angular 20 (the latest version compatible with
  the available Node.js version) rather than whatever version real Phoenix
  currently targets, and follows Angular 20's standalone-component /
  `public/` asset-folder conventions rather than the older NgModule /
  `src/assets/` layout Phoenix itself still uses.
- **ROOT geometry bundle size**: the 8 PIONEER `.root` geometry files add
  ~6.6MB to the repo/bundle. Real Phoenix instead loads geometry from a
  configurable URL rather than bundling files directly; that's a reasonable
  follow-up if this needs to scale beyond a fixed detector set.

## Development history

A running log of what changed, why, and the non-obvious facts each change
depended on. Commit messages hold the detail; this keeps the narrative in one
place. Newest entries go at the bottom.

### 2026-09-01: First real-data display
- Loaded real PIONEER ROOT geometry (`TGeoManager` via jsroot `build()`) and
  real RNTuple simulation hits (tracker, ATAR, calo).
- Added time-tagged hits with a play/pause scrubber, a hit-time histogram, a
  species legend, activity-scaled playback, a freecam, simulation/event
  pickers, and the raw-field data inspector.

### 2026-09-14: Detector-specific views
- Added ATAR focus, edep-scaled ATAR hits with a raw/track toggle, and an ATAR
  LOD proxy.
- Added a first attempt at calorimeter crystal light-up, plus DTAR/halo
  rendering from the `upstream` field.
- Fixed camera framing by excluding far-flung calo outliers from the scene
  bounding box.

### 2026-09-15: Scale fix and ATAR viewing
- **Scale fix:** ROOT `TGeoManager` geometry is in **cm**, but all MC hits are
  in **mm**, and jsroot does no unit conversion. The whole geometry tree is
  scaled ×10 once in `ImportManager`. Before that, geometry rendered 10×
  too small.
- Added toggleable support/cabling/tracker/calorimeter groups, per-part focus
  with dim-on-focus, and camera/playback speed sliders. Fixed z-fighting by
  tightening the camera's near/far planes.
- **ATAR views:**
  - the 24 real `atar_sandwich_layer_N` volumes are exposed as
    `AtarLayer0..23`
  - exploded-layer view
  - per-layer highlight slider
  - 2D Z-X/Z-Y/X-Y projection panel
  - beam-axis center line

### 2026-09-30 to 10-01: History cleanup and generation docs
- A commit had accidentally swept in the ~3 GB `geant4-build/` toolchain,
  which blocked pushes. History was rewritten onto a cleaned `develop`, and the
  local toolchain is now gitignored.
- Documented how the `*_sim.root` files are generated.
- Fixed ATAR focus, layer, explode, and center-line state getting out of sync.

### 2026-10-05: Trajectory sample
- Generated `michel_track_sim.root` (50 Michel events with `SaveTrack` on)
  natively. See "Trajectory sample" above for the recipe.
- Verified with jsroot 7.11.1 that `track`, `decay` (including `daughterMom`),
  `init`, `info`, and `MCRunHeader.processes` all read correctly in **one
  sequential pass from entry 0**.
- Avoid seeking with `firstentry` for these nested-collection fields. jsroot's
  `CollectionReaderItem.shift()` mis-reads nested collections after a seek
  when the previous entry's inner collection was empty.

### 2026-10-05: Loader reads MC truth (Phase 1 of the sim-data build)
- `RntupleEventLoader` now reads `init`, `decay`, the full `info`, and, when
  present, `track`. Before this it read only the four hit fields.
- **New `RNTupleTruth` collection** (pure builders in `loaders/truth.ts`):
  - the primary vertex
  - a dashed straight truth path per decaying particle (birth → decay vertex)
  - a vertex marker per decay
  - one momentum arrow per visible daughter (neutrinos get none, since
    they leave no hits)
  - the `info.positronStop` point is reported in the event summary but no
    longer drawn (its glowing wireframe read as a stray star)
- **New `RNTupleTrajectories` collection** (files with `track` only): one line
  per Geant4 track, carrying per-step `stepTimes`. Soft (<1 MeV) e⁻/γ shower
  debris goes in a hidden `SoftSecondaries` subgroup.
- **Particle linking:**
  - Every hit in every detector now carries `userData.trackID`. ATAR hits also
    carry `pxlID`; calo hits carry `edep` and `caloID`.
  - The event group carries a `particles` index: trackID → identity plus an
    origin string like "from μ⁺ decay at 201 ns".
  - The event group also carries a `truth` summary (decoded `info.type` flags,
    the decay chain, the positron stop).
- **`info.type` is a 64-bit `PIEventType` bitmask.** It's decoded via BigInt
  (`helpers/event-type.ts`), since JS bitwise ops are 32-bit and the truth
  bits sit at 48–50.
- **The truth fields are read once per file, sequentially from entry 0**, each
  in its own try/catch. One pass takes ≤11 ms on the 2000-event samples, with
  zero read errors. A failure leaves truth empty but never breaks hit
  rendering.

### 2026-10-05: Calorimeter lights up (Phase 2)
- **Fixed a silent bug: crystal highlighting had never worked.**
  `ImportManager` renames all 311 crystals to `CrystalShell` (for the
  visibility toggle), and that rename ran *before* `buildCrystalIndex()`
  searched for the original `crystal_<n>_<id>` names, so it matched zero
  crystals. The copy number (= `PIMCCalo.caloID`) is now stashed in
  `userData.crystalId` before the rename, and crystals are addressed by mesh
  reference, never by name.
- **Energy is summed per crystal.** `calo` has one entry per (track, crystal),
  about 2 per lit crystal per event.
  - Each lit crystal swaps to its own opaque material, colored on a log heat
    scale (`helpers/heat-color.ts`) from deep red through orange to
    white-hot.
  - The translucent shell no longer writes depth, so lit crystals aren't hidden
    behind their neighbours.
  - Crystals ignite during playback when their first shower arrives.
  - Focusing another detector part dims the shell but not the lit crystals.
- **Bloom post-processing** (`UnrealBloomPass` in `RendererManager`, on by
  default, with a "Glow" toggle) makes the hottest crystals glow.
- **Toolbar legend** "Calo N crystals · total MeV" shows the heat scale's MeV
  range.
- Hovering a lit crystal shows its copy number, energy, and first-hit time.
  Shower centroid markers now scale with energy.
- **Hit time series** (histogram, species legend) now skips the truth overlay
  and trajectories via `userData.excludeFromTimeSeries`, so Phase 1's arrows
  don't inflate hit counts.

### 2026-10-05: Strip-level ATAR view (Phase 3)
- **New ATAR mode "Real strips (48 planes × 100)".** It draws the sensor strips
  the event actually fired, instead of Geant4 step segments. The 24
  "AtarLayer" slabs are sandwich layers; each one holds a front sensor
  (strips along Y, measuring x) and a back sensor (rotated −90°: strips along
  X, measuring y). That makes 48 planes × 100 strips at 0.2 mm pitch.
- **Geometry comes from the generation files, not from jsroot.** jsroot stops
  building at its 1000-node cap, above the 9696-node strip level, and the sim
  file's `GeoHeader`/`AtarHeader` use `unordered_map`, which jsroot can't read.
  The layout constants are in `loaders/objects/atar-strips.ts`:
  - From `pioneer-workspace/baseline_geometry.json`: 100 strips, 0.2 mm wide,
    20 mm long, 0.12 mm thick, ±0.3 mm stagger that flips with layer parity.
  - From `g4run/baseline_geometry.gdml`: layer n at z = 0.288·n mm, sensors
    at ∓0.0695 mm within each layer.
- **`pxlID` is the strip's Geant4 copy number** (`PIAtarSD.cc:62`):
  `100000 + 200·layer + 100·side + strip`, side 0 = front.
- **Validated against real data:** all 175,854 ATAR hits in 200
  `michel_sim.root` events fall inside the strip box their `pxlID` decodes to.
  The formula also reproduces the reference notebook's printed strip centres.
- **Strip rendering:**
  - Steps are merged per strip (summed edep, earliest time; totals ≤1e-3 MeV
    dropped, as in the notebook), colored viridis on a log scale, and they
    light up during playback.
  - Strip planes are parented under their `AtarLayer`, so explode and the
    layer slider apply automatically.
  - The jsroot layer volumes' surfaces are hidden in this mode, since they
    otherwise bury the strips.
  - Hovering a strip shows its layer, side, number, MeV and time.
- **The 2D projection panel** draws true strip rectangles in strip mode.
- **Smaller fixes along the way:**
  - Changing ATAR mode now rebuilds the current event; it used to apply only
    to the next one.
  - Hover/click picking skips hidden objects. Raycasting had been reporting
    the invisible Cabling shell.

### 2026-10-05: Particle linking (Phase 4)
- **Hover shows a particle's identity and provenance**, e.g. "Tracker · e⁺ ·
  201 ns · 37 keV · TID 6 · from μ⁺ decay at 201 ns". This comes from the
  event's truth particle index, with energies in adaptive units. On trajectory
  files it also shows the creator process.
- **Shift+click follows a particle across every detector.** Its tracker,
  ATAR, calo, upstream, truth and trajectory objects stay bright and
  everything else dims; in strip mode, only the strips it fired stay lit. A
  "Following e⁺ · TID 6 ✕" chip (or Esc) stops it. A plain click stays the
  freecam's look-around toggle, which now ignores shift-clicks.
- **Composition:** the ATAR layer slider and particle-follow both dim via the
  same baseline-relative opacity, so applying one used to reset the other.
  `EventDisplay.applyEventDataEmphasis()` is now the single place both are
  decided: an object stays bright only if it passes both filters.
- **Picking fixes:**
  - Event data is checked before detector geometry, so the translucent
    calorimeter no longer steals hover from hits behind it.
  - Tracker/ATAR hits are sub-millimetre tubes, often narrower than a
    pixel, so when the exact ray misses, the nearest event-data object
    within 8 px is picked.
  - The line pick threshold dropped from three's default 1 mm to 0.3 mm.

### 2026-10-05: Event badge, decay chapters, growing trajectories (Phase 5)
- **Event badge:** the toolbar shows each event's decay chain from `decay`,
  e.g. "π⁺ → μ⁺ (8.5 ns) → e⁺ (2043 ns)", plus its decoded `PIEventType`
  flags (e.g. Pidar · Pitar · Mudar · Mutar).
- **Decay chapters:** each decay time is a tick on the scrubber histogram,
  with a jump button ("π⁺ decay", "μ⁺ decay", "All") that sets the cutoff to
  that decay. A chapter shows the mother's whole life, the way the reference
  notebook splits events at decay times.
- **Trajectories grow during playback:** `setEventDataTimeCutoff()` sets each
  trajectory's draw range from its per-step `stepTimes`, instead of popping
  the whole line in at its start time.
- **Overlay toggles:** "Truth", plus "Trajectories" and "All secondaries" (the
  hidden soft e⁻/γ shower tracks) when the file has trajectories. These are
  remembered across events.
- **Dev note:** the long-running shared `ng serve` on :4200 had stopped
  picking up changes. If the app looks stale, start a fresh server
  (`npx ng serve --port 4300` in `packages/phoenix-ng`) rather than trusting
  an old one.

### 2026-10-05/06: Reconstruction overlay (Phase 6)
- **Generated reco output** with PIONEER's Gaudi chain in Docker:
  `michel_rec.root`, `pienu_rec.root` and `michel_track_rec.root`. See
  "Trajectory sample and reconstruction" for the recipe, including the
  `geometry-build`/`AtarHeader` requirement.
- **The trajectory sample was regenerated in Docker**, so it pairs with its
  reco. The first native-build version had no `AtarHeader`, and reco crashed
  on it.
- **`loaders/rntuple-reco-loader.ts`** reads `rec` once, sequentially (the
  same nested-collection seek bug as `decay`). It relabels enum fields as
  `std::atomic<…>`, since jsroot 7.11.1 throws "No columns found" on them.
  Reco entries map to sim entries via `_Event_mc_info.simIndex`, and reco
  times are shifted back to the sim clock with `tOffset`.
- **Auto-pairing:** `EventDisplayService` pairs `X_sim.root` with
  `X_rec.root` automatically. Events reco's selection dropped show "Not
  reconstructed".
- **The "Reco" overlay** (off by default) draws, as outlines:
  - every reconstructed ATAR strip at its real strip box, tinted by the PID of
    the tracklet pattern recognition assigned it to;
  - each crystal with reconstructed energy as its own edges;
  - LYSO clusters as wire spheres sized by energy.

  A chip shows the reco summary, e.g. "E_calo 37.8 MeV · E_ATAR 3.76 MeV ·
  Δt 197 ns", against 38.8 MeV in the truth heat map. Reco objects carry
  the truth `trackID`, so Shift+click follow highlights a particle's reco too.
- **Verified on real output:** all 26,728 reco ATAR hits in `michel_rec.root`
  sit exactly on their `fVID` strip centre, with the −1e9 sentinel on the
  unmeasured axis, and every one belongs to a tracklet (PIDs: π⁺ 703, μ⁺ 672,
  e⁺ 149).
- **Not drawn, on purpose:**
  - Tracklet fits and ATAR vertices: their positions are per-view
    projections (0 of 2,454 vertices have a real 3D position).
  - Tracker reco hits: they have z = 0.
  - Reco classification scores: unpopulated (−1).

### 2026-11: Followed-particle views, species filter, and visual cleanup
- **Momentum arrows** (`loaders/momentum-link.ts`): each particle gets an arrow
  from its last ATAR hit toward its energy-weighted calorimeter cluster, with
  length from |p|. If the tracker direction disagrees with the same-track
  cluster by more than 15°, the closer-angled cluster is used. Hover shows both
  angles.
- **Magnified detector views:** focusing the ATAR, tracker or calorimeter hides
  the rest, rescales the scene to a 150 mm span and restores it on exit.
- **Species filter:** clicking a legend chip hides that PDG ID across hits,
  truth, trajectories, strips and crystals.
- **Energy-sized hits:** radius goes as sqrt(edep / reference); crystal outlines
  widen with energy, capped at 6 px so neighbours never merge into a black mass.
- **Playback:** slow motion (0.05×) with a camera that follows the selected
  particle, numeric inputs beside the speed sliders, and a "Hide UI" toggle.
- **Removed:** the neutrino momentum arrows, the positron-stop wireframe
  marker, and the white-hot glow on calorimeter shower markers (now dimmed
  below the bloom threshold).
