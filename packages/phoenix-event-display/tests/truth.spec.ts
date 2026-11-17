import { Color } from 'three';
import { decodeEventType } from '../src/helpers/event-type';
import {
  PIMCDecay,
  PIMCInit,
  PIMCTrack,
  buildParticleIndex,
  buildTrajectoryCollection,
  buildTruthCollection,
  processNameMap,
  summarizeEventTruth,
} from '../src/loaders/truth';

const vec = (x: number, y: number, z: number) => ({ fCoordinates: { fX: x, fY: y, fZ: z } });

// A Michel chain like michel_track_sim.root's event 0: beam π⁺ (TID 1) stops
// and decays to μ⁺ (TID 3) + ν_μ (TID 2); the μ⁺ decays to e⁺ (TID 6) + 2ν.
const INIT: PIMCInit[] = [{ pdgid: 211, vtx_x: 35, vtx_y: 44, vtx_z: -500, mom_x: -5, mom_y: -6, mom_z: 64, time: 0 }];
const DECAYS: PIMCDecay[] = [
  {
    motherPDGID: -13,
    motherTID: 3,
    time: 200.9,
    posX: -7.5,
    posY: -1.2,
    posZ: 3.4,
    daughterPDGID: [-11, 12, -14],
    daughterTID: [6, 4, 5],
    daughterMom: [vec(30, 0, 0), vec(-10, 5, 0), vec(-20, -5, 0)],
  },
  {
    motherPDGID: 211,
    motherTID: 1,
    time: 8.47,
    posX: -7.9,
    posY: -1.4,
    posZ: 3.2,
    daughterPDGID: [-13, 14],
    daughterTID: [3, 2],
    daughterMom: [vec(16.7, -20.3, -14.0), vec(-16.7, 20.3, 14.0)],
  },
];

const colorFor = () => new Color(0xffffff);

describe('decodeEventType', () => {
  it('decodes low bits (Pidar=5, Pitar=6, Mudar=13, Mutar=14)', () => {
    // 24672 is michel_track_sim.root event 0's real info.type.
    expect(decodeEventType(24672)).toEqual(['Pidar', 'Pitar', 'Mudar', 'Mutar']);
  });

  it('decodes bits above 32, which JavaScript bitwise operators would silently drop', () => {
    const type = 2 ** 50 + 2 ** 20 + 1; // PositronInFid + Scatter + Pienu
    expect(decodeEventType(type)).toEqual(['Pienu', 'Scatter', 'PositronInFid']);
    expect(decodeEventType(BigInt(type))).toEqual(['Pienu', 'Scatter', 'PositronInFid']);
    expect(decodeEventType(String(type))).toEqual(['Pienu', 'Scatter', 'PositronInFid']);
  });

  it('ignores trigger/reco bits and handles missing values', () => {
    expect(decodeEventType(2 ** 32)).toEqual([]); // kTrack trigger bit
    expect(decodeEventType(undefined)).toEqual([]);
    expect(decodeEventType('not a number')).toEqual([]);
  });
});

describe('buildParticleIndex', () => {
  it('names the primary and each decay daughter with its provenance, in decay-time order', () => {
    const particles = buildParticleIndex(INIT, DECAYS, [], new Map());

    expect(particles.get(1)).toMatchObject({ pdgid: 211, origin: 'beam primary', decayTime: 8.47 });
    expect(particles.get(3)).toMatchObject({ pdgid: -13, parentTID: 1, origin: 'from π⁺ decay at 8.5 ns', decayTime: 200.9 });
    expect(particles.get(6)).toMatchObject({ pdgid: -11, parentTID: 3, origin: 'from μ⁺ decay at 201 ns' });
    expect(particles.get(6)!.birthPos.x).toBeCloseTo(-7.5);
  });

  it('adds tracked secondaries from `track`, named by creator process', () => {
    const tracks: PIMCTrack[] = [
      { ...track(9, 11, [[0, 0, 0]]), parentID: 6, parentProcess: 2002 },
      { ...track(6, -11, [[0, 0, 0]]), parentID: 3, parentProcess: 6201 },
    ];
    const particles = buildParticleIndex(INIT, DECAYS, tracks, new Map([[2002, 'eIoni'], [6201, 'Decay']]));

    expect(particles.get(9)).toMatchObject({ pdgid: 11, parentTID: 6, origin: 'eIoni from e⁺ 6', creatorProcess: 'eIoni' });
    // Already known from `decay` - keeps its decay provenance, gains the process name.
    expect(particles.get(6)).toMatchObject({ origin: 'from μ⁺ decay at 201 ns', creatorProcess: 'Decay' });
  });
});

