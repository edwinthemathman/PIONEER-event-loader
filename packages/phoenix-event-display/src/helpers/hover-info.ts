import { Object3D } from 'three';
import type { StripState } from '../loaders/objects/atar-strips';

/** Info to show when hovering a 3D object - see resolveHoverInfo(). */
export interface HoverInfo {
  label: string; // Detector subsystem where the particle came from (Tracker, ATAR, Calo, DTAR, Halo Monitor)
  pdgid?: number;
  time?: number;
  /** Energy deposited (MeV) - per hit, or summed per crystal for a lit calorimeter crystal. */
  edep?: number;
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
 * A calorimeter crystal lit by a shower (SceneManager.lightCrystal())
 * reports its copy number and the event's summed energy in it. Anything else
 * falls back to the object's own `name` (e.g. a geometry mesh, which carries
 * its ROOT TGeoManager volume name - see ImportManager.loadGeometryFromRoot()).
 */
export function resolveHoverInfo(object: Object3D, instanceId?: number): HoverInfo | null {
  // A hit ATAR strip (paintStripHits() keeps the instance → strip mapping).
  if (object.userData['stripPlane'] !== undefined && instanceId !== undefined) {
    const strip = (object.userData['strips'] as StripState[] | undefined)?.[instanceId];
    if (strip) {
      return {
        label: `ATAR layer ${strip.layer} · ${strip.side} (${strip.side === 'front' ? 'x' : 'y'}) · strip ${strip.strip}`,
        time: strip.firstTime,
        edep: strip.edep,
      };
    }
  }
  if (object.userData['pdgid'] !== undefined) {
    const collectionName = object.parent?.name ?? '';
    return {
      label: COLLECTION_LABELS[collectionName] ?? (collectionName || 'Unknown'),
      pdgid: object.userData['pdgid'] as number,
      time: object.userData['time'] as number | undefined,
      edep: object.userData['edep'] as number | undefined,
    };
  }
  if (object.userData['lit']) {
    return {
      label: `Crystal ${object.userData['crystalId'] ?? ''}`.trim(),
      time: object.userData['litTime'] as number,
      edep: object.userData['litEdep'] as number,
    };
  }
  if (object.name) {
    return { label: object.name };
  }
  return null;
}
