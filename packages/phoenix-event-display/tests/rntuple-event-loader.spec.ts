import { EXCLUDE_FROM_CAMERA_FIT } from '../src/helpers/bounding-box';

// jsroot is ESM/`import.meta`-only and can't be transformed by Jest, so -
// as in the other specs - real jsroot internals are never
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
    // type: Pidar (bit 5) + Mudar (bit 13) + PositronInFid (bit 50) - the
    // last is above 32 bits, where JS bitwise operators would silently fail.
    info: { run: 1, event: 20, type: 2 ** 50 + 2 ** 13 + 2 ** 5, hasPositronStop: true, positronStopX: 1, positronStopY: 2, positronStopZ: 3 },
    init: [{ pdgid: 211, vtx_x: 0, vtx_y: 0, vtx_z: -500, mom_x: 0, mom_y: 0, mom_z: 65, time: 0 }],
    // Decay times sit inside the hits' 0.05-12 ns span so the combined
    // timeRange assertion below is unaffected.
    decay: [
      {
        motherPDGID: 211,
        motherTID: 1,
        time: 0.2,
        posX: 0,
        posY: 0,
        posZ: 0,
        daughterPDGID: [-13, 14],
        daughterTID: [3, 2],
        daughterMom: [{ fCoordinates: { fX: 0, fY: 0, fZ: 29.8 } }, { fCoordinates: { fX: 0, fY: 0, fZ: -29.8 } }],
      },
      {
        motherPDGID: -13,
        motherTID: 3,
        time: 8,
        posX: 0.5,
        posY: 0,
        posZ: 0.1,
        daughterPDGID: [-11, 12, -14],
        daughterTID: [6, 4, 5],
        daughterMom: [
          { fCoordinates: { fX: 40, fY: 0, fZ: 0 } },
          { fCoordinates: { fX: -20, fY: 5, fZ: 0 } },
          { fCoordinates: { fX: -20, fY: -5, fZ: 0 } },
        ],
      },
    ],
    track: [
      {
        pdgid: -11,
        trackID: 6,
        parentID: 3,
        parentProcess: 6201,
        pre_x: 0.5,
        pre_y: 0,
        pre_z: 0.1,
        pre_time: 8,
        processID: [2002, 2002],
        edep: [0.1, 0.1],
        post_x: [1, 2],
        post_y: [0, 0],
        post_z: [0.1, 0.1],
        post_px: [40, 39],
        post_py: [0, 0],
        post_pz: [0, 0],
        postTime: [8.01, 8.02],
      },
    ],
    tracker: [
      { pdgid: -11, trackID: 6, edep: 0.2, time: 5, x0: 2, y0: 2, z0: 2, x1: 3, y1: 3, z1: 3 },
      { pdgid: -13, trackID: 3, edep: 0.3, time: 9, x0: 4, y0: 4, z0: 4, x1: 5, y1: 5, z1: 5 },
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
      caloID: [300010, 300011],
      trackid: [17, 6],
      Edep: [0.51, 34.5],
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
        { fieldName: 'init', typeName: 'ROOT::VecOps::RVec<PIMCInit>', parentFieldId: 4 },
        { fieldName: 'decay', typeName: 'ROOT::VecOps::RVec<PIMCDecay>', parentFieldId: 5 },
        { fieldName: 'track', typeName: 'ROOT::VecOps::RVec<PIMCTrack>', parentFieldId: 6 },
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
    readObject: jest.fn(async (name: string) =>
      name === 'MCRunHeader' ? { processes: [{ first: 6201, second: 'Decay' }] } : fakeTuple,
    ),
  };

  it('lists real run/event keys from the info field', async () => {
    const loader = new RntupleEventLoader();
    const keys = await loader.getEventList(fakeFile);
    expect(keys).toEqual(['1/10', '1/20', '1/30']);
  });

  it('builds a RNTupleTracker group with one track per tracker hit', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20');

    const trackerGroup = group.children.find((child) => child.name === 'RNTupleTracker')!;
    expect(trackerGroup.children).toHaveLength(2);
  });

  it('tags each track with its hit time/pdgid', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20');

    const trackerGroup = group.children.find((child) => child.name === 'RNTupleTracker')!;
    expect(trackerGroup.children.map((t) => t.userData['time'])).toEqual([5, 9]);
    expect(trackerGroup.children.map((t) => t.userData['pdgid'])).toEqual([-11, -13]);
  });

  it('records which raw RNTuple record each hit came from', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20');

    const raw = (name: string) => group.children.find((child) => child.name === name)!.children.map((c) => c.userData['raw']);
    expect(raw('RNTupleTracker')).toEqual([
      { field: 'tracker', index: 0 },
      { field: 'tracker', index: 1 },
    ]);
    expect(raw('RNTupleAtar')).toEqual([
      { field: 'atar', index: 0 },
      { field: 'atar', index: 1 },
    ]);
    expect(raw('RNTupleCalo').every((r) => r.field === 'calo' && Number.isInteger(r.index))).toBe(true);
    const truth = group.children.find((child) => child.name === 'RNTupleTruth')!;
    expect(truth.children.some((c) => c.userData['truthKind'] === 'decay vertex' && c.userData['raw'].field === 'decay')).toBe(true);
  });

  it('builds a RNTupleAtar group with one track per atar hit', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20');

    const atarGroup = group.children.find((child) => child.name === 'RNTupleAtar')!;
    expect(atarGroup.children).toHaveLength(2);
    expect(atarGroup.children.map((t) => t.userData['time'])).toEqual([0.1, 0.4]);
    expect(atarGroup.userData['timeRange']).toEqual({ min: 0.1, max: 0.4 });
  });

  it('keeps a render-mode-independent ATAR hit table at each step midpoint', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/30');
    expect(group.userData['atarHits']).toEqual([{ index: 0, trackID: 5, pdgid: 13, time: 1, edep: 0.03, x: 0.1, y: 0, z: 0 }]);
  });

  it('reports the event time range across tracker, atar, and calo hits combined', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20');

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
    const group = await loader.buildEventData(fakeFile, '1/20');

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
    const group = await loader.buildEventData(fakeFile, '1/20');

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

    expect(data['info']).toMatchObject({ run: 1, event: 20 });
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

    expect(data['info']).toMatchObject({ run: 1, event: 20 });
    expect(data['tracker']).toEqual({ __error: 'simulated jsroot RNTuple reader failure' });

    rntuple.rntupleProcess.mockImplementation(original);
  });

  it('splits upstream hits into RNTupleDtar and RNTupleHaloMon by fVID', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/30');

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
    const group = await loader.buildEventData(fakeFile, '1/30');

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
    const group = await loader.buildEventData(fakeFile, '1/30');

    // trackID 5 hit both the halo monitor and the ATAR - not a candidate.
    // trackID 7 only hit the halo monitor - a genuine "missed the target" candidate.
    expect(group.userData['haloTrackIds']).toEqual(new Set([7]));
  });

  it('tags hits in every detector with trackID (and calo/atar extras) for cross-detector linking', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20');

    const byName = (name: string) => group.children.find((child) => child.name === name)!;
    expect(byName('RNTupleTracker').children.map((h) => h.userData['trackID'])).toEqual([6, 3]);
    expect(byName('RNTupleAtar').children.map((h) => h.userData['trackID'])).toEqual([1, 3]);
    expect(byName('RNTupleAtar').children.map((h) => h.userData['pxlID'])).toEqual([100000, 100001]);
    const calo = byName('RNTupleCalo').children;
    expect(calo.map((h) => h.userData['trackID'])).toEqual([17, 6]);
    expect(calo.map((h) => h.userData['edep'])).toEqual([0.51, 34.5]);
    expect(calo.map((h) => h.userData['caloID'])).toEqual([300010, 300011]);

    const upstream = await loader.buildEventData(fakeFile, '1/30');
    const dtar = upstream.children.find((child) => child.name === 'RNTupleDtar')!;
    expect(dtar.children[0].userData['trackID']).toBe(5);
  });

  it('builds the truth overlay, trajectories, particle index and event summary from init/decay/track/info', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20');

    const truthGroup = group.children.find((child) => child.name === 'RNTupleTruth')!;
    expect(truthGroup).toBeDefined();
    expect(truthGroup.userData[EXCLUDE_FROM_CAMERA_FIT]).toBe(true);
    const kinds = truthGroup.children.map((c) => c.userData['truthKind']);
    expect(kinds.filter((k) => k === 'decay vertex')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'momentum')).toHaveLength(2); // neutrinos get no arrow
    expect(kinds).not.toContain('positron stop');

    const trajectories = group.children.find((child) => child.name === 'RNTupleTrajectories')!;
    const positronTrajectory = trajectories.children.find((c) => c.userData['trackID'] === 6)!;
    expect(positronTrajectory.userData['process']).toBe('Decay'); // via MCRunHeader.processes

    const particles = group.userData['particles'] as Map<number, { origin: string }>;
    expect(particles.get(6)!.origin).toBe('from μ⁺ decay at 8.0 ns');

    expect(group.userData['truth']).toMatchObject({
      typeFlags: ['Pidar', 'Mudar', 'PositronInFid'],
      decays: [{ motherTID: 1, time: 0.2 }, { motherTID: 3, time: 8 }],
      positronStop: { x: 1, y: 2, z: 3 },
    });
  });

  it('omits truth collections for events with no truth records', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/10');

    expect(group.children.find((child) => child.name === 'RNTupleTruth')).toBeUndefined();
    expect(group.children.find((child) => child.name === 'RNTupleTrajectories')).toBeUndefined();
    expect(group.userData['truth']).toMatchObject({ typeFlags: [], decays: [], positronStop: null });
  });

  it('still renders hits when a truth field fails to read (e.g. the jsroot daughterMom reader bug)', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);

    const rntuple = jest.requireMock('jsroot/rntuple') as { rntupleProcess: jest.Mock };
    const original = rntuple.rntupleProcess.getMockImplementation()!;
    rntuple.rntupleProcess.mockImplementation(async (tuple: any, selector: any, args: any) => {
      if (selector.nameOfBranch(0) === 'decay') {
        throw new Error('simulated CollectionReaderItem.shift() failure');
      }
      return original(tuple, selector, args);
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const group = await loader.buildEventData(fakeFile, '1/20');
      expect(group.children.find((child) => child.name === 'RNTupleTracker')!.children).toHaveLength(2);
      // init still read - the primary vertex survives, decay-derived parts don't.
      const truthGroup = group.children.find((child) => child.name === 'RNTupleTruth')!;
      expect(truthGroup.children.map((c) => c.userData['truthKind'])).not.toContain('decay vertex');
      expect(group.userData['truth']).toMatchObject({ decays: [] });
    } finally {
      rntuple.rntupleProcess.mockImplementation(original);
      warn.mockRestore();
    }
  });

  it('reads truth fields in one sequential pass from entry 0, never by seeking', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const rntuple = jest.requireMock('jsroot/rntuple') as { rntupleProcess: jest.Mock };
    rntuple.rntupleProcess.mockClear();

    await loader.buildEventData(fakeFile, '1/20');
    await loader.buildEventData(fakeFile, '1/30');

    const truthCalls = rntuple.rntupleProcess.mock.calls.filter(([, selector]) =>
      ['init', 'decay', 'track'].includes(selector.nameOfBranch(0)),
    );
    // Cached per file: three passes total for two events, none with firstentry.
    expect(truthCalls).toHaveLength(3);
    truthCalls.forEach(([, , args]) => expect(args.firstentry).toBeUndefined());
  });

  it('sums calo energy per crystal and lights each crystal once, with its earliest time and a log-scale fraction', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const { Mesh, Vector3 } = jest.requireActual('three');
    // Only crystal 300010 is in the index; shower 2's caloID (300011) isn't,
    // so it falls back to the nearest centroid - the same crystal. Its
    // energy must add to the first shower's, not overwrite it.
    const crystal = { volumeId: 300010, centroid: new Vector3(5, 10, 0), mesh: new Mesh() };
    loader.setCrystalIndex([crystal]);
    const calls: Array<[unknown, { edep: number; time: number; fraction: number }]> = [];
    loader.setCrystalHighlightCallback((c, energy) => calls.push([c, energy]));

    const group = await loader.buildEventData(fakeFile, '1/20');

    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(crystal);
    expect(calls[0][1].edep).toBeCloseTo(0.51 + 34.5);
    expect(calls[0][1].time).toBe(0.05);
    expect(calls[0][1].fraction).toBeCloseTo(1);
    expect(group.userData['caloCrystals']).toEqual([expect.objectContaining({ caloID: 300010 })]);

    // Shower markers scale with energy: the 34.5 MeV positron's is bigger.
    const [gamma, positron] = group.children.find((c) => c.name === 'RNTupleCalo')!.children as any[];
    gamma.geometry.computeBoundingSphere();
    positron.geometry.computeBoundingSphere();
    expect(positron.geometry.boundingSphere.radius).toBeGreaterThan(gamma.geometry.boundingSphere.radius);
  });

  it('handles events with no upstream field gracefully', async () => {
    const loader = new RntupleEventLoader();
    await loader.getEventList(fakeFile);
    const group = await loader.buildEventData(fakeFile, '1/20');

    expect(group.children.find((child) => child.name === 'RNTupleDtar')).toBeUndefined();
    expect(group.children.find((child) => child.name === 'RNTupleHaloMon')).toBeUndefined();
    expect(group.userData['haloTrackIds']).toEqual(new Set());
  });
});
