import { Color, CylinderGeometry, Vector3 } from 'three';
import { buildTrack, depositRadius } from '../src/loaders/objects/tracks';

describe('depositRadius', () => {
  it('grows with energy deposit and clamps the extremes', () => {
    const reference = depositRadius(0.1, 0.2, 0.1);
    const hotter = depositRadius(0.4, 0.2, 0.1);
    expect(hotter).toBeGreaterThan(reference);
    expect(hotter).toBeCloseTo(reference * 2);

    expect(depositRadius(1e-6, 0.2, 0.1)).toBeCloseTo(0.2 * 0.25);
    expect(depositRadius(1000, 0.2, 0.1)).toBeCloseTo(0.2 * 8);
    expect(depositRadius(undefined, 0.2, 0.1)).toBeCloseTo(0.2);
  });
});

describe('buildTrack', () => {
  it('places a two-point step on the real endpoints', () => {
    const mesh = buildTrack([new Vector3(0, 0, 0), new Vector3(0, 0, 4)], new Color(0xff0000), 0.5);

    expect(mesh.geometry).toBeInstanceOf(CylinderGeometry);
    expect((mesh.geometry as CylinderGeometry).parameters.radiusTop).toBeCloseTo(0.5);
    expect((mesh.geometry as CylinderGeometry).parameters.height).toBeCloseTo(4);
    expect(mesh.position.z).toBeCloseTo(2);
    expect(mesh.userData['stepStart']).toEqual([0, 0, 0]);
    expect(mesh.userData['stepEnd']).toEqual([0, 0, 4]);
  });
});
