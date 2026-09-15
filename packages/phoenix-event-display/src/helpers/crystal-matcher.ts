import { Group, Vector3, Box3, Mesh } from 'three';

/**
 * Represents a calorimeter crystal's location for matching hit positions.
 */
export interface CrystalInfo {
  name: string;
  centroid: Vector3;
}

/**
 * Builds an index of calorimeter crystal positions by traversing the geometry
 * and extracting meshes matching the pattern crystal_000 through crystal_310.
 * Computes the world-space bounding-box centroid for each crystal.
 */
export function buildCrystalIndex(geometryGroup: Group): CrystalInfo[] {
  const crystals: CrystalInfo[] = [];

  geometryGroup.traverse((node) => {
    if (node instanceof Mesh && node.name && /^crystal_\d{3}$/.test(node.name)) {
      // Compute world-space bounding box for this crystal mesh
      const box = new Box3().setFromObject(node);
      if (!box.isEmpty()) {
        crystals.push({
          name: node.name,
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
 * Tries to match a caloID directly to a crystal name using the standard
 * naming convention (crystal_000, crystal_001, etc.). Returns null if the
 * ID is out of range or the crystal doesn't exist in the geometry.
 */
export function matchCrystalByIndex(caloID: number, crystalIndex: CrystalInfo[]): string | null {
  if (caloID < 0 || caloID > 310) {
    return null;
  }

  const expectedName = `crystal_${String(caloID).padStart(3, '0')}`;
  const crystal = crystalIndex.find((c) => c.name === expectedName);
  return crystal?.name ?? null;
}