describe('summarizeEventTruth', () => {
  it('reports flags, the time-ordered decay chain, and a positron stop only when finite', () => {
    const info = { run: 0, event: 15, type: 24672, hasPositronStop: true, positronStopX: 1, positronStopY: 2, positronStopZ: 3 };
    const truth = summarizeEventTruth(info, INIT, DECAYS);

    expect(truth.typeFlags).toEqual(['Pidar', 'Pitar', 'Mudar', 'Mutar']);
    expect(truth.decays.map((d) => d.motherTID)).toEqual([1, 3]);
    expect(truth.positronStop).toEqual({ x: 1, y: 2, z: 3 });

    expect(summarizeEventTruth({ ...info, positronStopX: NaN }, INIT, DECAYS).positronStop).toBeNull();
    expect(summarizeEventTruth({ ...info, hasPositronStop: false }, INIT, DECAYS).positronStop).toBeNull();
  });
});

describe('buildTruthCollection', () => {
  it('draws the primary vertex, a truth path + vertex per decay, an arrow per daughter, and the stop marker', () => {
    const particles = buildParticleIndex(INIT, DECAYS, [], new Map());
    const info = { run: 0, event: 15, hasPositronStop: true, positronStopX: 1, positronStopY: 2, positronStopZ: 3 };
    const group = buildTruthCollection(summarizeEventTruth(info, INIT, DECAYS), particles, INIT, DECAYS, colorFor);

    const kinds = group.children.map((c) => c.userData['truthKind']);
    expect(kinds.filter((k) => k === 'primary vertex')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'decay vertex')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'truth path')).toHaveLength(2); // π⁺ gun→stop, μ⁺ stop→decay
    expect(kinds.filter((k) => k === 'momentum')).toHaveLength(2); // visible daughters only; the 3 neutrinos get no arrow
    const momentumPdgids = group.children.filter((c) => c.userData['truthKind'] === 'momentum').map((c) => Math.abs(c.userData['pdgid']));
    expect(momentumPdgids.some((id) => id === 12 || id === 14 || id === 16)).toBe(false);
    expect(kinds).not.toContain('positron stop'); // reported in the summary, not drawn

    // Every part of an arrow carries its particle's identity, so hovering
    // the shaft or the head both resolve.
    const positronArrow = group.children.find((c) => c.userData['trackID'] === 6)!;
    positronArrow.traverse((part) => expect(part.userData['pdgid']).toBe(-11));
  });
});

function track(trackID: number, pdgid: number, steps: number[][], p = 50): PIMCTrack {
  return {
    pdgid,
    trackID,
    parentID: 0,
    parentProcess: -1,
    pre_x: 0,
    pre_y: 0,
    pre_z: 0,
    pre_time: 1,
    processID: steps.map(() => 2002),
    edep: steps.map(() => 0.1),
    post_x: steps.map((s) => s[0]),
    post_y: steps.map((s) => s[1]),
    post_z: steps.map((s) => s[2]),
    post_px: steps.map(() => p),
    post_py: steps.map(() => 0),
    post_pz: steps.map(() => 0),
    postTime: steps.map((_, i) => 2 + i),
  };
}

describe('buildTrajectoryCollection', () => {
  it('keeps decay-tree particles and real tracks visible, and parks soft shower debris in a hidden subgroup', () => {
    const tracks = [
      track(6, -11, [[1, 0, 0], [2, 0, 0], [3, 0, 0]]), // tree particle
      track(20, 11, [[5, 0, 0]], 30), // energetic e⁻, 5 mm: real track
      track(21, 11, [[0.2, 0, 0]], 0.3), // soft, short delta ray
      track(22, 22, [[40, 0, 0]], 0.5), // soft γ, long but < 1 MeV
    ];
    const group = buildTrajectoryCollection(tracks, new Set([6]), new Map(), colorFor);

    const soft = group.children.find((c) => c.name === 'SoftSecondaries')!;
    const visibleIds = group.children.filter((c) => c !== soft).map((c) => c.userData['trackID']);
    expect(visibleIds).toEqual([6, 20]);
    expect(soft.visible).toBe(false);
    expect(soft.children.map((c) => c.userData['trackID'])).toEqual([21, 22]);
  });

  it('records per-step times for growing the line during playback', () => {
    const group = buildTrajectoryCollection([track(6, -11, [[1, 0, 0], [2, 0, 0]])], new Set([6]), new Map(), colorFor);
    const line = group.children.find((c) => c.userData['trackID'] === 6)!;
    expect(Array.from(line.userData['stepTimes'] as Float32Array)).toEqual([1, 2, 3]);
  });
});

describe('processNameMap', () => {
  it("reads MCRunHeader.processes' {first, second} pairs", () => {
    const map = processNameMap([
      { first: 1091, second: 'Transportation' },
      { first: 2002, second: 'hIoni' },
    ]);
    expect(map.get(2002)).toBe('hIoni');
    expect(processNameMap(undefined).size).toBe(0);
  });
});
