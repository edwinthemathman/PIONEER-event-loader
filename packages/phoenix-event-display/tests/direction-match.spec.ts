import { Box3, Mesh, Vector3 } from 'three';
import {
  AtarHitRecord,
  coneSummary,
  crystalsInCone,
  hitCentroid,
  hitVector,
  stopPointFor,
  stopPointOptions,
  thetaPhiDeg,
} from '../src/helpers/direction-match';
import type { CrystalInfo } from '../src/helpers/crystal-matcher';
import type { EventTruthDecay } from '../src/loaders/truth';

const hit = (over: Partial<AtarHitRecord>): AtarHitRecord => ({ index: 0, trackID: 1, pdgid: -11, time: 0, edep: 1, x: 0, y: 0, z: 0, ...over });
const decay = (motherPdgid: number, time: number, x: number): EventTruthDecay => ({
  time,
  motherPdgid,
  motherTID: 1,
  position: { x, y: 0, z: 0 },
  daughters: [],
});
const crystal = (volumeId: number, x: number, y: number, z: number): CrystalInfo => ({
  volumeId,
  centroid: new Vector3(x, y, z),
  mesh: new Mesh(),
});

describe('stop point', () => {
  const box = new Box3(new Vector3(-10, -10, -10), new Vector3(10, 10, 10));
  const decays = [decay(211, 10, 1), decay(-13, 200, 2), decay(211, 5, 500)];

  it('lists ATAR decay vertices earliest first, skipping vertices outside the ATAR, plus the hit fallback', () => {
    const options = stopPointOptions([hit({ time: 250 })], decays, box);
    expect(options.map((o) => o.key)).toEqual(['decay:0', 'decay:1', 'hit']);
    expect(options[0].label).toContain('π⁺ stop');
  });

  it('picks the π⁺ stop for hits between the two decays and the μ⁺ stop for later hits', () => {
    expect(stopPointFor([hit({ time: 50 })], decays, box)!.key).toBe('decay:0');
    expect(stopPointFor([hit({ time: 250 }), hit({ time: 260 })], decays, box)!.key).toBe('decay:1');
  });

  it('falls back to the earliest selected hit without truth', () => {
    const point = stopPointFor([hit({ time: 7, x: 3 }), hit({ time: 2, x: 4 })], [], box)!;
    expect(point.key).toBe('hit');
    expect(point.position.x).toBe(4);
  });

  it('returns null for an empty selection', () => {
    expect(stopPointFor([], decays, box)).toBeNull();
  });
});

describe('hit vector', () => {
  it('points from the origin to the energy-weighted centre', () => {
    const hits = [hit({ x: 2, edep: 3 }), hit({ x: 6, edep: 1 })];
    expect(hitCentroid(hits)!.x).toBeCloseTo(3);
    const v = hitVector(new Vector3(0, 0, 0), hits)!;
    expect(v.x).toBeCloseTo(1);
  });

  it('is null when the hits sit on the origin', () => {
    expect(hitVector(new Vector3(), [hit({})])).toBeNull();
  });
});

describe('crystals in cone', () => {
  const crystals = [crystal(300001, 0, 0, 100), crystal(300002, 10, 0, 100), crystal(300003, 100, 0, 0)];

  it('keeps crystals on axis and within the half-angle, drops the rest', () => {
    const ids = crystalsInCone(new Vector3(), new Vector3(0, 0, 1), (10 * Math.PI) / 180, crystals).map((c) => c.volumeId);
    expect(ids).toEqual([300001, 300002]);
    const narrow = crystalsInCone(new Vector3(), new Vector3(0, 0, 1), (2 * Math.PI) / 180, crystals).map((c) => c.volumeId);
    expect(narrow).toEqual([300001]);
  });
});

describe('cone summary', () => {
  const matched = [crystal(300001, 0, 0, 1), crystal(300002, 0, 0, 1)];
  const deposits = [
    { caloID: 300001, edep: 30, time: 205 },
    { caloID: 300002, edep: 10, time: 203 },
    { caloID: 300009, edep: 60, time: 50 },
  ];

  it('sums the in-cone energy and its share of the calo total', () => {
    const summary = coneSummary(matched, deposits, 200);
    expect(summary.crystals).toBe(2);
    expect(summary.edep).toBe(40);
    expect(summary.fraction).toBeCloseTo(0.4);
    expect(summary.firstTime).toBe(203);
    expect(summary.deltaT).toBeCloseTo(3);
    expect(summary.beforeHits).toBe(false);
  });

  it('flags crystals that fired before the hits', () => {
    expect(coneSummary(matched, deposits, 250).beforeHits).toBe(true);
  });

  it('handles an empty cone', () => {
    const summary = coneSummary([], deposits, 0);
    expect(summary).toMatchObject({ crystals: 0, edep: 0, fraction: 0, firstTime: null, deltaT: null, beforeHits: false });
  });
});

describe('thetaPhiDeg', () => {
  it('measures theta from +z and phi from +x', () => {
    expect(thetaPhiDeg(new Vector3(0, 0, 1)).theta).toBeCloseTo(0);
    const side = thetaPhiDeg(new Vector3(0, 1, 0));
    expect(side.theta).toBeCloseTo(90);
    expect(side.phi).toBeCloseTo(90);
  });
});
