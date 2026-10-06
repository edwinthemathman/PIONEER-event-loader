import { BoxGeometry, Mesh, MeshLambertMaterial, Vector3 } from 'three';

const xyz = (x: number, y: number, z: number) => ({ fCoordinates: { fX: x, fY: y, fZ: z } });

// Two reco entries shaped like real michel_rec.root output. Reco dropped
// sim entry 1, so entries map to sim entries 0 and 2.
const FAKE_REC = [
  {
    _Event_mc_info: { simIndex: [0], tOffset: [-4] },
    _Event_atar_fr: [
      // Front strip 100050 measures x; y is the −1e9 "unmeasured" sentinel.
      { fObsTime: 4, fObsPos: xyz(0.1, -1e9, -0.0695), fObsEdep: 0.2, fVID: 100050, fTID: 1, fPID: 211 },
      { fObsTime: 40, fObsPos: xyz(-1e9, -0.1, 0.0695), fObsEdep: 0.1, fVID: 100149, fTID: 3, fPID: -13 },
    ],
    _Event_lyso_fr: [{ fPosition: xyz(120, 0, 80), fEdep: 2.3, fTime: 198, fVID: 300027 }],
    _Event_lyso_cluster: [{ fPosition: xyz(125, -28, 76), fEdep: 37.8, fTime: 197.5, fHitIndices: [0] }],
    _Event_tracklets: [
      { fPID: 211, fAtarHits: [0], fObservedTime: 4, fIsHighIonising: true },
      { fPID: -13, fAtarHits: [1], fObservedTime: 40, fIsHighIonising: true },
    ],
    _Event_summary_realistic: [{ fSummedCaloEnergy: 37.8, fAtarEnergy: 3.8, fTotalEnergy: 41.5, fTimeDelay: 197 }],
  },
  {
    _Event_mc_info: { simIndex: [2], tOffset: [-3] },
    _Event_atar_fr: [],
    _Event_lyso_fr: [],
    _Event_lyso_cluster: [],
    _Event_tracklets: [],
    _Event_summary_realistic: [],
  },
];

const descriptors = [
  { fieldName: '_Event_mc_info', typeName: 'PIDERInfo' },
  { fieldName: '_Event_atar_fr', typeName: 'ROOT::VecOps::RVec<PIRECTrackletHit>' },
  { fieldName: 'fDetType', typeName: 'PIDetectorType' },
  { fieldName: '_0', typeName: 'PIRECAtarPattern::MudifNess' },
];

jest.mock('jsroot/io', () => ({
  openFile: jest.fn(async () => ({ readObject: async () => ({}) })),
}));
jest.mock('jsroot/rntuple', () => ({
  readHeaderFooter: jest.fn(async (tuple: any) => {
    tuple.builder = { fieldDescriptors: descriptors.map((d) => ({ ...d })) };
  }),
  rntupleProcess: jest.fn(async (_tuple: any, selector: any, args: any) => {
    expect(args.firstentry).toBeUndefined(); // the nested-collection seek bug: never seek
    FAKE_REC.forEach((entry: Record<string, unknown>, i) => {
      selector.tgtobj = {};
      for (let b = 0; b < selector.numBranches(); b++) {
        selector.tgtobj[selector.nameOfBranch(b)] = entry[selector.nameOfBranch(b)];
      }
      selector.Process(i);
    });
  }),
}));
jest.mock('jsroot/tree', () => ({
  TSelector: class {
    tgtobj: Record<string, unknown> = {};
    private branches: string[] = [];
    addBranch(_b: unknown, name: string) {
      this.branches.push(name);
    }
    numBranches() {
      return this.branches.length;
    }
    nameOfBranch(i: number) {
      return this.branches[i];
    }
    Process(_entry: number) {}
  },
}));

import { RecoFile, buildRecoCollection, patchRecoFieldTypes, summarizeReco } from '../src/loaders/rntuple-reco-loader';

describe('patchRecoFieldTypes', () => {
  it('relabels RVecs as std::vector and enums as std::atomic, so jsroot 7.11.1 can decode them', () => {
    const fields = descriptors.map((d) => ({ ...d }));
    patchRecoFieldTypes(fields);
    expect(fields.map((f) => f.typeName)).toEqual([
      'PIDERInfo',
      'std::vector<PIRECTrackletHit>',
      'std::atomic<PIDetectorType>',
      'std::atomic<PIRECAtarPattern::MudifNess>',
    ]);
  });
});

describe('RecoFile', () => {
  it('reads every entry in one sequential pass and indexes them by sim entry', async () => {
    const reco = await RecoFile.open('michel_rec.root');
    expect(reco.size).toBe(2);
    expect(reco.eventForSimEntry(0)!.atarHits).toHaveLength(2);
    expect(reco.eventForSimEntry(1)).toBeUndefined(); // dropped by reco's selection
    expect(reco.eventForSimEntry(2)!.tOffset).toBe(-3);
  });
});

describe('buildRecoCollection', () => {
  it('draws reco strips at their true strip boxes, tinted by tracklet PID, on the sim clock, linked to truth trackIDs', async () => {
    const event = (await RecoFile.open('michel_rec.root')).eventForSimEntry(0)!;
    const group = buildRecoCollection(event, []);

    expect(group.name).toBe('RNTupleReco');
    expect(group.visible).toBe(false); // opt-in overlay
    const strips = group.children.filter((c) => c.userData['recoKind'] === 'ATAR strip (tracklet)');
    expect(strips).toHaveLength(2);
    const pion = strips.find((s) => s.userData['trackID'] === 1)!;
    expect(pion.userData['time']).toBe(8); // 4 ns reco − (−4 ns) tOffset
    expect(pion.userData['pdgid']).toBe(211);
    pion.updateMatrixWorld(true);
    const center = new Vector3().setFromMatrixPosition(pion.matrixWorld);
    expect(center.x).toBeCloseTo(0.1);
    expect(center.z).toBeCloseTo(-0.0695);
    const muon = strips.find((s) => s.userData['trackID'] === 3)!;
    expect((muon as any).material.color.getHex()).not.toBe((pion as any).material.color.getHex());
  });

  it("outlines the crystal reco measured energy in, and draws clusters sized by energy", async () => {
    const event = (await RecoFile.open('michel_rec.root')).eventForSimEntry(0)!;
    const crystal = new Mesh(new BoxGeometry(10, 10, 20), new MeshLambertMaterial());
    crystal.position.set(120, 0, 80);
    const group = buildRecoCollection(event, [{ volumeId: 300027, centroid: new Vector3(120, 0, 80), mesh: crystal }]);

    const edges = group.children.find((c) => c.userData['recoKind'] === 'crystal energy')!;
    expect(edges.userData).toMatchObject({ crystalId: 300027, edep: 2.3, time: 202 });
    const cluster = group.children.find((c) => c.userData['recoKind'] === 'LYSO cluster')!;
    expect(cluster.position.x).toBeCloseTo(125);
    expect(cluster.userData['edep']).toBeCloseTo(37.8);
  });

  it('summarizes energies and tracklet PIDs, or null without a summary', async () => {
    const reco = await RecoFile.open('michel_rec.root');
    expect(summarizeReco(reco.eventForSimEntry(0)!)).toEqual({
      caloEnergy: 37.8,
      atarEnergy: 3.8,
      totalEnergy: 41.5,
      timeDelay: 197,
      tracklets: [
        { pdgid: 211, hits: 1 },
        { pdgid: -13, hits: 1 },
      ],
    });
    expect(summarizeReco(reco.eventForSimEntry(2)!)).toBeNull();
  });
});
