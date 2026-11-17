import { Box3, InstancedMesh, Matrix4, Mesh, Object3D, Vector3 } from 'three';
import { resolveHoverInfo } from './hover-info';
import { particleLabel } from './particle-label';
import { describeVolumeId, volumeIdFromName } from './volume-key';

/** Where in the event's raw RNTuple record a picked object came from. */
export interface RawRef {
  /** Top-level RNTuple field: info, init, decay, track, tracker, atar, calo, upstream. */
  field: string;
  /** Element within the field (omitted when the object maps to the whole field, e.g. a lit crystal). */
  index?: number;
}

/** What a click in pick mode landed on. */
export interface PickResult {
  kind: 'event' | 'geometry';
  /** Short name for the picked thing, e.g. "e⁺ · ATAR hit" or "atar_sandwich_layer_7". */
  title: string;
  /** Raw record to open (event objects only). */
  raw?: RawRef;
  trackID?: number;
  pdgid?: number;
  /** Key/value lines for the details card. */
  details: Array<[string, string]>;
}

/** Names that are scaffolding, not detector parts, when walking up a geometry path. */
const SCAFFOLDING = new Set(['Geometries', 'EventData']);

function formatNumber(value: number, digits = 2): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(digits);
}

function hasAncestorNamed(object: Object3D, name: string): boolean {
  for (let node: Object3D | null = object.parent; node; node = node.parent) {
    if (node.name === name) {
      return true;
    }
  }
  return false;
}

/** World-space size of an object in millimetres. */
function worldSize(object: Object3D): Vector3 {
  return new Box3().setFromObject(object).getSize(new Vector3());
}

/**
 * Describes a clicked 3D object for the Inspect tab. Event data points at its
 * raw RNTuple record through `userData.raw`; geometry reports its TGeo node
 * name, volume ID and what that ID means, and its world-space size.
 */
export function describePick(object: Object3D, instanceId?: number): PickResult | null {
  const raw = object.userData['raw'] as RawRef | undefined;
  const hover = resolveHoverInfo(object, instanceId);

  const isEventObject =
    raw !== undefined ||
    object.userData['pdgid'] !== undefined ||
    object.userData['stripPlane'] !== undefined ||
    !!object.userData['lit'] ||
    hasAncestorNamed(object, 'EventData');
  if (isEventObject) {
    const details: Array<[string, string]> = [];
    if (raw) {
      details.push(['Raw record', raw.index === undefined ? raw.field : `${raw.field}[${raw.index}]`]);
    }
    if (hover?.pdgid !== undefined) {
      details.push(['Particle', particleLabel(hover.pdgid)]);
    }
    if (hover?.trackID !== undefined) {
      details.push(['Track ID', String(hover.trackID)]);
    }
    if (hover?.time !== undefined) {
      details.push(['Time', `${formatNumber(hover.time)} ns`]);
    }
    if (hover?.edep !== undefined) {
      details.push(['Energy deposit', `${formatNumber(hover.edep, 3)} MeV`]);
    }
    if (hover?.origin) {
      details.push(['Origin', hover.origin]);
    }
    if (hover?.process) {
      details.push(['Created by', hover.process]);
    }
    const litCrystal = object.userData['lit'] && !raw ? ({ field: 'calo' } as RawRef) : undefined;
    return {
      kind: 'event',
      title: hover?.pdgid !== undefined ? `${particleLabel(hover.pdgid)} · ${hover.label}` : (hover?.label ?? (object.name || 'Event object')),
      raw: raw ?? litCrystal,
      trackID: hover?.trackID,
      pdgid: hover?.pdgid,
      details,
    };
  }

  // Detector geometry: name the part from its TGeo node.
  const tgeoName = (object.userData['tgeoName'] as string | undefined) ?? object.name;
  if (!tgeoName) {
    return null;
  }
  const path: string[] = [];
  for (let node: Object3D | null = object; node; node = node.parent) {
    const name = (node.userData['tgeoName'] as string | undefined) ?? node.name;
    // A volume and its single mesh share a name; show it once.
    if (name && !SCAFFOLDING.has(name) && path[0] !== name) {
      path.unshift(name);
    }
  }
  const details: Array<[string, string]> = [['TGeo node', path.join(' / ')]];
  const volumeId = volumeIdFromName(tgeoName);
  if (volumeId !== null) {
    details.push(['Volume ID', String(volumeId)]);
    const kind = describeVolumeId(volumeId);
    if (kind) {
      details.push(['Volume kind', kind]);
    }
  }
  const size = worldSize(object);
  details.push(['Size (mm)', `${formatNumber(size.x, 1)} × ${formatNumber(size.y, 1)} × ${formatNumber(size.z, 1)}`]);
  return { kind: 'geometry', title: tgeoName, details };
}

/** World-space box around a picked object, or one instance of an instanced mesh (an ATAR strip). */
export function pickBounds(object: Object3D, instanceId?: number): Box3 {
  if (object instanceof InstancedMesh && instanceId !== undefined) {
    const matrix = new Matrix4();
    object.getMatrixAt(instanceId, matrix);
    matrix.premultiply(object.matrixWorld);
    if (!object.geometry.boundingBox) {
      object.geometry.computeBoundingBox();
    }
    return object.geometry.boundingBox!.clone().applyMatrix4(matrix);
  }
  const box = new Box3().setFromObject(object);
  // A sub-pixel hit is easier to see (and to frame) with a little padding.
  if (object instanceof Mesh || box.getSize(new Vector3()).length() < 1) {
    box.expandByScalar(0.5);
  }
  return box;
}
