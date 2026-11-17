import { BufferGeometry, Float32BufferAttribute, Group, Line, Mesh, MeshBasicMaterial, SphereGeometry, LineBasicMaterial } from 'three';
import { applyExplode, makeExplodeOffset, restoreExplode } from '../src/helpers/atar-explode';

const stops = [
  { min: 0, max: 1, offset: -10 },
  { min: 2, max: 3, offset: 10 },
];

describe('makeExplodeOffset', () => {
  const at = makeExplodeOffset(stops);
  it('shifts points inside a layer by that layer', () => {
    expect(at(0.5)).toBe(-10);
    expect(at(2.5)).toBe(10);
  });
  it('ramps across the gap and fades outside the stack', () => {
    expect(at(1.5)).toBeCloseTo(0);
    expect(at(-100)).toBe(0);
    expect(at(100)).toBe(0);
    expect(Math.abs(at(3.5))).toBeLessThan(10);
  });
});

describe('applyExplode / restoreExplode', () => {
  const build = () => {
    const root = new Group();
    const hit = new Mesh(new SphereGeometry(0.1), new MeshBasicMaterial());
    hit.position.set(1, 2, 2.5);
    const line = new Line(new BufferGeometry(), new LineBasicMaterial());
    line.geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0.5, 0, 0, 2.5], 3));
    root.add(hit, line);
    return { root, hit, line };
  };

  it('moves a hit with its layer and a trajectory through both layers', () => {
    const { root, hit, line } = build();
    applyExplode(root, makeExplodeOffset(stops));
    expect(hit.position.z).toBeCloseTo(12.5);
    const p = line.geometry.getAttribute('position');
    expect(p.getZ(0)).toBeCloseTo(-9.5);
    expect(p.getZ(1)).toBeCloseTo(12.5);
  });

  it('restores the real positions exactly', () => {
    const { root, hit, line } = build();
    applyExplode(root, makeExplodeOffset(stops));
    restoreExplode(root);
    expect(hit.position.z).toBeCloseTo(2.5);
    expect(line.geometry.getAttribute('position').getZ(0)).toBeCloseTo(0.5);
  });

  it('is idempotent when applied twice', () => {
    const { root, hit } = build();
    applyExplode(root, makeExplodeOffset(stops));
    applyExplode(root, makeExplodeOffset(stops));
    expect(hit.position.z).toBeCloseTo(12.5);
  });

  it('stretches selected hits along z about their centre, x/y unchanged', () => {
    const { root, hit } = build();
    applyExplode(root, makeExplodeOffset(stops), { factor: 4, applies: (n) => n === hit });
    hit.geometry.computeBoundingBox();
    const box = hit.geometry.boundingBox!;
    expect((box.max.z - box.min.z) / 2).toBeCloseTo(0.4, 1); // radius 0.1 * 4
    expect((box.max.x - box.min.x) / 2).toBeCloseTo(0.1, 1);
    expect((box.max.z + box.min.z) / 2 + hit.position.z).toBeCloseTo(12.5, 1);
    restoreExplode(root);
    hit.geometry.computeBoundingBox();
    expect((hit.geometry.boundingBox!.max.z - hit.geometry.boundingBox!.min.z) / 2).toBeCloseTo(0.1, 1);
  });
});
