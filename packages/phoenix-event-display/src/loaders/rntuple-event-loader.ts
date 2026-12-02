import type { AtarHitRecord } from '../helpers/direction-match';
import { Group, Vector3, Color } from 'three';
// jsroot ships no types for its ESM subpath exports. The subpath imports
// (rather than the 'jsroot' barrel, which re-exports GUI modules that pull in
// a Node-only jsdom dependency esbuild can't bundle) are used on purpose; see
// ../jsroot-subpaths.d.ts for the ambient module declarations these
// @ts-ignores rely on.
// @ts-ignore - see comment above
import { openFile } from 'jsroot/io';
// @ts-ignore - see comment above
import { readHeaderFooter, rntupleProcess } from 'jsroot/rntuple';
// @ts-ignore - see comment above
import { TSelector } from 'jsroot/tree';
import { DEFAULT_COLLECTION_COLORS } from '../helpers/constants';
import { buildTrack, buildHit, buildDashedTrack, depositRadius, STEP_REFERENCE_MEV, CALO_REFERENCE_MEV } from './objects/tracks';
import { EXCLUDE_FROM_CAMERA_FIT } from '../helpers/bounding-box';
import { CrystalInfo, matchCrystalByIndex, matchCrystal } from '../helpers/crystal-matcher';
import { energyFraction } from '../helpers/heat-color';
import { RecoFile, buildRecoCollection, summarizeReco } from './rntuple-reco-loader';
import {
  PIMCInfo,
  PIMCInit,
  PIMCDecay,
  PIMCTrack,
  buildParticleIndex,
  buildTruthCollection,
  buildTrajectoryCollection,
  processNameMap,
  summarizeEventTruth,
} from './truth';
import { buildMomentumCollection, matchMomentumArrows, StepHit } from './momentum-link';

interface RootFieldDescriptor {
  fieldName: string;
  typeName: string;
  parentFieldId: number;
}

interface RootRNTuple {
  builder?: { fieldDescriptors: RootFieldDescriptor[] };
}

interface RootTKey {
  fName: string;
  fClassName: string;
  fCycle: number;
}

interface RootFile {
  fKeys: RootTKey[];
  readObject(nameAndCycle: string): Promise<RootRNTuple>;
}

/**
 * Per-file cache of the MC-truth fields, read once from entry 0 in
 * sequential passes. Never seek (`firstentry`) into `decay`/`track`: jsroot
 * 7.11.1's CollectionReaderItem.shift() mis-reads nested collections
 * (RVec<Class{std::vector...}>) after a seek whenever the previous entry's
 * inner collection was empty. The truth fields are tiny (1-2 decay records
 * per event), so caching the whole file costs little.
 */
interface TruthCache {
  init: PIMCInit[][];
  decay: PIMCDecay[][];
  /** null when the file has no `track` field (SaveTrack off) or is too large to cache. */
  track: PIMCTrack[][] | null;
  processNames: Map<number, string>;
}

// Trajectories run to tens of kB per event; only cache them for the small
// purpose-made samples (michel_track_sim.root has 50).
const MAX_TRACK_CACHE_ENTRIES = 200;

/**
 * MC-truth tracker hit (subset of PIONEER's PIMCTracker class, from the
 * real project's main/shared/MonteCarlo/include/PIMCTracker.hh). The
 * x0/y0/z0 -> x1/y1/z1 coordinates are global Geant4 world-frame positions
 * (mm), so no detector-geometry lookup is needed to place them in the scene.
 */
