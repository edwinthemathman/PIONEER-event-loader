import { Box3, BufferGeometry, Mesh, Object3D } from 'three';

/**
 * userData key an Object3D (typically a collection Group set up by an
 * EventDataLoader, e.g. RntupleEventLoader's 'RNTupleCalo' group) can set
 * to `true` to opt its entire subtree out of camera-framing bounding-box
 * calculations (see ControlsManager.fitToObject()), while still being
 * rendered normally. Generic by design - any current or future collection
 * can opt out this way without controls-manager.ts needing to know its
 * name, mirroring how hover-info.ts's resolveHoverInfo() derives behavior
 * from collection userData/name rather than per-mesh special-casing.
 */
export const EXCLUDE_FROM_CAMERA_FIT = 'excludeFromCameraFit';

const _worldBox = new Box3();

/**
 * Same computation as Box3.expandByObject(object) (three.js's default,
 * non-precise mode - the mode ControlsManager.fitToObject() actually uses)
 * - union each descendant's world-space geometry bounds into `box` - except
 * any subtree whose root Object3D has userData[EXCLUDE_FROM_CAMERA_FIT] set
 * is skipped entirely, rather than three.js's own expandByObject(), which
 * has no such concept and always descends unconditionally into every
 * child regardless of visibility or userData (verified by reading
 * three.js's Box3.js source directly - it recurses over object.children
 * with no hook to interrupt it, so it can't be reused as-is here).
 *
 * Reuses BufferGeometry.computeBoundingBox()/Box3.applyMatrix4()/
 * Box3.union() - the same public, stable APIs expandByObject() itself
 * uses internally for its non-precise path - rather than hand-rolling
 * vertex-level math.
 */
export function expandBoxExcludingFlagged(box: Box3, object: Object3D): void {
  if (object.userData[EXCLUDE_FROM_CAMERA_FIT]) {
    return;
  }

  object.updateWorldMatrix(false, false);
  const geometry = (object as Partial<Mesh>).geometry as BufferGeometry | undefined;
  if (geometry) {
    if (!geometry.boundingBox) {
      geometry.computeBoundingBox();
    }
    if (geometry.boundingBox) {
      _worldBox.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld);
      box.union(_worldBox);
    }
  }

  for (const child of object.children) {
    expandBoxExcludingFlagged(box, child);
  }
}
