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

interface RootTKey {
  fName: string;
  fClassName: string;
  fCycle: number;
}

interface RootFile {
  fKeys: RootTKey[];
}

/**
 * Opens a .root file and returns its raw key directory. Only used as a
 * probe: EventDisplayService.loadRootFile() opens a file with this before
 * checking isRNTupleFile() (see rntuple-event-loader.ts) to confirm it's a
 * real PIONEER RNTuple simulation file before handing it to
 * RntupleEventLoader - this app has no other ROOT event data format.
 */
export class JSRootEventLoader {
  /** Opens a .root file from a URL, a browser File (e.g. from a file input), or an in-memory ArrayBuffer. */
  async openRootFile(source: string | File | ArrayBuffer): Promise<RootFile> {
    return (await openFile(source as string)) as unknown as RootFile;
  }
}
