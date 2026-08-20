import { Group, Vector3 } from 'three';
// Imported from the dedicated 'jsroot/io' subpath (not the 'jsroot' barrel,
// which re-exports GUI/painter modules that pull in a jsdom dependency -
// fine in Node/Jest, but esbuild chokes on jsdom's Node-only imports when
// bundling for the browser). jsroot only publishes types for the barrel
// entry point, not this subpath, so the import is untyped here - the
// ambient `declare module 'jsroot/io'` in ../jsroot-subpaths.d.ts covers
// this package's own standalone build; the ts-ignore covers consumers
// (like the Angular app) that compile this file as part of their own
// program without picking up that ambient declaration.
// @ts-ignore - see comment above
import { openFile } from 'jsroot/io';
import { EventDataLoader } from './event-data-loader';
import { ColorManager } from '../managers/color-manager';
import { buildTrack, buildPointCloud } from './objects/tracks';

/**
 * Names of the top-level ROOT keys (TList objects) holding track and hit
 * data. Confirmed against a real sample bundled by upstream Phoenix
 * (HSF/phoenix `assets/files/root/tracks_hits.root`): the file has no
 * TTree at all - it stores two TList objects at its root, one named
 * "tracks" (a list of TEveTrack objects) and one named "hits" (a list of
 * TEvePointSet objects). Both object types carry their point coordinates
 * in a flat `fP` array of `[x0,y0,z0, x1,y1,z1, ...]` with `fN` points.
 * These names default to that convention but can be overridden for ROOT
 * files that used different key names.
 */
export interface RootEveListNames {
  tracksListName?: string;
  hitsListName?: string;
}

interface RootTKey {
  fName: string;
  fClassName: string;
  fCycle: number;
}

interface RootEveObject {
  /** Number of points. */
  fN: number;
  /** Flat point coordinate array, length fN * 3. */
  fP: ArrayLike<number>;
}

interface RootTList {
  arr: RootEveObject[];
}

interface RootFile {
  fKeys: RootTKey[];
  readObject(nameAndCycle: string): Promise<RootTList>;
}

// fP is one flat array shared by every point: [x0,y0,z0, x1,y1,z1, ...],
// so point i's coordinates live at offsets i*3, i*3+1, i*3+2. fN tells us
// how many points are actually in there (fP itself carries no length hint
// beyond its raw array size).
function flatPointsToVector3(obj: RootEveObject): Vector3[] {
  const points: Vector3[] = [];
  for (let i = 0; i < obj.fN; i++) {
    points.push(new Vector3(obj.fP[i * 3], obj.fP[i * 3 + 1], obj.fP[i * 3 + 2]));
  }
  return points;
}

/**
 * Reads event data directly from a ROOT file in the browser, via the
 * `jsroot` npm package (matches upstream Phoenix's jsroot-event-loader.ts,
 * which also parses .root client-side with no backend service).
 *
 * There is no universal ROOT event schema - a ROOT file can store a TTree
 * of flat branches, or (as with the real sample this was built and tested
 * against) a TList of TEveTrack/TEvePointSet objects. This loader supports
 * the latter, which is what upstream Phoenix itself bundles as a demo file.
 */
export class JSRootEventLoader extends EventDataLoader {
  constructor(private readonly listNames: RootEveListNames = { tracksListName: 'tracks', hitsListName: 'hits' }) {
    super();
  }

  /** Opens a .root file from a URL, a browser File (e.g. from a file input), or an in-memory ArrayBuffer. */
  async openRootFile(source: string | File | ArrayBuffer): Promise<RootFile> {
    return (await openFile(source as string)) as unknown as RootFile;
  }

  /**
   * ROOT files in this TEve-list format don't carry run/event numbers -
   * the whole file is a single event snapshot, so this returns one
   * synthetic key naming the file's top-level TList objects.
   */
  getEventList(rawSource: unknown): string[] {
    const file = rawSource as RootFile;
    return file.fKeys.filter((key) => key.fClassName === 'TList').map((key) => key.fName);
  }

  async buildEventData(rawSource: unknown, eventKey: string, colorManager: ColorManager): Promise<Group> {
    const file = rawSource as RootFile;
    const eventGroup = new Group();
    eventGroup.name = eventKey;

    // Tracks and hits are two independent, optionally-present lists - a
    // caller can construct this loader with only one of the two list names
    // configured (see the "only reads the lists it's configured to read"
    // test), so each block below is skipped entirely if its name is unset.
    if (this.listNames.tracksListName) {
      // ";1" is the ROOT "cycle" suffix - these root-level TLists are
      // always written once, so the cycle is always 1.
      const tracksList = await file.readObject(`${this.listNames.tracksListName};1`);
      const collectionGroup = new Group();
      collectionGroup.name = 'ROOTTracks';
      for (const trackObject of tracksList.arr) {
        const points = flatPointsToVector3(trackObject);
        // A line needs at least two points to be drawable - skip anything
        // degenerate rather than crashing on it.
        if (points.length >= 2) {
          collectionGroup.add(buildTrack(points, colorManager.getColorForType('Tracks')));
        }
      }
      eventGroup.add(collectionGroup);
    }

    if (this.listNames.hitsListName) {
      const hitsList = await file.readObject(`${this.listNames.hitsListName};1`);
      const collectionGroup = new Group();
      collectionGroup.name = 'ROOTHits';
      for (const hitObject of hitsList.arr) {
        const points = flatPointsToVector3(hitObject);
        // Hits are rendered as a point cloud rather than a connected line -
        // there's no minimum point count since each point stands alone.
        collectionGroup.add(buildPointCloud(points, colorManager.getColorForType('Hits')));
      }
      eventGroup.add(collectionGroup);
    }

    return eventGroup;
  }
}
