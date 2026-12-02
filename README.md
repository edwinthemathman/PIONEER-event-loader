# PIONEER Event Display

A 3D event display for the PIONEER experiment. It draws PIONEER's real detector
geometry and Monte Carlo simulation, plus PIONEER's own reconstruction on top,
in the browser. It reads the same `.root` files the collaboration's software
produces (`geometry-build`, `G4Pioneer`, `gaudirun.py`), so there is no
conversion step.

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) and
[Git LFS](https://git-lfs.com) (the bundled simulation files are stored in LFS).

```bash
git clone https://github.com/edwinthemathman/PIONEER-event-loader.git
cd PIONEER-event-loader
git lfs pull            # fetches the ~95 MB of bundled simulation files
docker compose up       # first build takes a few minutes
```

Open **http://localhost:8080**. Michel event 1 is on screen straight away.

If the build stops with "these simulation files are Git LFS pointers", run
`git lfs install && git lfs pull` and build again (`docker compose up --build`).

### Look at your own run

Put your `*_sim.root` files (and the matching `*_rec.root` next to them) in a
folder, uncomment the `volumes:` lines in `docker-compose.yml`, and point them
at that folder:

```yaml
    volumes:
      - ./my-run:/data:ro
```

Then `docker compose up`. Your files appear in the **Simulation** dropdown as
"*name* (your data)". You can also use **Open file** in the top bar to load a
`*_sim.root` straight from disk without Docker.

The display expects what `G4Pioneer` writes (an `RNTuple` named `sim`) and the
detector geometry that `geometry-build` writes. It ships with the one geometry
that matches the bundled simulations. Runs made with a different geometry can
misplace calorimeter crystals.

## Using it

**Look around:** click the 3D view to capture the mouse, then move the mouse to
look and use `W A S D` to fly, `Space` / `Shift` for up and down. Click again
or press `Esc` to release.

The screen is a **top bar**, a **side panel with four tabs** and a **bottom
timeline**. Every control, briefly:

### Top bar

- **Simulation** – choose one of the bundled simulations (or one from your mounted `/data`).
- **Open file** – load your own `*_sim.root` from disk.
- **Event ◀ n ▶** – step through the events in the file; the dropdown jumps straight to an event.
- **Decay chain** – the event's chain (for example π⁺ → μ⁺ → e⁺ with the decay times), followed by the event's PIONEER event-type flags (for example *Pidar*, *Mutar*, *Bhabha*): which decay and physics processes happened, read from the file's `PIEventType` bits.

### View tab

- **Reset camera** and **Speed** – re-frame everything; set how fast `W A S D` flies.
- **Zoom to a detector part** – *ATAR*, *Tracker*, *Calorimeter* or *Halo Monitor* isolates that detector, hides the others, magnifies it and frames its hits.
- **Show / hide parts** – tick boxes for the ATAR, tracker, calorimeter crystals, tracker support, halo monitor, DTAR, cabling (off by default) and the beam-axis line. Disabled while a part is zoomed; **Reset camera** brings it back.
- **Calorimeter** – how many crystals lit up and the total energy, with a colour scale; **Glow** adds a bloom to the lit crystals.

### Overlays tab

- **Truth** – the Monte Carlo decay tree: vertices, truth paths and an arrow for each daughter's momentum.
- **Trajectories** – every Geant4 step of every particle (files simulated with `SaveTrack`); **All secondaries** also shows the soft (<1 MeV) electron and photon debris.
- **Reconstruction** – PIONEER's own reco from the paired `*_rec.root`, drawn over the truth (shown only when a reco file is paired).
- **Particles** – one chip per species in the event; click a chip to hide or show that species everywhere.

### ATAR tab

- **Hit display** – *Raw hits* (every Geant4 step), *Inferred tracks* (a path per particle) or *Real strips* (the 48 planes × 100 strips that actually fired).
- **Layer** – highlight one of the 24 sandwich layers and dim the rest, hits included; **All layers** clears it.
- **ATAR plots** – 2D projections of the ATAR hits.
- **Open ATAR view** (or press `A`) – see the ATAR view below.

### ATAR view

A dedicated workspace for the ATAR, to check whether activity in the ATAR
reached the calorimeter. The ATAR is shown alone, as outlines, so the hits are
the brightest thing on screen. Drag to orbit, scroll to zoom, right-drag to
pan. `A` or `Esc` (or **Back to detector**) returns to the full detector.

- **Display** – camera presets (*3D*, *Beam* down the beam axis, *Side*, *Top*); the hit display mode; **Colour by** particle, energy deposit or time; **Hit size**; **Hits on top of layers** (never hidden behind a layer); layer numbers and a 5 mm scale bar.
- **Layers** – the layer slider, as in the ATAR tab.
- **Particles in the ATAR** – every particle that left ATAR hits, with its hit count, energy deposit and first time. Click a name to select its hits (`Shift` adds); **Follow** dims everything else; **Make vector** builds a vector from its hits.
- **Vectors** – **Select hits**, then click hits in the view (`Shift`+click adds or removes; in the track and strip modes a click selects the whole particle), then **Make vector**. A vector starts at the **stop point**, the decay vertex in the ATAR just before the hits (the μ⁺ stop for positron hits), and points at the hits' energy-weighted centre; the dropdown moves its start to another vertex. Truth momentum arrows are listed as vectors too. Tick a vector to select it; the crystals inside its cone (**Cone ±°**) are outlined in its colour, and its line shows *crystals in cone · energy (share of the event's calo energy) · first time relative to the hits*. A crystal that fired before the hits is flagged, since the hits can't have caused it. Vectors and their outlines stay when you leave the view, until the event changes.
- **Tools** – **Calo map** pulls up the calorimeter unrolled (φ across, θ down, as seen from the ATAR): every crystal coloured by energy, each selected vector as a cross with its cone's crystals ringed; hover a crystal for its ID, energy and time. **ATAR plots** shows the 2D projections inside the panel.

