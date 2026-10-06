import { Group, Vector3, Box3, Mesh } from 'three';

/**
 * A calorimeter crystal's location and identity, for matching calo hits.
 * `volumeId` is the crystal's Geant4 copy number (300000-300349), which is
 * exactly PIMCCalo.caloID - confirmed against real default-lyso.root +
 * pienu_sim.root data. `mesh` is the crystal itself: every crystal shares
 * the display name 'CrystalShell' after ImportManager's rename, so crystals
 * must be addressed by reference, never by name.
 */
export interface CrystalInfo {
  volumeId: number;
  centroid: Vector3;
  mesh: Mesh;
}

const CRYSTAL_NAME = /^crystal_\d+_(\d+)$/;

/**
 * Indexes the calorimeter's LYSO crystals. ImportManager stores each
 * crystal's copy number in `userData.crystalId` *before* renaming every
 * crystal to 'CrystalShell' for the visibility toggle; indexing by the
 * original "crystal_<n>_<volumeId>" name alone matched zero crystals once
 * that rename shipped, which silently disabled crystal highlighting. The
 * name pattern is kept as a fallback for geometry that never went through
 * the rename. Wrapping volumes ("crystal_wrapping_...") don't match either.
 */
export function buildCrystalIndex(geometryGroup: Group): CrystalInfo[] {
  const crystals: CrystalInfo[] = [];
  geometryGroup.updateMatrixWorld(true);

  geometryGroup.traverse((node) => {
    if (!(node instanceof Mesh)) {
      return;
    }
    const fromUserData = node.userData['crystalId'];
    const fromName = CRYSTAL_NAME.exec(node.name);
    const volumeId = typeof fromUserData === 'number' ? fromUserData : fromName ? Number(fromName[1]) : undefined;
    if (volumeId === undefined) {
      return;
    }
    const box = new Box3().setFromObject(node);
    if (!box.isEmpty()) {
      crystals.push({ volumeId, centroid: box.getCenter(new Vector3()), mesh: node });
    }
  });

  return crystals;
}

/** Finds the crystal nearest to a position, within maxDistance (mm), by linear search. */
export function matchCrystal(position: Vector3, crystalIndex: CrystalInfo[], maxDistance = 200): CrystalInfo | null {
  let nearest: CrystalInfo | null = null;
  let nearestDistance = maxDistance;
  for (const crystal of crystalIndex) {
    const distance = position.distanceTo(crystal.centroid);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = crystal;
    }
  }
  return nearest;
}

/**
 * Matches a caloID to its crystal by Geant4 volume ID. Calo-active volume
 * IDs fall in PIMCX0::GetKey's [300000, 310000) range; anything outside it
 * can't be a crystal.
 */
export function matchCrystalByIndex(caloID: number, crystalIndex: CrystalInfo[]): CrystalInfo | null {
  if (caloID < 300000 || caloID >= 310000) {
    return null;
  }
  return crystalIndex.find((c) => c.volumeId === caloID) ?? null;
}
