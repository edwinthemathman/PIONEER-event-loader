# Development history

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
  - From the `geometry-build` GDML: layer n at z = 0.288·n mm, sensors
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

### 2026-11-17: Declutter and launchable product
- **Launch:** `docker compose up` serves the built app with nginx on
  localhost:8080. The build stops if the bundled simulations are still Git LFS
  pointers. A run directory mounted at `/data` is listed in the Simulation
  dropdown (`docker/10-user-data.sh` writes `assets/config/user-files.json`).
  The build stage uses Debian, not Alpine: the `canvas` package has no musl
  prebuilt binary.
- **Data:** the eight sim/rec files (about 95 MB) moved from "ask a teammate" to
  Git LFS.
- **Removed:** the generic-Phoenix scaffolding (`EventDataLoader`,
  `JSRootEventLoader`, `ColorManager`, `LoadingManager`, `StateManager`,
  `UrlOptionsManager`), seven alternate geometry files (only `default-lyso.root`
  matches the simulations), the geometry dropdown and nine group checkboxes, the
  neutrino momentum arrows, the positron-stop wireframe, and about 15 unused
  methods. `EventDisplay.loadEvent` takes a typed `RntupleEventLoader`.
- **UI:** the 50-control toolbar row became a top bar, four tabs (View,
  Overlays, ATAR, Inspect) and a bottom timeline.
- **Search by click:** the Inspect tab arms a pick mode. A click on a hit opens
  its raw record in the tree (`userData.raw`); a click on a detector part shows
  its TGeo node, volume ID and kind. Geometry meshes keep their original TGeo
  name in `userData.tgeoName`, since groups such as `Cabling` rename them.
  Overlay objects (momentum arrows, reco outlines) have no single raw record
  and say so. Lit crystals open the whole `calo` field.
- **Artifact fixes:** crystal outlines are capped at 6 px (28 px merged into a
  black mass on the hottest crystal) and calorimeter shower markers are dimmed
  below the bloom threshold (they glowed white-hot).


### 2026-12-01: ATAR view

- **ATAR view** (`views/atar-view-controller.ts`, app `atar-view-panel` and
  `calo-map-panel`): the magnified ATAR alone, with the solid container and
  layers replaced by outlines, layer numbers and a scale bar, an orbit camera
  with presets (`ControlsManager.setOrbitTarget` / `viewFrom`), bloom off, and
  hits restyled (size, colour by particle/energy/time, drawn on top). All of it
  is restored on exit.
- **Vectors and calo matching** (`helpers/direction-match.ts`): hit-built
  vectors from the stop point (latest ATAR decay vertex at or before the hits)
  to the hits' energy-weighted centre, plus the truth momentum arrows. Selected
  vectors outline the crystals inside their cone (`SceneManager.setConeMatches`)
  and report in-cone energy, its share of the calo total and the first time
  relative to the hits.
- **Data:** `buildEventData` keeps a render-mode-independent `atarHits` table
  (step midpoints) on the event group.
- Clicks that end a drag no longer count as clicks (orbiting would otherwise
  select).

### 2026-12-02: Load any PIONEER run and geometry

- **Geometry formats** (`loaders/geometry/`): GDML (`gdml-parser.ts`, with its
  own small XML reader and expression evaluator) and Geant4 text geometry
  (`g4-text-geometry.ts`) are turned into TGeo objects (`tgeo.ts`) and built by
  jsroot through `ImportManager.buildFromGeo()`, the same path as a `.root`
  geometry, so the PIONEER conventions apply unchanged. The baseline GDML gives
  the same 983 meshes as `default-lyso.root`, with crystal corners within
  18 µm. OBJ/STL/PLY/glTF load as extra parts (`mesh-formats.ts`).
- **Pairing** (`detect.ts`): files are classified by content; a sim's
  `GeoHeader.fGeometrySHA1` is matched to the GDML `Geometry SHA1` trailer, then
  to the recorded GDML file name, then to the bundled default.
  `EventDisplay.loadGeometryFile()` loads any format.
- **App:** `file-bar` + `FileSessionService` replace the toolbar's Simulation
  dropdown and Open file button: Run and Geometry dropdowns, Open…/Folder…,
  drag-and-drop, and notes for skipped files. The side panel now sits under the
  top bar's measured height.
- **Distribution:** `docker/10-user-data.sh` lists a mounted folder's sims (with
  their `_rec.root`) and geometry; `./pioneer-display [folder]` runs the image on
  a folder; workflows build a multi-arch image for ghcr.io and a GitHub Pages
  build of the same app.
- Not possible: drawing geometry from a sim's own `GeoHeader`. Its volume tables
  are `unordered_map`s that jsroot cannot stream, so a run with no matching
  geometry falls back to the bundled default, with a ⚠.

