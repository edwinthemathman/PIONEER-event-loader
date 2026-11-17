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
git clone https://github.com/edwinthemathman/physics-uw.git
cd physics-uw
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

| Where | What it does |
| --- | --- |
| **Top bar** | Pick a simulation or open a file, step through events, see the decay chain and event flags. |
| **View tab** | Reset the camera, zoom to the ATAR, tracker, calorimeter or halo monitor, calorimeter energy scale and glow. |
| **Overlays tab** | Truth (decay tree and daughter momenta), trajectories, PIONEER's reconstruction, and a per-particle show/hide list. |
| **ATAR tab** | Raw hits, inferred tracks or real strips; explode the 24 layers and highlight one; 2D projection plots. |
| **Inspect tab** | **Search by particle or part**, and the raw RNTuple record of the event. |
| **Timeline** | Play and scrub the event in time, jump to the pion or muon decay, slow motion that follows a particle. |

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
