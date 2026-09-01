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
import { buildTrack } from './objects/tracks';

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
 * real project's main/shared/MonteCarlo/include/PIMCTracker.hh). Unlike
 * PIMCAtar, these x0/y0/z0 -> x1/y1/z1 coordinates are already global, so
 * no detector-geometry lookup is needed to place them in the scene.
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
 * Renders only the "tracker" collection (RVec<PIMCTracker>) for now: the
 * real bundled files don't actually contain a "track" field despite
 * main.zip's current C++ source writing one (checked directly against the
 * files' own field tree - either they were produced by a different build or
 * it's conditionally written), and "atar" hits are strip-relative, needing
 * a PIGeoHeader geometry lookup this app doesn't implement yet.
 */
export class RntupleEventLoader extends EventDataLoader {
  private readonly entryIndexByKey = new Map<string, number>();

  /** Opens a .root file from a URL, a browser File, or an in-memory ArrayBuffer. */
  async openRootFile(source: string | File | ArrayBuffer): Promise<RootFile> {
    return (await openFile(source as string)) as unknown as RootFile;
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
   * The fix: relabel the field's typeName in place (must mutate the actual
   * descriptor object in fieldDescriptors, not a clone - findColumns()/
   * findChildFields() key off object identity within that array) so
   * addFieldReading()'s existing, already-correct std::vector handling
   * applies. Verified against real michel_sim.root/pienu_sim.root data
   * (30 entries, crossing cluster boundaries, zero errors).
   */
  private static patchRVecAsVector(fieldDescriptors: RootFieldDescriptor[], fieldName: string): () => void {
    const index = fieldDescriptors.findIndex((field, i) => field.parentFieldId === i && field.fieldName === fieldName);
    if (index < 0) {
      return () => {};
    }
    const field = fieldDescriptors[index];
    const original = field.typeName;
    if (original.startsWith('ROOT::VecOps::RVec<')) {
      field.typeName = `std::vector<${original.slice('ROOT::VecOps::RVec<'.length, -1)}>`;
    }
    return () => {
      field.typeName = original;
    };
  }

  /**
   * Same fix as patchRVecAsVector(), applied to every RVec field in the
   * tuple at once rather than one named field - inspectEvent() reads every
   * top-level field generically (it doesn't know their names ahead of time
   * the way buildEventData() knows to ask for "tracker"), so every
   * collection needs the same relabeling before rntupleProcess() can decode
   * any of them as per-entry arrays.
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

    const restoreTracker = RntupleEventLoader.patchRVecAsVector(tuple.builder!.fieldDescriptors, 'tracker');
    let hits: PIMCTracker[] = [];
    try {
      const selector = new TSelector();
      selector.addBranch('tracker', 'tracker');
      selector.Process = function () {
        hits = this.tgtobj.tracker as PIMCTracker[];
      };
      await rntupleProcess(tuple, selector, { firstentry: entry, numentries: 1 });
    } finally {
      restoreTracker();
    }

    const eventGroup = new Group();
    eventGroup.name = eventKey;

    const collectionGroup = new Group();
    collectionGroup.name = 'RNTupleTracker';
    const fallbackColor = colorManager.getColorForType('Tracks');
    let minTime = Infinity;
    let maxTime = -Infinity;

    for (const hit of hits) {
      const points = [new Vector3(hit.x0, hit.y0, hit.z0), new Vector3(hit.x1, hit.y1, hit.z1)];
      const track = buildTrack(points, colorForPdgId(hit.pdgid, fallbackColor));
      track.userData['time'] = hit.time;
      track.userData['pdgid'] = hit.pdgid;
      collectionGroup.add(track);
      minTime = Math.min(minTime, hit.time);
      maxTime = Math.max(maxTime, hit.time);
    }

    if (hits.length > 0) {
      collectionGroup.userData['timeRange'] = { min: minTime, max: maxTime };
      eventGroup.userData['timeRange'] = { min: minTime, max: maxTime };
    }

    eventGroup.add(collectionGroup);
    return eventGroup;
  }

  /**
   * Reads every top-level field for one event ("info", "init", "decay",
   * "atar", "tracker", "calo", "sipm", "upstream") and hands back the raw
   * decoded values as plain objects/arrays - unlike buildEventData(), which
   * only reads "tracker" and turns it into three.js Group of lines, this is
   * for a UI that wants to show the actual data (e.g. a hit's real edep/
   * time/pdgid, a decay vertex's daughter list) rather than render it.
   * Field names aren't known ahead of time the way buildEventData() knows
   * to ask for "tracker", so every RVec collection in the tuple is patched
   * up front rather than one at a time.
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
