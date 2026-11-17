import { BufferGeometry, Line, Mesh, Object3D, Points, Vector3 } from 'three';

/** One ATAR sandwich layer: its real z-extent and how far the exploded view moved it. */
export interface LayerStop {
  min: number;
  max: number;
  offset: number;
}

const ORIGINAL = '__explodeOriginal';
/** Objects smaller than this (mm) move rigidly; longer ones (trajectories, tubes) bend through the gaps. */
const RIGID_RADIUS_MM = 1.5;
/** Beyond the stack the shift fades to zero over this multiple of the end layer's shift (keeps z monotonic). */
const FADE_FACTOR = 2;

interface Saved {
  position?: Vector3;
  vertices?: Float32Array;
}

/**
 * z -> shift, from the layers' real extents and their exploded shifts. A
 * point inside a layer shifts with that layer; between layers it ramps
 * linearly; past the first/last layer the shift fades to zero.
 */
export function makeExplodeOffset(stops: LayerStop[]): (z: number) => number {
  const layers = [...stops].sort((a, b) => a.min - b.min);
  return (z: number): number => {
    if (layers.length === 0) {
      return 0;
    }
    const first = layers[0];
    const last = layers[layers.length - 1];
    if (z <= first.min) {
      return fade(first.offset, first.min - z);
    }
    if (z >= last.max) {
      return fade(last.offset, z - last.max);
    }
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (z >= layer.min && z <= layer.max) {
        return layer.offset;
      }
      const next = layers[i + 1];
      if (next && z > layer.max && z < next.min) {
        const t = (z - layer.max) / (next.min - layer.max);
        return layer.offset + (next.offset - layer.offset) * t;
      }
    }
    return 0;
  };
}

function fade(offset: number, distance: number): number {
  const reach = Math.abs(offset) * FADE_FACTOR;
  return reach === 0 || distance >= reach ? 0 : offset * (1 - distance / reach);
}

/**
 * Shifts everything under `root` (the event-data group) in z by offsetAt(z),
 * remembering the originals so restoreExplode() can undo it exactly.
 */
export function applyExplode(
  root: Object3D,
  offsetAt: (z: number) => number,
  stretch?: { factor: number; applies: (node: Object3D) => boolean },
): void {
  root.updateMatrixWorld(true);
  const inverseRoot = root.matrixWorld.clone().invert();
  root.traverse((node) => {
    if (node === root || node.userData[ORIGINAL]) {
      return;
    }
    const geometry = (node as Mesh | Line | Points).geometry as BufferGeometry | undefined;
    const positions = geometry?.getAttribute?.('position');
    if (!geometry || !positions || (node as { isInstancedMesh?: boolean }).isInstancedMesh) {
      return;
    }
    if (!geometry.boundingSphere) {
      geometry.computeBoundingSphere();
    }
    const toRoot = inverseRoot.clone().multiply(node.matrixWorld);
    const radius = (geometry.boundingSphere?.radius ?? 0) * toRoot.getMaxScaleOnAxis();
    const saved: Saved = {};

    if (node instanceof Mesh && radius <= RIGID_RADIUS_MM) {
      const centre = (geometry.boundingSphere?.center ?? new Vector3()).clone().applyMatrix4(toRoot);
      const shift = offsetAt(centre.z);
      if (shift === 0 && !(stretch && stretch.factor !== 1 && stretch.applies(node))) {
        return;
      }
      if (stretch && stretch.factor !== 1 && stretch.applies(node)) {
        // Elongate the hit along z about its own centre, on top of riding its layer.
        const array = positions.array as Float32Array;
        saved.vertices = array.slice();
        const fromRoot = toRoot.clone().invert();
        const v = new Vector3();
        for (let i = 0; i < positions.count; i++) {
          v.fromBufferAttribute(positions, i).applyMatrix4(toRoot);
          v.z = centre.z + (v.z - centre.z) * stretch.factor + shift;
          v.applyMatrix4(fromRoot);
          positions.setXYZ(i, v.x, v.y, v.z);
        }
        positions.needsUpdate = true;
        geometry.computeBoundingSphere();
        geometry.computeBoundingBox();
        node.userData[ORIGINAL] = saved;
        return;
      }
      saved.position = node.position.clone();
      // The shift is a z-vector in root space; express it in the parent's frame (direction only).
      const parentToRoot = inverseRoot.clone().multiply(node.parent?.matrixWorld ?? root.matrixWorld);
      const rootToParent = parentToRoot.invert().setPosition(0, 0, 0);
      node.position.add(new Vector3(0, 0, shift).applyMatrix4(rootToParent));
    } else {
      const array = positions.array as Float32Array;
      saved.vertices = array.slice();
      const fromRoot = toRoot.clone().invert();
      const v = new Vector3();
      for (let i = 0; i < positions.count; i++) {
        v.fromBufferAttribute(positions, i).applyMatrix4(toRoot);
        v.z += offsetAt(v.z);
        v.applyMatrix4(fromRoot);
        positions.setXYZ(i, v.x, v.y, v.z);
      }
      positions.needsUpdate = true;
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();
    }
    node.userData[ORIGINAL] = saved;
    node.updateMatrix();
  });
  root.updateMatrixWorld(true);
}

/** Undoes applyExplode(). */
export function restoreExplode(root: Object3D): void {
  root.traverse((node) => {
    const saved = node.userData[ORIGINAL] as Saved | undefined;
    if (!saved) {
      return;
    }
    if (saved.position) {
      node.position.copy(saved.position);
    }
    if (saved.vertices) {
      const geometry = (node as Mesh).geometry;
      const positions = geometry.getAttribute('position');
      (positions.array as Float32Array).set(saved.vertices);
      positions.needsUpdate = true;
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();
    }
    delete node.userData[ORIGINAL];
  });
  root.updateMatrixWorld(true);
}
