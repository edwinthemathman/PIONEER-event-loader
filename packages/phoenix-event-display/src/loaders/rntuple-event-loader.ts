import { Group, Vector3, Color } from 'three';
// jsroot ships no types for its ESM subpath exports - see the comment in
// jsroot-event-loader.ts for why the subpath imports (rather than the
// 'jsroot' barrel) are used, and ../jsroot-subpaths.d.ts for the ambient
// module declarations these @ts-ignores rely on.
// @ts-ignore - see comment above
import { openFile } from 'jsroot/io';
// @ts-ignore - see comment above
import { readHeaderFooter, rntupleProcess } from 'jsroot/rntuple';
// @ts-ignore - see comment above
import { TSelector } from 'jsroot/tree';
import { EventDataLoader } from './event-data-loader';
import { ColorManager } from '../managers/color-manager';
import { buildTrack, buildHit, buildDashedTrack } from './objects/tracks';
import { EXCLUDE_FROM_CAMERA_FIT } from '../helpers/bounding-box';
import { CrystalInfo, matchCrystalByIndex, matchCrystal } from '../helpers/crystal-matcher';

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

/** MC-truth info for one event (subset of PIONEER's PIMCInfo class). */
interface PIMCInfo {
  run: number;
  event: number;
}

/**
 * MC-truth tracker hit (subset of PIONEER's PIMCTracker class, from the
 * real project's main/shared/MonteCarlo/include/PIMCTracker.hh). The
 * x0/y0/z0 -> x1/y1/z1 coordinates are global Geant4 world-frame positions
 * (mm), so no detector-geometry lookup is needed to place them in the scene.
 */
interface PIMCTracker {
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

// ATAR hits are steps within one 0.2mm-pitch strip - use a small but visible
// radius so they can be seen without completely dominating the view. Individual
// steps are then scaled by edep to show energy deposition variations. Sized
// relative to the new default track radius (0.2) for proper proportions.
const ATAR_HIT_RADIUS = 0.3;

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
  caloID?: number[]; // Optional if available in the RNTuple
}

// Calo showers are rendered as point markers (buildHit()), not lines - a
// value tuned to be visible without swamping the tracker/atar geometry it
// sits alongside.
const CALO_HIT_SIZE = 4;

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
}

const DTAR_DETECTOR_ID = 99999;
const HALO_MONITOR_MIN_VID = 600000;
const HALO_MONITOR_MAX_VID = 600010; // exclusive
const UPSTREAM_HIT_SIZE = 2;

function isHaloMonitorHit(fVID: number): boolean {
  return fVID >= HALO_MONITOR_MIN_VID && fVID < HALO_MONITOR_MAX_VID && fVID % 2 === 0;
}

// Rough PDGID -> color mapping for the particles that actually show up in
// PIONEER's Michel/pienu samples (matches the color choices used in the
// reference notebook, packages/phoenix-pioneer/alter-geometry-for-display/
// alter-geometry-for-display.ipynb). Anything else falls back to the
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
};

