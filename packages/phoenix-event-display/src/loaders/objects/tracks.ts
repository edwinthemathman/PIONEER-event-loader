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
  Line,
  BufferGeometry as LineBufferGeometry,
  LineDashedMaterial,
  LineBasicMaterial,
  ConeGeometry,
  Group,
  Quaternion,
  CylinderGeometry,
} from 'three';

function polylineGeometry(points: Vector3[]): BufferGeometry {
  const geometry = new BufferGeometry();
  const positions = new Float32Array(points.length * 3);
  points.forEach((point, i) => {
    positions[i * 3] = point.x;
    positions[i * 3 + 1] = point.y;
    positions[i * 3 + 2] = point.z;
  });
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return geometry;
}

/**
 * Builds a momentum arrow: a shaft line plus a cone head, `length` long
 * along `direction` from `origin`. Returns a Group of [shaft, head]. 
 */
export function buildArrow(origin: Vector3, direction: Vector3, length: number, color: Color): Group {
  const dir = direction.clone().normalize();
  const headLength = length * 0.25;
  const shaftEnd = origin.clone().addScaledVector(dir, length - headLength);
  const shaftGeometry = polylineGeometry([origin, shaftEnd]);
  const shaft = new Line(shaftGeometry, new LineBasicMaterial({ color }));

  const head = new Mesh(new ConeGeometry(length * 0.09, headLength, 10), new MeshBasicMaterial({ color }));
  // ConeGeometry points along +Y with its center at the origin.
  head.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir));
  head.position.copy(origin).addScaledVector(dir, length - headLength / 2);

  const arrow = new Group();
  arrow.add(shaft, head);
  return arrow;
}

/** Builds a thin polyline through a particle's per-step positions (a Geant4 trajectory). */
export function buildTrajectoryLine(points: Vector3[], color: Color): Line {
  return new Line(polylineGeometry(points), new LineBasicMaterial({ color, transparent: true, opacity: 0.85 }));
}

/** Deposit (MeV) that draws a tracker or ATAR step at its base radius. Absolute, not the event maximum. */
export const STEP_REFERENCE_MEV = 0.1;

/** Deposit (MeV) that draws a calorimeter shower marker at its base radius. */
export const CALO_REFERENCE_MEV = 10;

const RADIUS_MIN_SCALE = 0.25;
const RADIUS_MAX_SCALE = 8;

/**
 * Tube or sphere radius from an energy deposit. `sqrt(edep / reference)`
 * so a quiet event's hottest hit stays smaller than a real shower, clamped
 * to 0.25×–8× the base so tiny deposits stay visible and large ones don't
 * swallow the detector. A missing deposit keeps the base radius.
 */
export function depositRadius(edepMeV: number | undefined, baseRadius: number, referenceMeV: number): number {
  if (edepMeV === undefined || !Number.isFinite(edepMeV)) {
    return baseRadius;
  }
  if (!(edepMeV > 0) || !(referenceMeV > 0)) {
    return baseRadius * RADIUS_MIN_SCALE;
  }
  const scale = Math.sqrt(edepMeV / referenceMeV);
  return baseRadius * Math.min(RADIUS_MAX_SCALE, Math.max(RADIUS_MIN_SCALE, scale));
}

/**
 * A two-point step is a cylinder on the real endpoints. A Catmull-Rom
 * tube through only two points can bow; the cylinder cannot.
 */
function buildStraightStep(start: Vector3, end: Vector3, radius: number, color: Color): Mesh {
  const delta = end.clone().sub(start);
  const length = Math.max(delta.length(), 1e-3);
  const geometry = new CylinderGeometry(radius, radius, length, 8);
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ color }));
  const direction = delta.length() > 1e-8 ? delta.normalize() : new Vector3(0, 1, 0);
  mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction));
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.userData['stepStart'] = start.toArray();
  mesh.userData['stepEnd'] = end.toArray();
  return mesh;
}

/**
 * Builds a track mesh from a polyline of points.
 *
 * NOTE (simplification vs. upstream Phoenix): real Phoenix renders tracks
 * with a custom fat-line BufferGeometry + shader material (see
 * objects/tracks.ts in HSF/phoenix) so line thickness is resolution
 * independent. THREE.Line's linewidth is unreliable across platforms, so
 * here we use a TubeGeometry along a smooth curve through the points
 * instead - visually similar (a thick, colored track) with no custom
 * shader code. A single step (two points) is a straight cylinder so the
 * drawn segment stays on the Geant4 endpoints.
 *
 * Default radius (0.2) is scaled to detector geometry (mm): thin enough to
 * not dominate the view but thick enough to see clearly.
 */
export function buildTrack(points: Vector3[], color: Color, radius = 0.2): Mesh {
  if (points.length === 2) {
    return buildStraightStep(points[0], points[1], radius, color);
  }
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

/**
 * Builds a dashed line connecting a polyline of points. Useful for
 * visualizing inferred particle tracks (connecting individual hits into a
 * continuous path). Uses THREE.Line + LineDashedMaterial for the native
 * dashing support; dash size/spacing are visual-only parameters since
 * Line width itself is unreliable cross-platform (same limitation noted
 * for buildTrack's use of TubeGeometry).
 */
export function buildDashedTrack(
  points: Vector3[],
  color: Color,
  dashSize = 5,
  gapSize = 3,
): Line {
  const geometry = new LineBufferGeometry();
  const positions = new Float32Array(points.length * 3);
  points.forEach((point, i) => {
    positions[i * 3] = point.x;
    positions[i * 3 + 1] = point.y;
    positions[i * 3 + 2] = point.z;
  });
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const material = new LineDashedMaterial({
    color,
    dashSize,
    gapSize,
    linewidth: 2, // Cross-platform linewidth is unreliable; this is a hint only
  });
  const line = new Line(geometry, material);
  line.computeLineDistances();
  return line;
}
