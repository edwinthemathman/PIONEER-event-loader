import { Group, Vector3, Box3, Mesh } from 'three';

/**
 * Represents a calorimeter crystal's location for matching hit positions.
 * `volumeId` is the Geant4 physical-volume ID baked into the mesh's own
 * name by jsroot's geometry builder - see buildCrystalIndex() for why this
 * is also exactly PIMCCalo.caloID, confirmed against real
 * default-lyso.root + pienu_sim.root data (15/15 direct hits).
 */
export interface CrystalInfo {
  name: string;
  volumeId: number;
  centroid: Vector3;
}

/**
 * Builds an index of calorimeter crystal positions by traversing the
 * geometry and extracting meshes matching PIONEER's real crystal naming
 * convention. Real meshes (confirmed against default-lyso.root, built via
 * jsroot's geom builder) are named `crystal_<paddedIndex>_<volumeId>`, e.g.
 * "crystal_142_300142" - not the bare "crystal_142" originally assumed.
 * The trailing `<volumeId>` is the Geant4 physical-volume ID, which is
 * exactly what PIMCCalo.caloID holds (both come from the same underlying
 * Geant4 volume numbering - see PIMCX0::GetKey's calo "active" range,
 * vid < 310000). Crystal wrapping meshes ("crystal_wrapping_000_350000")
 * don't match this pattern's first segment and are correctly excluded.
 */
export function buildCrystalIndex(geometryGroup: Group): CrystalInfo[] {
  const crystals: CrystalInfo[] = [];

  geometryGroup.traverse((node) => {
    const match = node.name && /^crystal_\d+_(\d+)$/.exec(node.name);
    if (node instanceof Mesh && match) {
      // Compute world-space bounding box for this crystal mesh
      const box = new Box3().setFromObject(node);
      if (!box.isEmpty()) {
        crystals.push({
          name: node.name,
          volumeId: Number(match[1]),
          centroid: box.getCenter(new Vector3()),
        });
      }
    }
  });

  return crystals;
}

/**
 * Finds the crystal nearest to a given position using linear search.
 * Returns the crystal name if found within maxDistance, or null otherwise.
 */
export function matchCrystal(
  position: Vector3,
  crystalIndex: CrystalInfo[],
  maxDistance = 200,
): string | null {
  if (crystalIndex.length === 0) {
    return null;
  }

  let nearest: CrystalInfo | undefined;
  let nearestDistance = maxDistance;

  for (const crystal of crystalIndex) {
    const distance = position.distanceTo(crystal.centroid);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = crystal;
    }
  }

  return nearest?.name ?? null;
}

/**
 * Tries to match a caloID directly to a crystal by Geant4 volume ID - see
 * buildCrystalIndex()'s doc comment for why caloID equals a crystal mesh's
 * volumeId exactly. Real calo-active volume IDs fall in PIMCX0::GetKey's
 * [300000, 310000) range; anything outside that can't be a crystal.
 */
export function matchCrystalByIndex(caloID: number, crystalIndex: CrystalInfo[]): string | null {
  if (caloID < 300000 || caloID >= 310000) {
    return null;
  }

  const crystal = crystalIndex.find((c) => c.volumeId === caloID);
  return crystal?.name ?? null;
}