interface PIMCTracker {
  trackerID?: number;
  trackID?: number;
  pdgid: number;
  edep: number;
  time: number;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

/**
 * MC-truth ATAR (Active Target) hit (subset of PIONEER's PIMCAtar class,
 * main/shared/MonteCarlo/include/PIMCAtar.hh). That header's own doc
 * comment claims x0/y0/z0 -> x1/y1/z1 are "relative to strip centre" - this
 * is stale documentation, not current behavior. Git history in that
 * MonteCarlo source shows the comment was added in commit bb538cfa
 * (2023-02-01), when the code did transform hits into local strip
 * coordinates; a later commit, f32a7e3 ("Switch from local to global
 * position in ATAR hits", 2023-09-14), changed PIAtarSD::ProcessHits to
 * record raw Geant4 *global* step positions instead, gated by a private
 * fTransformToLocal flag that's hardcoded false in the constructor with no
 * setter anywhere in the codebase - so the local-transform branch can never
 * run. The doc comment was never updated to match. Confirmed empirically
 * too: real hits dumped from pienu_sim.root show z0 climbing smoothly and
 * monotonically across dozens of different pxlIDs spanning many detector
 * layers - impossible for strip-relative coordinates, which would reset to
 * ~0 every time the strip changes. So: same as PIMCTracker, these are
 * global-frame positions in mm, plottable directly with no pxlID/PIGeoHeader
 * lookup needed.
 */
interface PIMCAtar {
  pxlID: number;
  pdgid: number;
  trackID: number;
  edep: number;
  time: number;
  dt: number;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

// ATAR hits are steps within one 0.2mm-pitch strip. The base radius is what a
// STEP_REFERENCE_MEV deposit draws; depositRadius() scales it by √(edep / reference).
const ATAR_HIT_RADIUS = 0.3;
const TRACKER_HIT_RADIUS = 0.2;

/**
 * MC-truth calo hit data (PIONEER's PIMCCalo class,
 * main/shared/MonteCarlo/include/PIMCCalo.hh). Unlike PIMCTracker/PIMCAtar,
 * this is written to the RNTuple as a single struct field
 * (`MakeField<PIMCCalo>("calo")`, not `RVec<PIMCCalo>`), and internally it's
 * struct-of-arrays - one array entry per calo "shower" (one shower per
 * particle entering a calo volume, not per step), rather than an array of
 * per-hit objects. Positions are stored as spherical (rad/theta/phi) rather
 * than Cartesian, in the same global Geant4-frame convention as
 * tracker/atar (see PICaloHit::AddStep, which builds them straight from
 * G4Step positions via G4ThreeVector's mag()/theta()/phi()). Each shower has
 * both a first-conversion-point (rad/theta/phi/time) and an energy-weighted
 * centroid (av_rad/av_theta/av_phi/av_time); the centroid is used for
 * rendering since it better represents where the shower as a whole landed.
 */
interface PIMCCaloRaw {
  pdgid: number[];
  av_rad: number[];
  av_theta: number[];
  av_phi: number[];
  av_time: number[];
  /** Crystal copy number (300000-300349) - one entry per (track, crystal). */
  caloID?: number[];
  trackid?: number[];
  /** Energy deposited in this crystal by this track and its folded-in secondaries (MeV). */
  Edep?: number[];
  /** Time of first conversion (ns). */
  time?: number[];
}

// Calo showers are point markers. CALO_REFERENCE_MEV draws at this radius;
// other deposits scale with √(edep / reference). The lit crystal is the main readout.
const CALO_HIT_SIZE = 4;
/** Shower markers are dimmed so the bloom pass (threshold 0.62) only lights the energy-coloured crystals, not a white-hot core. */
const CALO_MARKER_DIM = 0.5;

/** How ATAR hits are drawn: raw Geant4 steps, inferred per-track paths, or the real strips they fired. */
export type AtarRenderMode = 'raw' | 'track' | 'strips';

/** Total energy one event deposited in one crystal, summed over every (track, crystal) calo entry. */
export interface CrystalEnergy {
  caloID: number;
  edep: number;
  /** Earliest shower time in this crystal (ns) - when it lights up in playback. */
  time: number;
  /** edep on a log scale relative to the event's hottest crystal, 0-1 (see energyFraction()). */
  fraction: number;
  /** Particle species that showered in this crystal. */
  pdgids?: number[];
}

/**
 * MC-truth upstream detector hit (DTAR + halo monitor, subset of PIONEER's
 * PIMCUpstream class). Unlike tracker/atar which are step-by-step hits,
 * upstream represents individual particles entering the DTAR or halo monitor
 * detectors. Positions are global Cartesian like tracker/atar, but jsroot
 * decodes fPos0/fPos1 as nested ROOT::Math::PositionVector3D objects, not
 * flat fPos0_x/fPos0_y/fPos0_z fields - confirmed against real
 * pienu_sim.root data.
 *
 * fVID is a raw Geant4 physical-volume ID, not the single-character
 * PIDetectorType enum ('d'=100/'h'=104) originally assumed - those are
 * unrelated, used only by reconstruction code for a different hit
 * classification. The real volume-ID scheme (PIONEER's
 * main/shared/MonteCarlo/src/PIMCX0.cc, PIMCX0::GetKey) gives DTAR the
 * fixed ID 99999 (also confirmed by default-lyso.root's geometry node
 * "DTAR_99999") and the halo monitor's active/sensitive volumes even IDs
 * in [600000, 600010) (odd IDs in that range are dead material, which
 * can't register hits and so never appear here - confirmed empirically:
 * only 99999 and even 600000-600008 values occur in real data, no
 * unexpected fVID values seen across 698 real events).
 */
interface PIMCUpstream {
  fPos0: { fCoordinates: { fX: number; fY: number; fZ: number } };
  fPos1: { fCoordinates: { fX: number; fY: number; fZ: number } };
  fTime: number;
  fPID: number;
  fVID: number;
  fTID?: number; // Track ID for ATAR cross-reference
  fEdep?: number;
}

const DTAR_DETECTOR_ID = 99999;
const HALO_MONITOR_MIN_VID = 600000;
const HALO_MONITOR_MAX_VID = 600010; // exclusive
const UPSTREAM_HIT_SIZE = 2;

function isHaloMonitorHit(fVID: number): boolean {
  return fVID >= HALO_MONITOR_MIN_VID && fVID < HALO_MONITOR_MAX_VID && fVID % 2 === 0;
}

// Rough PDGID -> color mapping for the particles that actually show up in
// PIONEER's Michel/pienu samples (matching the colours PIONEER's own display
// notebook uses). Anything else falls back to the
// collection's default color.
export const PDGID_COLORS: Record<number, string> = {
  211: '#f54927',
  '-211': '#f54927',
  13: '#2754f5',
  '-13': '#2754f5',
  // Electron/positron get distinct colors (not just a shared "electron
  // family" green) since charge sign is exactly what a viewer needs to
  // read at a glance in a species legend or a mixed e-/e+ shower.
  11: '#27f55e',
  '-11': '#ff5c8a',
  22: '#ffee55',
  // Neutrinos never leave hits and get no arrow either; the colour is only
  // here so a PDG lookup still resolves.
  12: '#9aa0a6',
  '-12': '#9aa0a6',
  14: '#9aa0a6',
  '-14': '#9aa0a6',
};

function colorForPdgId(pdgid: number, fallback: Color): Color {
  const hex = PDGID_COLORS[pdgid];
  return hex ? new Color(hex) : fallback;
}

function caloShowersFrom(caloRaw: PIMCCaloRaw | undefined): Array<{ trackID: number; edep: number; time: number; x: number; y: number; z: number }> {
  if (!caloRaw) {
    return [];
  }
  const showers = [];
  for (let i = 0; i < caloRaw.pdgid.length; i++) {
    const trackID = caloRaw.trackid?.[i];
    if (trackID === undefined) {
      continue;
    }
    const r = caloRaw.av_rad[i];
    const theta = caloRaw.av_theta[i];
    const phi = caloRaw.av_phi[i];
    showers.push({
      trackID,
      edep: caloRaw.Edep?.[i] ?? 0,
      time: caloRaw.av_time[i],
      x: r * Math.sin(theta) * Math.cos(phi),
      y: r * Math.sin(theta) * Math.sin(phi),
      z: r * Math.cos(theta),
    });
  }
  return showers;
}

/** Trajectory momentum at the step nearest the ATAR exit, else the decay daughter's momentum. */
function momentumAtExit(trackID: number, atarExit: Vector3, tracks: PIMCTrack[], decays: PIMCDecay[]): number | null {
  const trajectory = tracks.find((track) => track.trackID === trackID);
  const steps = trajectory?.post_x?.length ?? 0;
  if (trajectory && steps > 0) {
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < steps; i++) {
      const dx = trajectory.post_x[i] - atarExit.x;
      const dy = trajectory.post_y[i] - atarExit.y;
      const dz = trajectory.post_z[i] - atarExit.z;
      const distance = dx * dx + dy * dy + dz * dz;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    const momentum = Math.hypot(trajectory.post_px[best] ?? 0, trajectory.post_py[best] ?? 0, trajectory.post_pz[best] ?? 0);
    if (momentum > 0) {
      return momentum;
    }
  }
  for (const decay of decays) {
    const index = decay.daughterTID.indexOf(trackID);
    const mom = index >= 0 ? decay.daughterMom[index]?.fCoordinates : undefined;
    if (!mom) {
      continue;
    }
    const momentum = Math.hypot(mom.fX, mom.fY, mom.fZ);
    if (momentum > 0) {
      return momentum;
    }
  }
  return null;
}

/**
 * Both the old TList/TEveTrack demo format and real PIONEER data use the
 * ".root" extension, so callers that pick a loader from a file extension
 * alone (e.g. EventDisplayService.loadRootFile()) need this to tell them
 * apart at runtime, from a file already opened via either loader's
 * openRootFile().
 */
export function isRNTupleFile(file: { fKeys: RootTKey[] }): boolean {
  return file.fKeys.some((key) => key.fClassName === 'ROOT::RNTuple');
}

/**
 * Reads real PIONEER simulation event data from a ROOT::RNTuple (the format
 * used by michel_sim.root/pienu_sim.root - see HANDOFF.md), via jsroot's
 * lower-level jsroot/rntuple + jsroot/tree APIs (there's no simple "give me
 * the array" call for RNTuple
 * old-style demo files).
 *
 * Renders the "tracker", "atar", and "calo" collections
 * (RVec<PIMCTracker>/RVec<PIMCAtar>/PIMCCalo) as three sibling groups. The
 * real bundled files don't actually contain a "track" field despite
 * main.zip's current C++ source writing one (checked directly against the
 * files' own field tree - either they were produced by a different build or
 * it's conditionally written). Tracker and atar hit coordinates are global
 * (see PIMCAtar's doc comment above for why atar needed real verification,
 * not just trusting PIONEER's own C++ header comment); calo hit coordinates
 * are also global, just spherical rather than Cartesian (see PIMCCaloRaw's
 * doc comment) - no PIGeoHeader geometry lookup is needed to place any of
 * the three.
 */
export class RntupleEventLoader {
  private readonly entryIndexByKey = new Map<string, number>();
  /** Full PIMCInfo per entry, captured by getEventList()'s existing info pass. */
  private infoByEntry: PIMCInfo[] = [];
  private readonly truthCaches = new WeakMap<object, Promise<TruthCache>>();
  private atarRenderMode: AtarRenderMode = 'raw';
  private crystalIndex: CrystalInfo[] = [];
  private recoFile: RecoFile | null = null;
  private crystalHighlightCallback?: (crystal: CrystalInfo, energy: CrystalEnergy) => void;

