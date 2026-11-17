import { Vector3 } from 'three';
import { matchMomentumArrows, StepHit, CaloShowerPoint } from '../src/loaders/momentum-link';
import { arrowLength } from '../src/loaders/truth';

function atar(trackID: number, end: [number, number, number], time = 1): StepHit {
  return { trackID, pdgid: -11, time, x0: 0, y0: 0, z0: 0, x1: end[0], y1: end[1], z1: end[2] };
}

function tracker(trackID: number, end: [number, number, number]): StepHit {
  return { trackID, pdgid: -11, time: 2, x0: 0, y0: 0, z0: 0, x1: end[0], y1: end[1], z1: end[2] };
}

function shower(trackID: number, position: [number, number, number], edep = 10): CaloShowerPoint {
  return { trackID, edep, time: 3, x: position[0], y: position[1], z: position[2] };
}

describe('matchMomentumArrows', () => {
  const momentumAt = () => 40;

  it('keeps the same-track cluster when the tracker agrees, and sizes the arrow from momentum', () => {
    const links = matchMomentumArrows({
      atarHits: [atar(6, [0, 0, 1])],
      trackerHits: [tracker(6, [0, 0, 1])],
      caloShowers: [shower(6, [0, 0, 100], 30), shower(7, [100, 0, 0], 5)],
      momentumAt,
    });

    expect(links).toHaveLength(1);
    expect(links[0].angleMatched).toBe(false);
    expect(links[0].centroid.z).toBeCloseTo(100);
    expect(links[0].length).toBeCloseTo(arrowLength(40));
    expect(links[0].atarExit.z).toBeCloseTo(1);
    expect(links[0].trackerTheta).toBeCloseTo(0);
    expect(links[0].clusterTheta).toBeCloseTo(0);
  });

  it('picks the closer angle when the same-track cluster disagrees', () => {
    const links = matchMomentumArrows({
      atarHits: [atar(6, [0, 0, 1])],
      trackerHits: [tracker(6, [0, 0, 1])],
      caloShowers: [shower(6, [100, 0, 0]), shower(7, [0, 0, 80])],
      momentumAt,
    });

    expect(links).toHaveLength(1);
    expect(links[0].angleMatched).toBe(true);
    expect(links[0].centroid.z).toBeCloseTo(80);
    expect(links[0].centroid.x).toBeCloseTo(0);
    expect(links[0].angleDelta).toBeLessThan(0.01);
  });

  it('draws nothing when the particle has no momentum', () => {
    const links = matchMomentumArrows({
      atarHits: [atar(6, [0, 0, 1])],
      trackerHits: [tracker(6, [0, 0, 1])],
      caloShowers: [shower(6, [0, 0, 100])],
      momentumAt: () => null,
    });

    expect(links).toHaveLength(0);
  });

  it('uses the latest ATAR hit as the exit', () => {
    const links = matchMomentumArrows({
      atarHits: [atar(6, [0, 0, 1], 1), atar(6, [0, 0, 4], 5)],
      trackerHits: [],
      caloShowers: [shower(6, [0, 0, 100])],
      momentumAt: (_trackID, exit: Vector3) => (exit.z === 4 ? 10 : null),
    });

    expect(links).toHaveLength(1);
    expect(links[0].atarExit.z).toBeCloseTo(4);
    expect(links[0].trackerTheta).toBeNull();
  });
});
