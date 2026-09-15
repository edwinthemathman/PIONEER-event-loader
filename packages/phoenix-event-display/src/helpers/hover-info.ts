import { Object3D } from 'three';

/** Info to show when hovering a 3D object - see resolveHoverInfo(). */
export interface HoverInfo {
  label: string; // Detector subsystem where the particle came from (Tracker, ATAR, Calo, DTAR, Halo Monitor)
  pdgid?: number;
  time?: number;
}

/**
 * Maps an event-data collection Group's name (see RntupleEventLoader's
 * addCollection()/calo builder in buildEventData()) to a human-readable
 * subsystem label.
 */
const COLLECTION_LABELS: Record<string, string> = {
  RNTupleTracker: 'Tracker',
  RNTupleAtar: 'ATAR',
  RNTupleCalo: 'Calo',
  RNTupleDtar: 'DTAR',
  RNTupleHaloMon: 'Halo Monitor',
};

/**
 * Resolves what to show for a hovered/selected 3D object. Event-data
 * hit/track meshes carry `pdgid`/`time` in userData (set by
 * RntupleEventLoader) with their immediate parent set to the named
 * collection Group they came from (Tracker, ATAR, Calo, DTAR, Halo Monitor).
 * The detector label is derived from that parent name rather than needing a
 * redundant per-mesh tag - this also means any future collection following
 * the same naming convention is automatically covered here, falling back to
 * the raw group name for one not yet in COLLECTION_LABELS.
 *
 * Falls back to the object's own `name` for anything else (e.g. a geometry
 * mesh, which carries its ROOT TGeoManager volume name - see
 * ImportManager.loadGeometryFromRoot()) - a bonus if a bare geometry volume
 * itself is what's hovered rather than event data.
 */
export function resolveHoverInfo(object: Object3D): HoverInfo | null {
  if (object.userData['pdgid'] !== undefined) {
    const collectionName = object.parent?.name ?? '';
    return {
      label: COLLECTION_LABELS[collectionName] ?? (collectionName || 'Unknown'),
      pdgid: object.userData['pdgid'] as number,
      time: object.userData['time'] as number | undefined,
    };
  }
  if (object.name) {
    return { label: object.name };
  }
  return null;
}