  /** Opens a .root file from a URL, a browser File, or an in-memory ArrayBuffer. */
  async openRootFile(source: string | File | ArrayBuffer): Promise<RootFile> {
    return (await openFile(source as string)) as unknown as RootFile;
  }

  /** Sets the rendering mode for ATAR hits (raw step segments, inferred tracks, or real strips). */
  setAtarRenderMode(mode: AtarRenderMode): void {
    this.atarRenderMode = mode;
  }

  getAtarRenderMode(): AtarRenderMode {
    return this.atarRenderMode;
  }

  /**
   * Pairs this sim file with its reconstruction output, so each event also
   * gets an (initially hidden) RNTupleReco overlay - see RecoFile. null
   * unpairs.
   */
  setRecoFile(reco: RecoFile | null): void {
    this.recoFile = reco;
  }

  /** Provides the crystal index for calo hit matching and highlighting. */
  setCrystalIndex(crystals: CrystalInfo[]): void {
    this.crystalIndex = crystals;
  }

  /** Sets the callback that lights up each crystal a shower deposited energy in (called once per crystal per event). */
  setCrystalHighlightCallback(callback: (crystal: CrystalInfo, energy: CrystalEnergy) => void): void {
    this.crystalHighlightCallback = callback;
  }

  /**
   * jsroot 7.11.1's RNTuple collection handling (rntuple.mjs's
   * addFieldReading()) recognizes std::vector/map/set/etc. by string prefix
   * as collection types eligible for its existing per-entry array slicing,
   * but doesn't recognize ROOT::VecOps::RVec<T> - even though RNTuple
   * stores both identically on disk. Requesting a raw RVec field via
   * addBranch()/rntupleProcess() silently returns just a single number (the
   * field's own offset column), not the per-entry array.
   *
   * The fix: relabel every RVec field's typeName in place (must mutate the
   * actual descriptor objects in fieldDescriptors, not clones -
   * findColumns()/findChildFields() key off object identity within that
   * array) so addFieldReading()'s existing, already-correct std::vector
   * handling applies. Patching every RVec field unconditionally (rather
   * than just the one(s) actually being read) is harmless - fields nobody
   * calls addBranch() on are simply never decoded - and keeps this usable
   * generically by both buildEventData() (which knows its field names
   * upfront) and inspectEvent() (which doesn't). Verified against real
   * michel_sim.root/pienu_sim.root data (30 entries, crossing cluster
   * boundaries, zero errors).
   */
  private static patchAllRVecs(fieldDescriptors: RootFieldDescriptor[]): () => void {
    const restores: Array<() => void> = [];
    for (const field of fieldDescriptors) {
      const original = field.typeName;
      if (original.startsWith('ROOT::VecOps::RVec<')) {
        field.typeName = `std::vector<${original.slice('ROOT::VecOps::RVec<'.length, -1)}>`;
        restores.push(() => {
          field.typeName = original;
        });
      }
    }
    return () => restores.forEach((restore) => restore());
  }

