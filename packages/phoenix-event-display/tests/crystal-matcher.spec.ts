import { Group, Mesh, BoxGeometry, MeshLambertMaterial, Color, Vector3 } from 'three';
import {
  buildCrystalIndex,
  matchCrystal,
  matchCrystalByIndex,
  CrystalInfo,
} from '../src/helpers/crystal-matcher';

describe('crystal-matcher', () => {
  describe('buildCrystalIndex', () => {
    it('extracts crystals matching the real naming pattern crystal_<index>_<volumeId>', () => {
      const group = new Group();

      // Real crystal meshes are named "crystal_<paddedIndex>_<volumeId>"
      // (e.g. "crystal_142_300142") - confirmed against default-lyso.root.
      for (let i = 0; i < 5; i++) {
        const mesh = new Mesh(
          new BoxGeometry(10, 10, 10),
          new MeshLambertMaterial({ color: 0xffffff }),
        );
        mesh.name = `crystal_${String(i).padStart(3, '0')}_${300000 + i}`;
        mesh.position.set(i * 50, 0, 0);
        group.add(mesh);
      }

      // Wrapping meshes ("crystal_wrapping_000_350000") should be ignored
      const other = new Mesh(new BoxGeometry(10, 10, 10), new MeshLambertMaterial());
      other.name = 'crystal_wrapping_000_350000';
      group.add(other);

      const index = buildCrystalIndex(group);

      expect(index.length).toBe(5);
      expect(index.every((c) => c.name.match(/^crystal_\d+_\d+$/))).toBe(true);
      expect(index.map((c) => c.volumeId).sort((a, b) => a - b)).toEqual([300000, 300001, 300002, 300003, 300004]);
      // Verify centroids are computed
      expect(index.every((c) => c.centroid instanceof Vector3)).toBe(true);
    });

    it('handles empty geometry group', () => {
      const group = new Group();
      const index = buildCrystalIndex(group);
      expect(index.length).toBe(0);
    });
  });

  describe('matchCrystal', () => {
    let crystalIndex: CrystalInfo[];

    beforeEach(() => {
      crystalIndex = [
        { name: 'crystal_000_300000', volumeId: 300000, centroid: new Vector3(0, 0, 0) },
        { name: 'crystal_001_300001', volumeId: 300001, centroid: new Vector3(100, 0, 0) },
        { name: 'crystal_002_300002', volumeId: 300002, centroid: new Vector3(0, 100, 0) },
      ];
    });

    it('finds the nearest crystal within maxDistance', () => {
      const position = new Vector3(10, 10, 0);
      const nearest = matchCrystal(position, crystalIndex, 200);
      expect(nearest).toBe('crystal_000_300000');
    });

    it('returns null if no crystal is within maxDistance', () => {
      const position = new Vector3(1000, 1000, 1000);
      const nearest = matchCrystal(position, crystalIndex, 50);
      expect(nearest).toBeNull();
    });

    it('rejects matches beyond maxDistance even if they are nearest', () => {
      const position = new Vector3(50, 0, 0);
      const nearest = matchCrystal(position, crystalIndex, 30);
      expect(nearest).toBeNull();
    });

    it('handles empty crystal index', () => {
      const result = matchCrystal(new Vector3(0, 0, 0), [], 200);
      expect(result).toBeNull();
    });
  });

  describe('matchCrystalByIndex', () => {
    let crystalIndex: CrystalInfo[];

    beforeEach(() => {
      crystalIndex = [
        { name: 'crystal_000_300000', volumeId: 300000, centroid: new Vector3(0, 0, 0) },
        { name: 'crystal_001_300001', volumeId: 300001, centroid: new Vector3(100, 0, 0) },
        { name: 'crystal_100_300100', volumeId: 300100, centroid: new Vector3(0, 100, 0) },
      ];
    });

    it('matches caloID directly to crystal name by volume ID', () => {
      expect(matchCrystalByIndex(300000, crystalIndex)).toBe('crystal_000_300000');
      expect(matchCrystalByIndex(300001, crystalIndex)).toBe('crystal_001_300001');
      expect(matchCrystalByIndex(300100, crystalIndex)).toBe('crystal_100_300100');
    });

    it('returns null for out-of-range caloID', () => {
      expect(matchCrystalByIndex(299999, crystalIndex)).toBeNull();
      expect(matchCrystalByIndex(310000, crystalIndex)).toBeNull();
    });

    it('returns null if crystal does not exist in index', () => {
      expect(matchCrystalByIndex(300999, crystalIndex)).toBeNull();
    });
  });
});
