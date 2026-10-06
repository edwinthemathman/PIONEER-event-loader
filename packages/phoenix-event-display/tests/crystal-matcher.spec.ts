import { Group, Mesh, BoxGeometry, MeshLambertMaterial, Vector3 } from 'three';
import { buildCrystalIndex, matchCrystal, matchCrystalByIndex, CrystalInfo } from '../src/helpers/crystal-matcher';

function crystalMesh(name: string, x = 0): Mesh {
  const mesh = new Mesh(new BoxGeometry(10, 10, 10), new MeshLambertMaterial({ color: 0xffffff }));
  mesh.name = name;
  mesh.position.set(x, 0, 0);
  return mesh;
}

function info(volumeId: number, centroid: Vector3): CrystalInfo {
  return { volumeId, centroid, mesh: new Mesh() };
}

describe('crystal-matcher', () => {
  describe('buildCrystalIndex', () => {
    it('indexes crystals by the copy number ImportManager stashes before renaming them all to CrystalShell', () => {
      // The regression this guards: once every crystal was renamed to
      // 'CrystalShell', a name-only index matched zero crystals and no
      // calo shower ever lit anything.
      const group = new Group();
      for (let i = 0; i < 5; i++) {
        const mesh = crystalMesh('CrystalShell', i * 50);
        mesh.userData['crystalId'] = 300000 + i;
        group.add(mesh);
      }

      const index = buildCrystalIndex(group);

      expect(index.map((c) => c.volumeId)).toEqual([300000, 300001, 300002, 300003, 300004]);
      expect(index[2].mesh).toBe(group.children[2]);
      expect(index[2].centroid.x).toBeCloseTo(100);
    });

    it('falls back to the raw crystal_<index>_<volumeId> name, and ignores wrapping volumes', () => {
      const group = new Group();
      group.add(crystalMesh('crystal_142_300142'));
      group.add(crystalMesh('crystal_wrapping_000_350000'));

      const index = buildCrystalIndex(group);

      expect(index.map((c) => c.volumeId)).toEqual([300142]);
    });

    it('handles empty geometry group', () => {
      expect(buildCrystalIndex(new Group())).toEqual([]);
    });
  });

  describe('matchCrystal', () => {
    const crystalIndex = [
      info(300000, new Vector3(0, 0, 0)),
      info(300001, new Vector3(100, 0, 0)),
      info(300002, new Vector3(0, 100, 0)),
    ];

    it('finds the nearest crystal within maxDistance', () => {
      expect(matchCrystal(new Vector3(10, 10, 0), crystalIndex, 200)?.volumeId).toBe(300000);
    });

    it('returns null if no crystal is within maxDistance', () => {
      expect(matchCrystal(new Vector3(1000, 1000, 1000), crystalIndex, 50)).toBeNull();
      expect(matchCrystal(new Vector3(50, 0, 0), crystalIndex, 30)).toBeNull();
      expect(matchCrystal(new Vector3(0, 0, 0), [], 200)).toBeNull();
    });
  });

  describe('matchCrystalByIndex', () => {
    const crystalIndex = [info(300000, new Vector3()), info(300001, new Vector3()), info(300100, new Vector3())];

    it('matches caloID directly to its crystal by volume ID', () => {
      expect(matchCrystalByIndex(300000, crystalIndex)).toBe(crystalIndex[0]);
      expect(matchCrystalByIndex(300100, crystalIndex)).toBe(crystalIndex[2]);
    });

    it('returns null for out-of-range or unknown caloIDs', () => {
      expect(matchCrystalByIndex(299999, crystalIndex)).toBeNull();
      expect(matchCrystalByIndex(310000, crystalIndex)).toBeNull();
      expect(matchCrystalByIndex(300999, crystalIndex)).toBeNull();
    });
  });
});