  /**
   * Reads every event's real run/event numbers (from the "info" field,
   * which reads correctly out of the box - no RVec patch needed since it's
   * a scalar, not a collection). Real PIONEER files hold many events per
   * file (unlike JSRootEventLoader's single-snapshot demo format), so this
   * also caches each key's entry index for buildEventData() to seek to
   * directly rather than re-scanning the whole file per event.
   */
  async getEventList(rawSource: unknown): Promise<string[]> {
    const file = rawSource as RootFile;
    const tuple = await file.readObject('sim;1');
    await readHeaderFooter(tuple);

    this.entryIndexByKey.clear();
    const keys: string[] = [];
    const infos: PIMCInfo[] = [];
    const selector = new TSelector();
    selector.addBranch('info', 'info');
    selector.Process = function () {
      const info = this.tgtobj.info as PIMCInfo;
      infos.push(info);
      keys.push(`${info.run}/${info.event}`);
    };
    await rntupleProcess(tuple, selector, {});
    keys.forEach((key, entry) => this.entryIndexByKey.set(key, entry));
    this.infoByEntry = infos;
    return keys;
  }

  /**
   * Reads `init`, `decay` and (if present and the file is small) `track` for
   * every entry, once per file - see TruthCache for why these are never
   * read with a seek. Each pass is isolated in its own try/catch: a jsroot
   * reader failure on one truth field leaves that field empty but never
   * breaks the hit rendering, which reads separately in buildEventData().
   */
  private loadTruthCache(file: RootFile, tuple: RootRNTuple): Promise<TruthCache> {
    let cached = this.truthCaches.get(file);
    if (!cached) {
      cached = this.readTruthCache(file, tuple);
      this.truthCaches.set(file, cached);
    }
    return cached;
  }

  private async readTruthCache(file: RootFile, tuple: RootRNTuple): Promise<TruthCache> {
    const fieldDescriptors = tuple.builder!.fieldDescriptors;
    const topLevel = new Set(fieldDescriptors.filter((f, i) => f.parentFieldId === i).map((f) => f.fieldName));

    const readAll = async <T>(field: string): Promise<T[][]> => {
      const perEntry: T[][] = [];
      if (!topLevel.has(field)) {
        return perEntry;
      }
      const restore = RntupleEventLoader.patchAllRVecs(fieldDescriptors);
      try {
        const selector = new TSelector();
        selector.addBranch(field, field);
        selector.Process = function (entry: number) {
          perEntry[entry] = (this.tgtobj[field] ?? []) as T[];
        };
        await rntupleProcess(tuple, selector, {});
      } catch (error) {
        console.warn(`RntupleEventLoader: couldn't read "${field}" truth field`, error);
        return [];
      } finally {
        restore();
      }
      return perEntry;
    };

    const init = await readAll<PIMCInit>('init');
    const decay = await readAll<PIMCDecay>('decay');
    const entryCount = this.infoByEntry.length;
    const track =
      topLevel.has('track') && entryCount <= MAX_TRACK_CACHE_ENTRIES ? await readAll<PIMCTrack>('track') : null;

    let processNames = new Map<number, string>();
    try {
      const runHeader = (await file.readObject('MCRunHeader')) as unknown as { processes?: unknown };
      processNames = processNameMap(runHeader?.processes);
    } catch {
      // Older files may not carry MCRunHeader; process IDs then show as numbers.
    }
    return { init, decay, track, processNames };
  }

