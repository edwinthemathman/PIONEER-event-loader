import {
  Vector3,
  Color,
  Mesh,
  TubeGeometry,
  CatmullRomCurve3,
  MeshBasicMaterial,
  SphereGeometry,
  Points,
  PointsMaterial,
  BufferGeometry,
  Float32BufferAttribute,
} from 'three';

/**
 * Builds a track mesh from a polyline of points.
 *
 * NOTE (simplification vs. upstream Phoenix): real Phoenix renders tracks
 * with a custom fat-line BufferGeometry + shader material (see
 * objects/tracks.ts in HSF/phoenix) so line thickness is resolution
 * independent. THREE.Line's linewidth is unreliable across platforms, so
 * here we use a TubeGeometry along a smooth curve through the points
 * instead - visually similar (a thick, colored track) with no custom
 * shader code.
 */
export function buildTrack(points: Vector3[], color: Color, radius = 1.5): Mesh {
  const curve = new CatmullRomCurve3(points);
  const segments = Math.max(points.length * 8, 16);
  const geometry = new TubeGeometry(curve, segments, radius, 8, false);
  const material = new MeshBasicMaterial({ color });
  return new Mesh(geometry, material);
}

/** Builds a small sphere marker representing a single hit. */
export function buildHit(position: Vector3, color: Color, size = 3): Mesh {
  const geometry = new SphereGeometry(size, 12, 12);
  const material = new MeshBasicMaterial({ color });
  const mesh = new Mesh(geometry, material);
  mesh.position.copy(position);
  return mesh;
}

/**
 * Builds a single THREE.Points cloud for many hits at once. Real detector
 * hit collections (e.g. a ROOT TEvePointSet) can carry hundreds of
 * thousands of points, so rendering one sphere Mesh per hit (as buildHit()
 * does for the small hand-written JSON demo) would overwhelm the GPU -
 * this batches them into a single draw call instead.
 */
export function buildPointCloud(points: Vector3[], color: Color, size = 2): Points {
  const geometry = new BufferGeometry();
  const positions = new Float32Array(points.length * 3);
  points.forEach((point, i) => {
    positions[i * 3] = point.x;
    positions[i * 3 + 1] = point.y;
    positions[i * 3 + 2] = point.z;
  });
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const material = new PointsMaterial({ color, size, sizeAttenuation: false });
  return new Points(geometry, material);
}
