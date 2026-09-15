import { ColorManager } from '../src/managers/color-manager';
import { EXCLUDE_FROM_CAMERA_FIT } from '../src/helpers/bounding-box';

// jsroot is ESM/`import.meta`-only and can't be transformed by Jest, so -
// same as jsroot-event-loader.spec.ts - real jsroot internals are never
// touched here. This fakes just enough of jsroot/rntuple + jsroot/tree's
// shape to exercise RntupleEventLoader's own logic: field-descriptor
// traversal (for the RVec-as-vector patch) and per-entry branch reading.
jest.mock('jsroot/io', () => ({
  openFile: jest.fn(),
}));

const FAKE_ENTRIES = [
  {
    info: { run: 1, event: 10 },
    tracker: [{ pdgid: 211, edep: 0.1, time: 1, x0: 0, y0: 0, z0: 0, x1: 1, y1: 1, z1: 1 }],
    atar: [],
  },
  {
    info: { run: 1, event: 20 },
    tracker: [
      { pdgid: -11, edep: 0.2, time: 5, x0: 2, y0: 2, z0: 2, x1: 3, y1: 3, z1: 3 },
      { pdgid: -13, edep: 0.3, time: 9, x0: 4, y0: 4, z0: 4, x1: 5, y1: 5, z1: 5 },
    ],
    // Earlier than any tracker hit in this event, and denser - mirrors the
    // real physics: ATAR sees the pion stop/decay first, the tracker only
    // sees the much-later escaping positron. Used to prove the combined
    // eventGroup.timeRange spans both collections, not just tracker's.
    atar: [
      { pxlID: 100000, pdgid: 211, trackID: 1, edep: 0.05, time: 0.1, dt: 0.01, x0: 0, y0: 0, z0: 0, x1: 0.2, y1: 0, z1: 0 },
      { pxlID: 100001, pdgid: -11, trackID: 3, edep: 0.02, time: 0.4, dt: 0.01, x0: 0.2, y0: 0, z0: 0, x1: 0.4, y1: 0, z1: 0 },
    ],
    // Struct-of-arrays, not an array of per-hit objects - mirrors how
    // PIMCCalo is actually written (a single MakeField<PIMCCalo>, not
    // RVec<PIMCCalo> like tracker/atar). Times deliberately span wider than
    // both tracker (5-9) and atar (0.1-0.4) to prove calo is folded into the
    // combined event time range too, not just its own collection's.
    calo: {
      pdgid: [22, -11],
      av_rad: [10, 20],
      av_theta: [Math.PI / 2, Math.PI / 2],
      av_phi: [0, Math.PI / 2],
      av_time: [0.05, 12],
    },
  },
  {
    info: { run: 1, event: 30 },
    tracker: [],
    // trackID 5 shows up in both atar and upstream (a halo particle that
    // *did* register in the ATAR); trackID 7 only shows up in upstream's
    // halo-monitor hits, making it a "missed the target" candidate.
    atar: [
      { pxlID: 100002, pdgid: 13, trackID: 5, edep: 0.03, time: 1, dt: 0.01, x0: 0, y0: 0, z0: 0, x1: 0.2, y1: 0, z1: 0 },
    ],
    // fPos0/fPos1 are nested ROOT::Math::PositionVector3D objects and fVID
    // is a raw Geant4 volume ID, not a flat fPos0_x / ASCII-char encoding -
    // both confirmed against real pienu_sim.root data (see PIMCUpstream's
    // doc comment in rntuple-event-loader.ts).
    upstream: [
      // DTAR hit (fVID=99999)
      {
        fPos0: { fCoordinates: { fX: 0, fY: 0, fZ: -50 } },
        fPos1: { fCoordinates: { fX: 0, fY: 0, fZ: -49 } },
        fTime: 0.5,
        fPID: 13,
        fVID: 99999,
        fTID: 5,
      },
      // Halo-monitor hit whose track also hit the ATAR - not a halo-only candidate
      {
        fPos0: { fCoordinates: { fX: 5, fY: 5, fZ: -200 } },
        fPos1: { fCoordinates: { fX: 5, fY: 5, fZ: -199 } },
        fTime: 0.2,
        fPID: 13,
        fVID: 600000,
        fTID: 5,
      },
      // Halo-monitor hit whose track never hit the ATAR - a halo-only candidate
      {
        fPos0: { fCoordinates: { fX: -5, fY: -5, fZ: -210 } },
        fPos1: { fCoordinates: { fX: -5, fY: -5, fZ: -209 } },
        fTime: 0.1,
        fPID: 211,
        fVID: 600002,
        fTID: 7,
      },
    ],
  },
];

