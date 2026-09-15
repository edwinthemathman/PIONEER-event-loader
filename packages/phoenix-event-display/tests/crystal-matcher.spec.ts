import { Group, Mesh, BoxGeometry, MeshLambertMaterial, Color, Vector3 } from 'three';
import {
  buildCrystalIndex,
  matchCrystal,
  matchCrystalByIndex,
  CrystalInfo,
} from '../src/helpers/crystal-matcher';

describe('crystal-matcher', () => {
  describe('buildCrystalIndex', () => {
    it('extracts crystals matching the naming pattern crystal_XXX', () => {
      const group = new Group();

      // Add some synthetic crystals
      for (let i = 0; i < 5; i++) {
        const mesh = new Mesh(
          new BoxGeometry(10, 10, 10),
          new MeshLambertMaterial({ color: 0xffffff }),
        );
        mesh.name = `crystal_${String(i).padStart(3, '0')}`;
        mesh.position.set(i * 50, 0, 0);
        group.add(mesh);
      }

      // Add some other objects that should be ignored
      const other = new Mesh(new BoxGeometry(10, 10, 10), new MeshLambertMaterial());
      other.name = 'crystal_wrapping';
      group.add(other);

      const index = buildCrystalIndex(group);

      expect(index.length).toBe(5);
      expect(index.every((c) => c.name.match(/^crystal_\d{3}$/))).toBe(true);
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
        { name: 'crystal_000', centroid: new Vector3(0, 0, 0) },
        { name: 'crystal_001', centroid: new Vector3(100, 0, 0) },
        { name: 'crystal_002', centroid: new Vector3(0, 100, 0) },
      ];
    });

    it('finds the nearest crystal within maxDistance', () => {
      const position = new Vector3(10, 10, 0);
      const nearest = matchCrystal(position, crystalIndex, 200);
      expect(nearest).toBe('crystal_000');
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
        { name: 'crystal_000', centroid: new Vector3(0, 0, 0) },
        { name: 'crystal_001', centroid: new Vector3(100, 0, 0) },
        { name: 'crystal_100', centroid: new Vector3(0, 100, 0) },
      ];
    });

    it('matches caloID directly to crystal name', () => {
      expect(matchCrystalByIndex(0, crystalIndex)).toBe('crystal_000');
      expect(matchCrystalByIndex(1, crystalIndex)).toBe('crystal_001');
      expect(matchCrystalByIndex(100, crystalIndex)).toBe('crystal_100');
    });

    it('returns null for out-of-range caloID', () => {
      expect(matchCrystalByIndex(-1, crystalIndex)).toBeNull();
      expect(matchCrystalByIndex(311, crystalIndex)).toBeNull();
    });

    it('returns null if crystal does not exist in index', () => {
      expect(matchCrystalByIndex(999, crystalIndex)).toBeNull();
    });
  });
});