### Inspect tab

- **Search by particle or part** – press it, then click anything in the 3D view. A yellow box and label mark it, and the tab shows what it is (see below). `Esc` cancels.
- **Raw data** – the event's raw RNTuple record as a tree you can expand, exactly as the file stores it.

### Timeline

- **Play / Speed** – replay the event in time; the speed box sets how fast.
- **Slow motion** – plays at 0.05×; while you follow a particle the camera stays on its latest hit.
- **By activity** – paces playback by how many hits appear instead of real nanoseconds, so dense bursts (the initial pion decay) don't flash past.
- **Time cutoff** – the slider scrubs the event; hits after the cutoff are hidden.
- **π⁺ decay / μ⁺ decay / All** – jump to the moment of a decay, or show the whole event.

### In the 3D view

- **Look and fly** – click the view to capture the mouse, move to look, `W A S D` to fly, `Space` / `Shift` for up and down; `Esc` releases.
- **Hover** – a tooltip names the particle under the cursor with its time, energy deposit and origin.
- **Hide UI** – bottom-right button; hides every panel for a clean view.

**Follow a particle:** `Shift` + click any hit to follow its particle through
every detector. `Esc` stops.

**Find out what something is:** open the **Inspect** tab, press **Search by
particle or part**, then click anything in the 3D view. A yellow box and label
mark it, and the tab shows what it is:

- a **particle hit** opens the raw record it came from (for example
  `atar[312]`) in the raw-data tree, highlighted;
- a **detector part** shows its TGeo node, PIONEER volume ID and what that ID
  means, and its size.

## Developing

```bash
nvm use                 # Node 22 (20.19+, 22.12+ or 24 also work)
npm install
npm run dev             # http://localhost:4200
npm test                # Jest suite for the core library
npm run build           # production bundle in packages/phoenix-ng/dist
```

`packages/phoenix-event-display` is the framework-agnostic core (three.js scene,
ROOT geometry import, RNTuple loaders); `packages/phoenix-ng` is the Angular app.
The detailed design, ROOT data pipeline and the recipe for generating new
simulation files are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); a log of
what changed and why is in [docs/HISTORY.md](docs/HISTORY.md).

Simulation files are tracked with Git LFS (see `.gitattributes`). The design
follows [Phoenix](https://github.com/HSF/phoenix), the web event display used by
ATLAS, CMS, LHCb and FCC, but is built only for PIONEER's formats.