jest.mock('jsroot/rntuple', () => ({
  readHeaderFooter: jest.fn(async (tuple: any) => {
    tuple.builder = {
      // parentFieldId === own index marks a top-level field, matching real
      // RNTuple field trees (see rntuple-event-loader.ts's patchAllRVecs).
      fieldDescriptors: [
        { fieldName: 'info', typeName: 'PIMCInfo', parentFieldId: 0 },
        { fieldName: 'tracker', typeName: 'ROOT::VecOps::RVec<PIMCTracker>', parentFieldId: 1 },
        { fieldName: 'atar', typeName: 'ROOT::VecOps::RVec<PIMCAtar>', parentFieldId: 2 },
        { fieldName: 'upstream', typeName: 'ROOT::VecOps::RVec<PIMCUpstream>', parentFieldId: 3 },
      ],
    };
  }),
  rntupleProcess: jest.fn(async (_tuple: any, selector: any, args: any) => {
    const first = args.firstentry ?? 0;
    const count = args.numentries ?? FAKE_ENTRIES.length;
    for (let i = first; i < Math.min(first + count, FAKE_ENTRIES.length); i++) {
      const entry = FAKE_ENTRIES[i] as Record<string, unknown>;
      selector.tgtobj = {};
      for (let b = 0; b < selector.numBranches(); b++) {
        const name = selector.nameOfBranch(b);
        selector.tgtobj[name] = entry[name];
      }
      selector.Process(i);
    }
  }),
}));

jest.mock('jsroot/tree', () => ({
  TSelector: class {
    tgtobj: Record<string, unknown> = {};
    private branches: string[] = [];
    addBranch(_branch: unknown, name: string) {
      this.branches.push(name);
    }
    numBranches() {
      return this.branches.length;
    }
    nameOfBranch(i: number) {
      return this.branches[i];
    }
    Process(_entry: number) {}
    Terminate(_result: boolean) {}
  },
}));

import { RntupleEventLoader, PDGID_COLORS } from '../src/loaders/rntuple-event-loader';