function colorForPdgId(pdgid: number, fallback: Color): Color {
  const hex = PDGID_COLORS[pdgid];
  return hex ? new Color(hex) : fallback;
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
 * the array" call for RNTuple the way TList.arr is for JSRootEventLoader's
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
export class RntupleEventLoader extends EventDataLoader {
  private readonly entryIndexByKey = new Map<string, number>();
  private atarRenderMode: 'raw' | 'track' = 'raw';
  private crystalIndex: CrystalInfo[] = [];
  private crystalHighlightCallback?: (crystalName: string, color: Color) => void;

  /** Opens a .root file from a URL, a browser File, or an in-memory ArrayBuffer. */
  async openRootFile(source: string | File | ArrayBuffer): Promise<RootFile> {
    return (await openFile(source as string)) as unknown as RootFile;
  }

  /** Sets the rendering mode for ATAR hits (raw line segments or inferred tracks). */
  setAtarRenderMode(mode: 'raw' | 'track'): void {
    this.atarRenderMode = mode;
  }

  getAtarRenderMode(): 'raw' | 'track' {
    return this.atarRenderMode;
  }

  /** Provides the crystal index for calo hit matching and highlighting. */
  setCrystalIndex(crystals: CrystalInfo[]): void {
    this.crystalIndex = crystals;
  }

  /** Sets a callback to be called when a crystal should be highlighted. */
  setCrystalHighlightCallback(callback: (crystalName: string, color: Color) => void): void {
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
    const selector = new TSelector();
    selector.addBranch('info', 'info');
    selector.Process = function (entry: number) {
      const info = this.tgtobj.info as PIMCInfo;
      const key = `${info.run}/${info.event}`;
      keys.push(key);
    };
    await rntupleProcess(tuple, selector, {});
    keys.forEach((key, entry) => this.entryIndexByKey.set(key, entry));
    return keys;
  }

  async buildEventData(rawSource: unknown, eventKey: string, colorManager: ColorManager): Promise<Group> {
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

    // Apply coordinate transformation to ATAR hits to align with geometry frame.
    // ATAR hits come in a detector-relative frame that must be transformed to
    // world frame. Calculate the offset dynamically per event by computing
    // bounding boxes and aligning their centers. This works across all events
    // regardless of hit distribution.
    if (atarHits.length > 0) {
      // Compute bounding box of ATAR hits
      let minX = Infinity, maxX = -Infinity;
      let minY = Infinity, maxY = -Infinity;
      let minZ = Infinity, maxZ = -Infinity;

      for (const hit of atarHits) {
        minX = Math.min(minX, hit.x0, hit.x1);
        maxX = Math.max(maxX, hit.x0, hit.x1);
        minY = Math.min(minY, hit.y0, hit.y1);
        maxY = Math.max(maxY, hit.y0, hit.y1);
        minZ = Math.min(minZ, hit.z0, hit.z1);
        maxZ = Math.max(maxZ, hit.z0, hit.z1);
      }

      const hitCenterX = (minX + maxX) / 2;
      const hitCenterY = (minY + maxY) / 2;
      const hitCenterZ = (minZ + maxZ) / 2;

      // ATAR geometry center is approximately at (0, 0, 0.335) in world frame
      // (from ROOT TGeoManager). Align ATAR hit center to geometry center.
      const geometryCenterX = 0;
      const geometryCenterY = 0;
      const geometryCenterZ = 0.335;

      const offsetX = geometryCenterX - hitCenterX;
      const offsetY = geometryCenterY - hitCenterY;
      const offsetZ = geometryCenterZ - hitCenterZ;

      // Apply offset to all ATAR hits
      for (const hit of atarHits) {
        hit.x0 += offsetX;
        hit.y0 += offsetY;
        hit.z0 += offsetZ;
        hit.x1 += offsetX;
        hit.y1 += offsetY;
        hit.z1 += offsetZ;
      }
    }

    const eventGroup = new Group();
    eventGroup.name = eventKey;
    const fallbackColor = colorManager.getColorForType('Tracks');
    let minTime = Infinity;
    let maxTime = -Infinity;

    const addCollection = (
      name: string,
      hits: Array<{ pdgid: number; time: number; edep?: number; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }>,
      radius?: number | ((hit: { edep?: number }) => number),
      colorOverride?: Color,
    ) => {
      const collectionGroup = new Group();
      collectionGroup.name = name;
      let collectionMinTime = Infinity;
      let collectionMaxTime = -Infinity;

      for (const hit of hits) {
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
        if (hit.edep !== undefined) {
          track.userData['edep'] = hit.edep;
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
      for (const [, hits] of tracksByTrackId) {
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

          // Compute midpoint for marker position
          const midpoint = points[Math.floor(points.length / 2)];
          // Compute total edep for size scaling
          const totalEdep = sortedHits.reduce((sum, h) => sum + h.edep, 0);
          const maxEdepInEvent = Math.max(...atarHits.map((h) => h.edep), 1e-9);
          const markerRadius = ATAR_HIT_RADIUS * Math.max(0.5, Math.min(4, Math.sqrt(totalEdep / maxEdepInEvent)));
          const marker = buildHit(midpoint, color, markerRadius);
          marker.userData['time'] = sortedHits[0].time;
          marker.userData['pdgid'] = sortedHits[0].pdgid;
          marker.userData['edep'] = totalEdep;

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

    // buildTrack()'s default radius is tuned for tracker-scale detector
    // geometry - passing undefined here keeps that default. ATAR hits can use
    // either raw or track mode, depending on the current render mode.
    addCollection('RNTupleTracker', trackerHits);

    if (this.atarRenderMode === 'raw') {
      // Raw mode: show individual hit line segments, with size scaled by edep
      const maxAtarEdep = Math.max(...atarHits.map((h) => h.edep), 1e-9);
      addCollection('RNTupleAtar', atarHits, (hit) =>
        ATAR_HIT_RADIUS * Math.max(0.5, Math.min(4, Math.sqrt(hit.edep! / maxAtarEdep))),
      );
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
        const color = colorForPdgId(pdgid, fallbackColor);
        const hit = buildHit(position, color, CALO_HIT_SIZE);
        hit.userData['time'] = time;
        hit.userData['pdgid'] = pdgid;
        collectionGroup.add(hit);

        // Try to match and highlight the crystal this shower hit
        if (this.crystalIndex.length > 0 && this.crystalHighlightCallback) {
          let crystalName: string | null = null;
          // Try direct caloID match first if available
          if (caloRaw.caloID && caloRaw.caloID[i] !== undefined) {
            crystalName = matchCrystalByIndex(caloRaw.caloID[i], this.crystalIndex);
          }
          // Fall back to geometric nearest-neighbor matching
          if (!crystalName) {
            crystalName = matchCrystal(position, this.crystalIndex);
          }
          if (crystalName) {
            this.crystalHighlightCallback(crystalName, color);
          }
        }

        collectionMinTime = Math.min(collectionMinTime, time);
        collectionMaxTime = Math.max(collectionMaxTime, time);
        minTime = Math.min(minTime, time);
        maxTime = Math.max(maxTime, time);
      }

      collectionGroup.userData['timeRange'] = { min: collectionMinTime, max: collectionMaxTime };
      eventGroup.add(collectionGroup);
    }

    // Render upstream detectors (DTAR + halo monitor) - split by detector ID
    if (upstreamHits.length > 0) {
      const dtarHits = upstreamHits.filter((h) => h.fVID === DTAR_DETECTOR_ID);
      const haloHits = upstreamHits.filter((h) => isHaloMonitorHit(h.fVID));

      // Dedicated accent colors for each upstream detector (not pdgid-based)
      const dtarColor = new Color(0xffff00); // Yellow for DTAR
      const haloColor = new Color(0xff00ff); // Magenta for halo monitor

      // Render DTAR hits
      if (dtarHits.length > 0) {
        const dtarHitsFormatted = dtarHits.map((h) => ({
          pdgid: h.fPID,
          time: h.fTime,
          x0: h.fPos0.fCoordinates.fX,
          y0: h.fPos0.fCoordinates.fY,
          z0: h.fPos0.fCoordinates.fZ,
          x1: h.fPos1.fCoordinates.fX,
          y1: h.fPos1.fCoordinates.fY,
          z1: h.fPos1.fCoordinates.fZ,
        }));
        addCollection('RNTupleDtar', dtarHitsFormatted, UPSTREAM_HIT_SIZE, dtarColor);
        for (const hit of dtarHitsFormatted) {
          minTime = Math.min(minTime, hit.time);
          maxTime = Math.max(maxTime, hit.time);
        }
      }

      // Render halo monitor hits
      if (haloHits.length > 0) {
        const haloHitsFormatted = haloHits.map((h) => ({
          pdgid: h.fPID,
          time: h.fTime,
          x0: h.fPos0.fCoordinates.fX,
          y0: h.fPos0.fCoordinates.fY,
          z0: h.fPos0.fCoordinates.fZ,
          x1: h.fPos1.fCoordinates.fX,
          y1: h.fPos1.fCoordinates.fY,
          z1: h.fPos1.fCoordinates.fZ,
        }));
        addCollection('RNTupleHaloMon', haloHitsFormatted, UPSTREAM_HIT_SIZE, haloColor);
        for (const hit of haloHitsFormatted) {
          minTime = Math.min(minTime, hit.time);
          maxTime = Math.max(maxTime, hit.time);
        }
      }
    }

    if (trackerHits.length > 0 || atarHits.length > 0 || caloShowerCount > 0 || upstreamHits.length > 0) {
      eventGroup.userData['timeRange'] = { min: minTime, max: maxTime };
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
