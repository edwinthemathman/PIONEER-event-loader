# Further declutter plan

The launch cleanup is done (Docker, tabs, search-by-click, legacy loaders and
extra geometries removed). This is what is left, ordered by value for effort.
Each step is one commit and must keep `npm test` and `npm run build` green.

## 1. Split the three big files (behaviour-preserving)

| File | Lines | Split |
| --- | --- | --- |
| `event-display.ts` | ~985 | `FocusViewController` (magnified views, part focus, snapshot/restore), `AtarViewController` (render mode, strips, layer highlight, centre line), `EmphasisController` (dimming by layer / followed track / species). `EventDisplay` stays the facade. |
| `loaders/rntuple-event-loader.ts` | ~970 | `buildEventData` is one ~400-line method: split into per-detector builders (tracker, ATAR, calo, upstream, reco) beside `truth.ts` and `momentum-link.ts`; move the `PIMC*` interfaces to `pimc-schema.ts`. |
| `app.ts` | ~670 | `formatters.ts` (hover/label text), `PlaybackService` (timeline, slow motion, follow), `ViewerStateService` (signals shared by the tabs). |

Gate: no spec changes except import paths.

## 2. Break up the toolbar

`event-display-toolbar` is still one component with ~35 `@Input`s and ~20
`@Output`s that `app.ts` relays. Replace it with `top-bar`, `view-tab`,
`overlays-tab`, `atar-tab`, `inspect-tab` and `timeline` components that inject
`ViewerStateService` and `EventDisplayService` directly. Deletes the relay and
roughly half of `app.html`. Started: the file controls moved out into
`file-bar` + `FileSessionService`.

## 3. Remove dead and duplicated code

- Run `ts-prune` / `knip` on both packages and delete what it finds (the earlier
  pass was by hand, so some exports are left).
- `EventDisplayService`: drop pass-through methods the tab components no longer
  need once step 2 lands.
- Merge `rntuple-reco-loader.ts` helpers that duplicate `tracks.ts` builders.
- Delete stale comments that describe removed features (grep for "checkbox",
  "legacy", "PhoenixLoader", "first pass").

## 4. Repo hygiene

- `packages/phoenix-pioneer` (13 MB, untracked, unused) and the
  `phoenix-ng` `.gitignore` entry for it: delete from disk.
- Local-only space you can reclaim (all git-ignored, none used by the app):
  `geant4-build/` 4.8 GB, `.pioneer-venv` 317 MB, `.venv` 108 MB, `g4run/` 82 MB,
  `docker-build/` 6 MB. Move the Geant4 recipe in `docs/ARCHITECTURE.md` into a
  script so the build tree can always be regenerated.
- `pioneer-framework/` (351 MB, ignored) and `main/` (54 MB) are reference
  checkouts: leave unless you want them out of the working tree.
- Done: `.github/workflows/test.yml` (test + build), `docker.yml` (multi-arch
  image) and `pages.yml`. Still to do: `npm run lint`.

## 5. Test the gaps

- Browser smoke test (Playwright) that loads the bundled Michel sim, switches
  every tab and runs one search-by-click; this replaces the manual headless
  checks used so far.
- `ng test` is not run in CI yet; wire it up or delete the dead Karma specs.
- Pick an ATAR / tracker hit past row 25 in the raw tree (not yet covered).

## Suggested order

1 → 2 (they share `ViewerStateService`), then 3, 4 and 5 in any order.