describe('RntupleEventLoader', () => {
  // buildEventData() re-reads the tuple via readObject('sim;1'), so the fake
  // file just needs to keep returning the same mutable fake-tuple object.
  const fakeTuple: Record<string, unknown> = {};
  const fakeFile = {
    fKeys: [{ fName: 'sim', fClassName: 'ROOT::RNTuple', fCycle: 1 }],
    readObject: jest.fn(async () => fakeTuple),
  };

  it('lists real run/event keys from the info field', async () => {
    const loader = new RntupleEventLoader();
    const keys = await loader.getEventList(fakeFile);
    expect(keys).toEqual(['1/10', '1/20', '1/30']);
  });

  it('builds a RNTupleTracker group with one track per tracker hit', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20', new ColorManager());

    const trackerGroup = group.children.find((child) => child.name === 'RNTupleTracker')!;
    expect(trackerGroup.children).toHaveLength(2);
  });

  it('tags each track with its hit time/pdgid', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20', new ColorManager());

    const trackerGroup = group.children.find((child) => child.name === 'RNTupleTracker')!;
    expect(trackerGroup.children.map((t) => t.userData['time'])).toEqual([5, 9]);
    expect(trackerGroup.children.map((t) => t.userData['pdgid'])).toEqual([-11, -13]);
  });

  it('builds a RNTupleAtar group with one track per atar hit', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20', new ColorManager());

    const atarGroup = group.children.find((child) => child.name === 'RNTupleAtar')!;
    expect(atarGroup.children).toHaveLength(2);
    expect(atarGroup.children.map((t) => t.userData['time'])).toEqual([0.1, 0.4]);
    expect(atarGroup.userData['timeRange']).toEqual({ min: 0.1, max: 0.4 });
  });

  it('reports the event time range across tracker, atar, and calo hits combined', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20', new ColorManager());

    // Tracker hits alone span 5-9; atar hits alone span 0.1-0.4; calo hits
    // alone span 0.05-12. The combined event range must cover all three -
    // this is the one thing a naive per-collection-only implementation
    // could get wrong, and it's exactly what makes the real pion/muon
    // timescale gap visible to the time scrubber and activity-scaled
    // playback.
    expect(group.userData['timeRange']).toEqual({ min: 0.05, max: 12 });
  });

  it('builds a RNTupleCalo group with one hit marker per calo shower, converting spherical to Cartesian', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20', new ColorManager());

    const caloGroup = group.children.find((child) => child.name === 'RNTupleCalo')!;
    expect(caloGroup.children).toHaveLength(2);
    expect(caloGroup.userData[EXCLUDE_FROM_CAMERA_FIT]).toBe(true);

    const [gamma, positron] = caloGroup.children as any[];
    // rad=10, theta=phi=pi/2 -> (10*sin(pi/2)*cos(0), 10*sin(pi/2)*sin(0), 10*cos(pi/2)) = (10, 0, 0)
    expect(gamma.position.x).toBeCloseTo(10);
    expect(gamma.position.y).toBeCloseTo(0);
    expect(gamma.position.z).toBeCloseTo(0);
    expect(gamma.userData['time']).toBe(0.05);
    expect(gamma.userData['pdgid']).toBe(22);

    // rad=20, theta=phi=pi/2 -> (20*sin(pi/2)*cos(pi/2), 20*sin(pi/2)*sin(pi/2), 20*cos(pi/2)) = (0, 20, 0)
    expect(positron.position.x).toBeCloseTo(0);
    expect(positron.position.y).toBeCloseTo(20);
    expect(positron.position.z).toBeCloseTo(0);
    expect(positron.userData['time']).toBe(12);
    expect(positron.userData['pdgid']).toBe(-11);

    expect(caloGroup.userData['timeRange']).toEqual({ min: 0.05, max: 12 });
  });

  it('colors tracks by pdgid', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20', new ColorManager());

    const trackerGroup = group.children.find((child) => child.name === 'RNTupleTracker')!;
    const [positron, muon] = trackerGroup.children as any[];
    expect(positron.material.color.getHexString()).toBe('ff5c8a');
    expect(muon.material.color.getHexString()).toBe('2754f5');
    // PDGID_COLORS is exported for UI code (e.g. a species legend) to reuse
    // the exact same swatch colors rather than duplicating this table.
    expect(PDGID_COLORS[-11]).toBe('#ff5c8a');
    expect(PDGID_COLORS[-13]).toBe('#2754f5');
  });

  it('inspects every top-level field of an event, not just tracker', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const data = await loader.inspectEvent(fakeFile, '1/20');

    expect(data['info']).toEqual({ run: 1, event: 20 });
    expect(data['tracker']).toHaveLength(2);
    expect((data['tracker'] as Array<Record<string, unknown>>)[0]).toMatchObject({ pdgid: -11, edep: 0.2 });
  });

  it('keeps every other field readable when one field throws', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);

    const rntuple = jest.requireMock('jsroot/rntuple') as { rntupleProcess: jest.Mock };
    const original = rntuple.rntupleProcess.getMockImplementation()!;
    rntuple.rntupleProcess.mockImplementation(async (tuple: any, selector: any, args: any) => {
      if (selector.nameOfBranch(0) === 'tracker') {
        throw new Error('simulated jsroot RNTuple reader failure');
      }
      return original(tuple, selector, args);
    });

    const data = await loader.inspectEvent(fakeFile, '1/20');

    expect(data['info']).toEqual({ run: 1, event: 20 });
    expect(data['tracker']).toEqual({ __error: 'simulated jsroot RNTuple reader failure' });

    rntuple.rntupleProcess.mockImplementation(original);
  });

  it('splits upstream hits into RNTupleDtar and RNTupleHaloMon by fVID', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/30', new ColorManager());

    const dtarGroup = group.children.find((child) => child.name === 'RNTupleDtar')!;
    const haloGroup = group.children.find((child) => child.name === 'RNTupleHaloMon')!;

    expect(dtarGroup).toBeDefined();
    expect(dtarGroup.children).toHaveLength(1);
    expect(haloGroup).toBeDefined();
    expect(haloGroup.children).toHaveLength(2);
  });

  it('colors DTAR and halo-monitor hits with a fixed accent color, not by pdgid', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/30', new ColorManager());

    const dtarGroup = group.children.find((child) => child.name === 'RNTupleDtar')!;
    const haloGroup = group.children.find((child) => child.name === 'RNTupleHaloMon')!;

    // The two halo-monitor hits have different pdgids (13 and 211) but must
    // still share the same accent color, since the useful signal here is
    // which detector was hit, not particle species.
    const [dtarHit] = dtarGroup.children as any[];
    const [haloHit1, haloHit2] = haloGroup.children as any[];
    expect(haloHit1.material.color.getHex()).toBe(haloHit2.material.color.getHex());
    // DTAR and halo accent colors must be distinct from each other.
    expect(dtarHit.material.color.getHex()).not.toBe(haloHit1.material.color.getHex());
  });

  it('computes haloTrackIds as halo-monitor tracks that never hit the ATAR', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/30', new ColorManager());

    // trackID 5 hit both the halo monitor and the ATAR - not a candidate.
    // trackID 7 only hit the halo monitor - a genuine "missed the target" candidate.
    expect(group.userData['haloTrackIds']).toEqual(new Set([7]));
  });

  it('handles events with no upstream field gracefully', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20', new ColorManager());

    expect(group.children.find((child) => child.name === 'RNTupleDtar')).toBeUndefined();
    expect(group.children.find((child) => child.name === 'RNTupleHaloMon')).toBeUndefined();
    expect(group.userData['haloTrackIds']).toEqual(new Set());
  });
});