  async buildEventData(rawSource: unknown, eventKey: string): Promise<Group> {
    const file = rawSource as RootFile;
    const tuple = await file.readObject('sim;1');
    await readHeaderFooter(tuple);

    const entry = this.entryIndexByKey.get(eventKey);
    if (entry === undefined) {
      throw new Error(`No event found for key "${eventKey}" (call getEventList() first)`);
    }

    const restore = RntupleEventLoader.patchAllRVecs(tuple.builder!.fieldDescriptors);
    let trackerHits: PIMCTracker[] = [];
    let atarHits: PIMCAtar[] = [];
    let upstreamHits: PIMCUpstream[] = [];
    // "calo" is a plain struct field (MakeField<PIMCCalo>), not RVec<T> like
    // tracker/atar, so it isn't touched by patchAllRVecs() above - its
    // std::vector members are already a type jsroot's RNTuple reader
    // natively decodes into per-entry arrays.
    let caloRaw: PIMCCaloRaw | undefined;
    try {
      const selector = new TSelector();
      selector.addBranch('tracker', 'tracker');
      selector.addBranch('atar', 'atar');
      selector.addBranch('calo', 'calo');
      selector.addBranch('upstream', 'upstream');
      selector.Process = function () {
        trackerHits = this.tgtobj.tracker as PIMCTracker[];
        atarHits = this.tgtobj.atar as PIMCAtar[];
        caloRaw = this.tgtobj.calo as PIMCCaloRaw;
        upstreamHits = (this.tgtobj.upstream ?? []) as PIMCUpstream[];
      };
      await rntupleProcess(tuple, selector, { firstentry: entry, numentries: 1 });
    } finally {
      restore();
    }


    const eventGroup = new Group();
    eventGroup.name = eventKey;
    const fallbackColor = new Color(DEFAULT_COLLECTION_COLORS.Tracks);
    let minTime = Infinity;
    let maxTime = -Infinity;

    const addCollection = (
      name: string,
      hits: Array<{
        pdgid: number;
        time: number;
        edep?: number;
        trackID?: number;
        pxlID?: number;
        x0: number;
        y0: number;
        z0: number;
        x1: number;
        y1: number;
        z1: number;
        /** Position in the raw RNTuple field, when `hits` was filtered or reordered from it. */
        rawIndex?: number;
      }>,
      radius?: number | ((hit: { edep?: number }) => number),
      colorOverride?: Color,
      rawField?: string,
    ) => {
      const collectionGroup = new Group();
      collectionGroup.name = name;
      let collectionMinTime = Infinity;
      let collectionMaxTime = -Infinity;

      for (const [hitIndex, hit] of hits.entries()) {
        const points = [new Vector3(hit.x0, hit.y0, hit.z0), new Vector3(hit.x1, hit.y1, hit.z1)];
        const actualRadius = typeof radius === 'function' ? radius(hit) : radius;
        // colorOverride is used for collections where the useful signal is
        // which detector was hit (e.g. DTAR vs. halo monitor), not particle
        // species - passing it skips the per-hit colorForPdgId() lookup so
        // the whole collection reads as one visually distinct accent color.
        const color = colorOverride ?? colorForPdgId(hit.pdgid, fallbackColor);
        const track = buildTrack(points, color, actualRadius);
        track.userData['time'] = hit.time;
        track.userData['pdgid'] = hit.pdgid;
        track.userData['z'] = (hit.z0 + hit.z1) / 2;
        if (rawField) {
          track.userData['raw'] = { field: rawField, index: hit.rawIndex ?? hitIndex };
        }
        if (hit.edep !== undefined) {
          track.userData['edep'] = hit.edep;
        }
        // trackID links every hit of one particle across all detectors (hover
        // identity, click-to-follow); pxlID is the ATAR strip's copy number.
        if (hit.trackID !== undefined) {
          track.userData['trackID'] = hit.trackID;
        }
        if (hit.pxlID !== undefined) {
          track.userData['pxlID'] = hit.pxlID;
        }
        collectionGroup.add(track);
        collectionMinTime = Math.min(collectionMinTime, hit.time);
        collectionMaxTime = Math.max(collectionMaxTime, hit.time);
        minTime = Math.min(minTime, hit.time);
        maxTime = Math.max(maxTime, hit.time);
      }

      if (hits.length > 0) {
        collectionGroup.userData['timeRange'] = { min: collectionMinTime, max: collectionMaxTime };
      }
      eventGroup.add(collectionGroup);
    };

    const buildAtarTrackModeCollection = (atarHits: PIMCAtar[], collectionName: string): Group => {
      const collectionGroup = new Group();
      collectionGroup.name = collectionName;
      const tracksByTrackId = new Map<number, PIMCAtar[]>();
      const rawIndexOf = new Map(atarHits.map((hit, index) => [hit, index] as const));

      // Group hits by trackID
      for (const hit of atarHits) {
        if (!tracksByTrackId.has(hit.trackID)) {
          tracksByTrackId.set(hit.trackID, []);
        }
        tracksByTrackId.get(hit.trackID)!.push(hit);
      }

      let collectionMinTime = Infinity;
      let collectionMaxTime = -Infinity;
      // Build one dashed line per track
      for (const [trackID, hits] of tracksByTrackId) {
        const sortedHits = hits.sort((a, b) => a.time - b.time);
        const points: Vector3[] = [];

        // Build path through all hit endpoints
        for (const hit of sortedHits) {
          points.push(new Vector3(hit.x0, hit.y0, hit.z0));
          points.push(new Vector3(hit.x1, hit.y1, hit.z1));
        }

        if (points.length >= 2) {
          const color = colorForPdgId(sortedHits[0].pdgid, fallbackColor);
          const dashedLine = buildDashedTrack(points, color);
          dashedLine.userData['time'] = sortedHits[0].time;
          dashedLine.userData['pdgid'] = sortedHits[0].pdgid;
          dashedLine.userData['trackID'] = trackID;
          const raw = { field: 'atar', index: rawIndexOf.get(sortedHits[0]) };
          dashedLine.userData['raw'] = raw;

          // Compute midpoint for marker position
          const midpoint = points[Math.floor(points.length / 2)];
          dashedLine.userData['z'] = midpoint.z;
          // Compute total edep for size scaling
          const totalEdep = sortedHits.reduce((sum, h) => sum + h.edep, 0);
          const markerRadius = depositRadius(totalEdep, ATAR_HIT_RADIUS, STEP_REFERENCE_MEV);
          const marker = buildHit(midpoint, color, markerRadius);
          marker.userData['time'] = sortedHits[0].time;
          marker.userData['pdgid'] = sortedHits[0].pdgid;
          marker.userData['edep'] = totalEdep;
          marker.userData['z'] = midpoint.z;
          marker.userData['trackID'] = trackID;
          marker.userData['raw'] = raw;

          collectionGroup.add(dashedLine);
          collectionGroup.add(marker);

          for (const hit of sortedHits) {
            collectionMinTime = Math.min(collectionMinTime, hit.time);
            collectionMaxTime = Math.max(collectionMaxTime, hit.time);
            minTime = Math.min(minTime, hit.time);
            maxTime = Math.max(maxTime, hit.time);
          }
        }
      }

      if (collectionMinTime !== Infinity && collectionMaxTime !== -Infinity) {
        collectionGroup.userData['timeRange'] = { min: collectionMinTime, max: collectionMaxTime };
      }
      eventGroup.add(collectionGroup);
      return collectionGroup;
    };

    // Radius follows √(edep / reference), and the cylinder sits on the step's
    // real endpoints. ATAR hits can use raw, strip, or track mode.
    addCollection('RNTupleTracker', trackerHits, (hit) => depositRadius(hit.edep, TRACKER_HIT_RADIUS, STEP_REFERENCE_MEV), undefined, 'tracker');

    if (this.atarRenderMode === 'raw' || this.atarRenderMode === 'strips') {
      addCollection('RNTupleAtar', atarHits, (hit) => depositRadius(hit.edep, ATAR_HIT_RADIUS, STEP_REFERENCE_MEV), undefined, 'atar');
      // Strips mode draws the real strips instead (EventDisplay paints them
      // from atarStripHits below), but the step collection stays built -
      // hidden - so ATAR focus, time ranges and linking keep working.
      if (this.atarRenderMode === 'strips') {
        eventGroup.getObjectByName('RNTupleAtar')!.visible = false;
      }
    } else {
      // Track mode: group by trackID and build dashed inferred tracks
      buildAtarTrackModeCollection(atarHits, 'RNTupleAtar');
    }

    // Calo showers are single points (spherical av_rad/av_theta/av_phi), not
    // line segments, so they get their own builder using buildHit() instead
    // of addCollection()'s buildTrack() path.
    const caloShowerCount = caloRaw?.pdgid.length ?? 0;
    if (caloRaw && caloShowerCount > 0) {
      const collectionGroup = new Group();
      collectionGroup.name = 'RNTupleCalo';
      // av_rad can be as large as ~14,600mm for real showers (see PIMCCalo's
      // doc comment above) - far outside the tracker/atar/geometry's ~100-unit
      // scale. Left in the camera-framing bounding box, a single outlier shower
      // blows up ControlsManager.fitToObject()'s box and flies the camera out
      // to a distance where the tracker/atar/geometry shrink to invisibility.
      // Calo hits still render and are still hoverable (e.g. via the freecam) -
      // they're just excluded from what decides where the camera starts.
      collectionGroup.userData[EXCLUDE_FROM_CAMERA_FIT] = true;
      let collectionMinTime = Infinity;
      let collectionMaxTime = -Infinity;
      // A crystal typically has ~2 entries per event (one per particle
      // entering it, new entries after 2 ns gaps), so energy is summed per
      // crystal before lighting anything.
      const crystalEnergies = new Map<CrystalInfo, { caloID: number; edep: number; time: number; pdgids: number[] }>();

      for (let i = 0; i < caloShowerCount; i++) {
        const r = caloRaw.av_rad[i];
        const theta = caloRaw.av_theta[i];
        const phi = caloRaw.av_phi[i];
        const position = new Vector3(
          r * Math.sin(theta) * Math.cos(phi),
          r * Math.sin(theta) * Math.sin(phi),
          r * Math.cos(theta),
        );
        const time = caloRaw.av_time[i];
        const pdgid = caloRaw.pdgid[i];
        const edep = caloRaw.Edep?.[i];
        const color = colorForPdgId(pdgid, fallbackColor);
        // Kept modest: the lit crystal behind the centroid is the main energy readout.
        const size = depositRadius(edep, CALO_HIT_SIZE, CALO_REFERENCE_MEV);
        const hit = buildHit(position, color.clone().multiplyScalar(CALO_MARKER_DIM), size);
        hit.userData['time'] = time;
        hit.userData['pdgid'] = pdgid;
        hit.userData['raw'] = { field: 'calo', index: i };
        if (caloRaw.trackid?.[i] !== undefined) {
          hit.userData['trackID'] = caloRaw.trackid[i];
        }
        if (caloRaw.Edep?.[i] !== undefined) {
          hit.userData['edep'] = caloRaw.Edep[i];
        }
        if (caloRaw.caloID?.[i] !== undefined) {
          hit.userData['caloID'] = caloRaw.caloID[i];
        }
        collectionGroup.add(hit);

        // Match the crystal this shower hit: by caloID (exact), falling back
        // to the nearest crystal centroid for files without caloID.
        if (this.crystalIndex.length > 0) {
          const caloID = caloRaw.caloID?.[i];
          const crystal =
            (caloID !== undefined ? matchCrystalByIndex(caloID, this.crystalIndex) : null) ??
            matchCrystal(position, this.crystalIndex);
          if (crystal) {
            const firstTime = caloRaw.time?.[i] ?? time;
            const entry = crystalEnergies.get(crystal) ?? { caloID: crystal.volumeId, edep: 0, time: Infinity, pdgids: [] };
            entry.edep += edep ?? 0;
            entry.time = Math.min(entry.time, firstTime);
            if (!entry.pdgids.includes(pdgid)) {
              entry.pdgids.push(pdgid);
            }
            crystalEnergies.set(crystal, entry);
          }
        }

        collectionMinTime = Math.min(collectionMinTime, time);
        collectionMaxTime = Math.max(collectionMaxTime, time);
        minTime = Math.min(minTime, time);
        maxTime = Math.max(maxTime, time);
      }

      collectionGroup.userData['timeRange'] = { min: collectionMinTime, max: collectionMaxTime };
      eventGroup.add(collectionGroup);

      const maxCrystalEdep = Math.max(...[...crystalEnergies.values()].map((c) => c.edep), 0);
      const crystals: CrystalEnergy[] = [];
      for (const [crystal, sum] of crystalEnergies) {
        const energy: CrystalEnergy = { ...sum, fraction: energyFraction(sum.edep, maxCrystalEdep) };
        crystals.push(energy);
        this.crystalHighlightCallback?.(crystal, energy);
      }
      eventGroup.userData['caloCrystals'] = crystals.sort((a, b) => b.edep - a.edep);
    }

    // Render upstream detectors (DTAR + halo monitor) - split by detector ID
    if (upstreamHits.length > 0) {
      const dtarHits = upstreamHits.filter((h) => h.fVID === DTAR_DETECTOR_ID);
      const haloHits = upstreamHits.filter((h) => isHaloMonitorHit(h.fVID));

      // Dedicated accent colors for each upstream detector (not pdgid-based)
      const dtarColor = new Color(0xffff00); // Yellow for DTAR
      const haloColor = new Color(0xff00ff); // Magenta for halo monitor
      const upstreamIndex = new Map(upstreamHits.map((hit, index) => [hit, index] as const));
      const formatUpstream = (h: PIMCUpstream) => ({
        rawIndex: upstreamIndex.get(h),
        pdgid: h.fPID,
        time: h.fTime,
        trackID: h.fTID,
        edep: h.fEdep,
        x0: h.fPos0.fCoordinates.fX,
        y0: h.fPos0.fCoordinates.fY,
        z0: h.fPos0.fCoordinates.fZ,
        x1: h.fPos1.fCoordinates.fX,
        y1: h.fPos1.fCoordinates.fY,
        z1: h.fPos1.fCoordinates.fZ,
      });

      // Render DTAR hits
      if (dtarHits.length > 0) {
        const dtarHitsFormatted = dtarHits.map(formatUpstream);
        addCollection('RNTupleDtar', dtarHitsFormatted, UPSTREAM_HIT_SIZE, dtarColor, 'upstream');
        for (const hit of dtarHitsFormatted) {
          minTime = Math.min(minTime, hit.time);
          maxTime = Math.max(maxTime, hit.time);
        }
      }

      // Render halo monitor hits
      if (haloHits.length > 0) {
        const haloHitsFormatted = haloHits.map(formatUpstream);
        addCollection('RNTupleHaloMon', haloHitsFormatted, UPSTREAM_HIT_SIZE, haloColor, 'upstream');
        for (const hit of haloHitsFormatted) {
          minTime = Math.min(minTime, hit.time);
          maxTime = Math.max(maxTime, hit.time);
        }
      }
    }

    // MC truth: decay-tree overlay, per-step trajectories (when the file has
    // them), the particle index used for hover identity / click-to-follow,
    // and the event-level summary (type flags, decay chain, positron stop).
    const truthCache = await this.loadTruthCache(file, tuple);
    const init = truthCache.init[entry] ?? [];
    const decays = truthCache.decay[entry] ?? [];
    const tracks = truthCache.track?.[entry] ?? [];
    const colorFor = (pdgid: number) => colorForPdgId(pdgid, fallbackColor);
    const particles = buildParticleIndex(init, decays, tracks, truthCache.processNames);
    const eventTruth = summarizeEventTruth(this.infoByEntry[entry], init, decays);
    eventGroup.userData['particles'] = particles;
    eventGroup.userData['truth'] = eventTruth;

    if (init.length > 0 || decays.length > 0) {
      eventGroup.add(buildTruthCollection(eventTruth, particles, init, decays, colorFor));
      for (const decay of decays) {
        minTime = Math.min(minTime, decay.time);
        maxTime = Math.max(maxTime, decay.time);
      }
    }
    if (tracks.length > 0) {
      const treeTrackIds = new Set<number>([1, ...decays.flatMap((d) => [d.motherTID, ...d.daughterTID])]);
      eventGroup.add(buildTrajectoryCollection(tracks, treeTrackIds, truthCache.processNames, colorFor));
    }

    const momentumLinks = matchMomentumArrows({
      atarHits: atarHits as StepHit[],
      trackerHits: trackerHits.filter((hit) => hit.trackID !== undefined) as StepHit[],
      caloShowers: caloShowersFrom(caloRaw),
      momentumAt: (trackID, atarExit) => momentumAtExit(trackID, atarExit, tracks, decays),
    });
    if (momentumLinks.length > 0) {
      eventGroup.add(buildMomentumCollection(momentumLinks, colorFor));
    }

    if (minTime !== Infinity && maxTime !== -Infinity) {
      eventGroup.userData['timeRange'] = { min: minTime, max: maxTime };
    }

    // Reconstruction overlay. Reco keeps only events passing its selection,
    // so a paired file can still lack this one - reported, not hidden.
    if (this.recoFile) {
      const recoEvent = this.recoFile.eventForSimEntry(entry);
      if (recoEvent) {
        eventGroup.add(buildRecoCollection(recoEvent, this.crystalIndex));
        eventGroup.userData['reco'] = { reconstructed: true, summary: summarizeReco(recoEvent) };
      } else {
        eventGroup.userData['reco'] = { reconstructed: false, summary: null };
      }
    }

    // "Didn't go through ATAR" cross-reference: halo-monitor hits whose
    // track never shows up in the ATAR are candidate beam-halo particles
    // that missed the target entirely - exposed as a query for the UI
    // rather than baked into the 3D scene, since it's fundamentally a set
    // operation over track IDs, not a rendering decision.
    const haloTrackIds = new Set(
      upstreamHits.filter((h) => isHaloMonitorHit(h.fVID) && h.fTID !== undefined).map((h) => h.fTID!),
    );
    const atarTrackIds = new Set(atarHits.map((h) => h.trackID));
    const haloOnlyTrackIds = new Set([...haloTrackIds].filter((id) => !atarTrackIds.has(id)));
    eventGroup.userData['haloTrackIds'] = haloOnlyTrackIds;
    // Per-step strip data for the strip view (EventDisplay.paintAtarStrips()).
    // One record per ATAR step, independent of the render mode - the ATAR view's hit table.
    eventGroup.userData['atarHits'] = atarHits.map(
      (h, index): AtarHitRecord => ({
        index,
        trackID: h.trackID,
        pdgid: h.pdgid,
        time: h.time,
        edep: h.edep,
        x: (h.x0 + h.x1) / 2,
        y: (h.y0 + h.y1) / 2,
        z: (h.z0 + h.z1) / 2,
      }),
    );
    eventGroup.userData['atarStripHits'] = atarHits.map((h) => ({
      pxlID: h.pxlID,
      edep: h.edep,
      time: h.time,
      trackID: h.trackID,
      pdgid: h.pdgid,
    }));

    return eventGroup;
  }

