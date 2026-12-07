# PIONEER Event Display

A 3D event display for the PIONEER experiment. It draws PIONEER's real detector
geometry and Monte Carlo simulation, plus PIONEER's own reconstruction on top,
in the browser. It reads the same `.root` files the collaboration's software
produces (`geometry-build`, `G4Pioneer`, `gaudirun.py`), so there is no
conversion step.

## Getting started

Pick one of three ways to run it. All of them open your files on your own
computer; nothing is uploaded anywhere.

| You have | Use | Setup time |
|---|---|---|
| Just a web browser | [Option 1: the web page](#option-1-the-web-page) | none |
| Docker | [Option 2: the Docker image](#option-2-the-docker-image) | one download |
| Docker and Git, and want to change the code or work offline | [Option 3: build it yourself](#option-3-build-it-yourself) | a few minutes |

Every option starts with five demo runs (Michel, π→eν, decays in flight) so you
can try it before you have data of your own. To make your own run, see
[Making a run with the PIONEER software](#making-a-run-with-the-pioneer-software).

Any recent Chrome, Edge, Firefox or Safari works. The display uses WebGL, so
hardware acceleration must be on in the browser settings.

### Option 1: the web page

1. Open **https://edwinthemathman.github.io/PIONEER-event-loader/**.
2. A demo run is on screen straight away.
3. To see your own run, press **Folder…** in the top bar and choose the folder
   with your files, or drag the folder onto the window.

The files are read by your browser. They are not sent to any server.

### Option 2: the Docker image

1. Install Docker:
   - **macOS / Windows:** [Docker Desktop](https://docs.docker.com/get-docker/). Start it once and wait until it says it is running.
   - **Linux:** [Docker Engine](https://docs.docker.com/engine/install/). To run it without `sudo`, run `sudo usermod -aG docker $USER` and log in again.
2. In a terminal, go to the folder with your run and start the display:

   **macOS / Linux**
   ```bash
   cd path/to/my-run
   docker run --rm -p 8080:80 -v "$PWD":/data:ro ghcr.io/edwinthemathman/pioneer-event-display
   ```

   **Windows (PowerShell)**
   ```powershell
   cd path\to\my-run
   docker run --rm -p 8080:80 -v "${PWD}:/data:ro" ghcr.io/edwinthemathman/pioneer-event-display
   ```
3. Open **http://localhost:8080**. Your run is selected first; the demo runs
   are still in the **Run** list.
4. Press `Ctrl+C` in the terminal to stop it.

The first start downloads the image (about 150 MB). It runs on Intel and ARM
machines, including Apple Silicon. With a copy of this repository, the script
`./pioneer-display path/to/my-run` does the same thing (`--port 9000` picks
another port).

### Option 3: build it yourself

1. Install [Docker](https://docs.docker.com/get-docker/), [Git](https://git-scm.com/downloads)
   and [Git LFS](https://git-lfs.com) (`brew install git-lfs` on macOS,
   `sudo apt install git-lfs` on Debian/Ubuntu; Git for Windows includes it).
   Run `git lfs install` once.
2. Get the code and the demo runs (the demo runs are about 95 MB, stored in Git LFS):
   ```bash
   git clone https://github.com/edwinthemathman/PIONEER-event-loader.git
   cd PIONEER-event-loader
   git lfs pull
   ```
3. Build and start it:
   ```bash
   ./pioneer-display --build path/to/my-run   # or just: docker compose up
   ```
   The first build takes a few minutes.
4. Open **http://localhost:8080**.

To work on the code without Docker, see [Developing](#developing).

## Making a run with the PIONEER software

The display reads exactly what PIONEER's own tools write, so a normal
simulation is all you need. You need access to the
[PIONEER-Experiment/main](https://github.com/PIONEER-Experiment/main)
repository and an SSH key on your GitHub account (its README explains both).

1. **Get the PIONEER software and its container** (once):
   ```bash
   git clone --recurse-submodules git@github.com:PIONEER-Experiment/main.git PIONEER
   PIONEER/setup.sh -e
   source PIONEER/install/setenv.sh     # add this line to your ~/.bashrc or ~/.zshrc
   pioneer-get-docker                   # downloads the PIONEER container
   ```
2. **Start the container in an empty folder** (the folder is shared with the container as `/workdir`):
   ```bash
   mkdir -p ~/pioneer-runs/test && cd ~/pioneer-runs/test
   pidock
   ```
3. **Inside the container, build once, then simulate:**
   ```bash
   build                                  # first time only (takes a while)
   pioneer-prod                           # copies the standard run configurations here
   geometry-build baseline_geometry.json  # writes baseline_geometry.gdml and .root
   G4Pioneer test.mac                     # 10,000 π→eν events → test_sim.root
   gaudirun.py test.py                    # optional: reconstruction → test_rec.root
   exit
   ```
   The other `.mac` files from `pioneer-prod` (`pienu.mac`, `mudif.mac`,
   `pidif.mac`, ...) make the other kinds of runs.
4. **Open the folder in the display:** `~/pioneer-runs/test` now holds
   `test_sim.root`, `test_rec.root` and `baseline_geometry.gdml`. Use any of the
   three options above on that folder. The display picks the geometry the run
   was made with (a ✓ appears next to **Geometry**).

If `gaudirun.py` fails, skip it: the display works without reconstruction.

## What the display reads

You can open a single file, several files, or a whole run folder. The display
works out what each file is:

| File | What the display does with it |
|---|---|
| `*_sim.root` (RNTuple `sim`, from G4Pioneer) | A run in the **Run** list |
| `*_rec.root` (RNTuple `rec`, from gaudirun.py) | Paired with the `*_sim.root` of the same name and drawn as reconstruction |
| `*.gdml` (from geometry-build, or any Geant4 GDML) | Detector geometry, read in the browser |
| `*.root` with a `TGeoManager` (from geometry-build) | Detector geometry |
| `*.tg` (Geant4 text geometry, from `geometry/translate`) | Detector geometry |
| `*.obj`, `*.stl`, `*.ply`, `*.gltf`, `*.glb` | Extra parts drawn next to the detector, with a show/hide box |
| geometry-build `*.json` config | Skipped, with a note to run `geometry-build` on it first |
| `*_hst*.root`, old TTree output | Skipped, with a note saying why |

**Which geometry goes with which run.** Every `*_sim.root` records the geometry
it was simulated with. The display picks the geometry with the same geometry
SHA1 (the `Geometry SHA1` line `geometry-build` writes at the end of the GDML),
then one with the same file name the run recorded, then the bundled default.
A ✓ next to the **Geometry** dropdown means the match is proven. ⚠ means it is
not; hover over it to see which geometry the run wants, then open that run's
`.gdml`. You can also pick a geometry by hand, or choose *Auto* to go back to
matching.

GDML is read with the conventions of Geant4's own reader. Solids: box, tube,
cone, sphere, orb, polycone, polyhedra, xtru, trd, trap, para, arb8, eltube,
torus, tessellated, scaled, and union / subtraction / intersection. Anything
else is drawn as a tiny placeholder and listed as a warning. Replicas,
parameterised volumes and reflections are not drawn.

## Troubleshooting

| Problem | Fix |
|---|---|
| `port is already allocated` | Another program uses port 8080. Use `-p 9000:80` (or `--port 9000`) and open http://localhost:9000. |
| `Cannot connect to the Docker daemon` | Start Docker Desktop (or `sudo systemctl start docker` on Linux) and try again. |
| `permission denied` from Docker on Linux | Run `sudo usermod -aG docker $USER`, then log out and back in. |
| The 3D view stays black or empty | Turn on hardware acceleration in the browser settings and reload; WebGL is required. |
| Your run is not in the **Run** list | The file name must end in `_sim.root`. In Docker, the file can be at most three subfolders deep inside the mounted folder. |
| ⚠ next to **Geometry** | The run was made with a different geometry. Open the `.gdml` (or `.root`) that `geometry-build` wrote for that run. |
| "*n* skipped" in the top bar | Click it: it lists the files that were not drawn and why. |
| Build stops with "these simulation files are Git LFS pointers" | Run `git lfs install && git lfs pull`, then build again. |
| No reconstruction overlay | Put the `*_rec.root` next to its `*_sim.root` with the same name (`test_sim.root` ↔ `test_rec.root`) and open both. |

## Using it

**Look around:** click the 3D view to capture the mouse, then move the mouse to
look and use `W A S D` to fly, `Space` / `Shift` for up and down. Click again
or press `Esc` to release.

The screen is a **top bar**, a **side panel with four tabs** and a **bottom
timeline**. Every control, briefly:

### Top bar

- **Run** – choose a bundled demo run, one from a mounted folder, or one you opened.
- **Geometry** – *Auto* shows the geometry each run was made with; or pick one by hand. ✓ / ⚠ says whether the match is proven (hover for details).
- **Open…** / **Folder…** – open files or a whole run folder from disk (dragging them onto the window works too). See the table above for what each file becomes.
- **Add part…** – mesh files found in a mounted folder, to draw next to the detector.
- **n skipped** – files that were opened but can't be drawn, and why.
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
