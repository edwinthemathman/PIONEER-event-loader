import { ColorManager } from '../src/managers/three-manager/color-manager';

// Mock jsroot's openFile so this test can verify buildEventData()'s
// TList/TEveTrack/TEvePointSet parsing without needing a real .root file
// or a browser. The fake file mirrors the real structure confirmed against
// upstream Phoenix's bundled tracks_hits.root sample: root-level TList
// keys named "tracks" and "hits", each holding objects with a flat `fP`
// coordinate array and a point count `fN`.
jest.mock('jsroot/io', () => ({
  openFile: jest.fn(),
}));

import { JSRootEventLoader } from '../src/loaders/jsroot-event-loader';

describe('JSRootEventLoader', () => {
  const fakeFile = {
    fKeys: [
      { fName: 'hits', fClassName: 'TList', fCycle: 1 },
      { fName: 'ProcessID0', fClassName: 'TProcessID', fCycle: 1 },
      { fName: 'tracks', fClassName: 'TList', fCycle: 1 },
    ],
    readObject: jest.fn(async (nameAndCycle: string) => {
      if (nameAndCycle.startsWith('tracks')) {
        return {
          arr: [
            { fN: 3, fP: [0, 0, 0, 10, 20, 30, 20, 40, 60] },
            { fN: 2, fP: [0, 0, 0, -10, -20, -30] },
          ],
        };
      }
      if (nameAndCycle.startsWith('hits')) {
        return {
          arr: [
            { fN: 2, fP: [1, 2, 3, 4, 5, 6] },
            { fN: 1, fP: [7, 8, 9] },
          ],
        };
      }
      throw new Error(`unexpected readObject call: ${nameAndCycle}`);
    }),
  };

  beforeEach(() => {
    fakeFile.readObject.mockClear();
  });

  it('lists the TList keys as event keys', () => {
    const loader = new JSRootEventLoader();
    expect(loader.getEventList(fakeFile)).toEqual(['hits', 'tracks']);
  });

  it('builds a ROOTTracks group from TEveTrack-like objects', async () => {
    const loader = new JSRootEventLoader();
    const group = await loader.buildEventData(fakeFile, 'tracks', new ColorManager());

    const tracksGroup = group.children.find((child) => child.name === 'ROOTTracks')!;
    expect(tracksGroup.children).toHaveLength(2);
  });

  it('builds a ROOTHits group of point clouds from TEvePointSet-like objects', async () => {
    const loader = new JSRootEventLoader();
    const group = await loader.buildEventData(fakeFile, 'hits', new ColorManager());

    const hitsGroup = group.children.find((child) => child.name === 'ROOTHits')!;
    expect(hitsGroup.children).toHaveLength(2);
  });

  it('only reads the lists it is configured to read', async () => {
    const loader = new JSRootEventLoader({ tracksListName: 'tracks' });
    const group = await loader.buildEventData(fakeFile, 'tracks', new ColorManager());

    expect(group.children.map((c) => c.name)).toEqual(['ROOTTracks']);
    expect(fakeFile.readObject).not.toHaveBeenCalledWith(expect.stringContaining('hits'));
  });
});