  /**
   * Reads every top-level field for one event ("info", "init", "decay",
   * "atar", "tracker", "calo", "sipm", "upstream") and hands back the raw
   * decoded values as plain objects/arrays - unlike buildEventData(), which
   * only reads "tracker"/"atar" and turns them into a three.js Group of
   * lines, this is for a UI that wants to show the actual data (e.g. a
   * decay vertex's daughter list, a calo hit's real edep) rather than
   * render it. Field names aren't known ahead of time the way
   * buildEventData() knows its two field names upfront, so every RVec
   * collection in the tuple is patched up front rather than by name.
   *
   * Each top-level field is read via its own rntupleProcess() call, rather
   * than one call with every branch added, so that one field failing
   * doesn't lose the rest of the event. This matters in practice: some of
   * PIONEER's more exotic nested types - e.g. "decay"'s daughterMom, an
   * RVec of ROOT::Math vector objects (a collection of a custom class,
   * nested a level deeper than the flat-struct collections buildEventData()
   * reads) - hit a real limitation in jsroot's low-level RNTuple reader
   * (a TypeError inside CollectionReaderItem/CustomClassReaderItem.shift())
   * on some events. A field hitting that becomes an { __error } placeholder
   * (see DataInspectorPanel, which renders it as a warning) instead of
   * taking down the whole inspection.
   */
  async inspectEvent(rawSource: unknown, eventKey: string): Promise<Record<string, unknown>> {
    const file = rawSource as RootFile;
    const tuple = await file.readObject('sim;1');
    await readHeaderFooter(tuple);

    const entry = this.entryIndexByKey.get(eventKey);
    if (entry === undefined) {
      throw new Error(`No event found for key "${eventKey}" (call getEventList() first)`);
    }

    const fieldDescriptors = tuple.builder!.fieldDescriptors;
    const topLevelNames = fieldDescriptors
      .filter((field, i) => field.parentFieldId === i)
      .map((field) => field.fieldName);

    const restore = RntupleEventLoader.patchAllRVecs(fieldDescriptors);
    const data: Record<string, unknown> = {};
    try {
      for (const name of topLevelNames) {
        try {
          const selector = new TSelector();
          selector.addBranch(name, name);
          selector.Process = function () {
            data[name] = this.tgtobj[name];
          };
          await rntupleProcess(tuple, selector, { firstentry: entry, numentries: 1 });
        } catch (error) {
          data[name] = { __error: error instanceof Error ? error.message : String(error) };
        }
      }
    } finally {
      restore();
    }

    return data;
  }
}
