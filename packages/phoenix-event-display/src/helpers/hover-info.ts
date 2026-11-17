import { Object3D } from 'three';
import type { StripState } from '../loaders/objects/atar-strips';
import type { ParticleInfo } from '../loaders/truth';

/** Info to show when hovering a 3D object - see resolveHoverInfo(). */
export interface HoverInfo {
  /** What was hovered: the detector subsystem (Tracker, ATAR, Calo, ...), a truth object, a strip or crystal. */
  label: string;
  pdgid?: number;
  time?: number;
  /** Energy deposited (MeV) - per hit, summed per strip, or summed per crystal. */
  edep?: number;
  /** Geant4 track ID of the particle this belongs to - shift+click follows it. */
  trackID?: number;
  /** Where the particle came from, e.g. "from μ⁺ decay at 201 ns" (needs the MC-truth fields). */
  origin?: string;
  /** Geant4 process that created the particle (trajectory files only). */
  process?: string;
  /** Tracker θ, cluster θ, and whether the calo cluster was chosen by angle. */
  detail?: string;
}

/**
 * Maps an event-data collection Group's name (see RntupleEventLoader's
 * buildEventData()) to a human-readable label.
 */
const COLLECTION_LABELS: Record<string, string> = {
  RNTupleTracker: 'Tracker',
  RNTupleAtar: 'ATAR',
  RNTupleCalo: 'Calo',
  RNTupleDtar: 'DTAR',
  RNTupleHaloMon: 'Halo Monitor',
  RNTupleTruth: 'Truth',
  RNTupleTrajectories: 'Trajectory',
  RNTupleReco: 'Reco',
  RNTupleMomentum: 'Momentum',
};

function formatDegrees(radians: number): string {
  return `${((radians * 180) / Math.PI).toFixed(0)}°`;
}

/** Tracker and cluster polar angles stored on a momentum arrow. */
function angleDetail(userData: Record<string, unknown>): string | undefined {
  const cluster = userData['clusterTheta'];
  if (typeof cluster !== 'number') {
    return undefined;
  }
  const parts: string[] = [];
  const tracker = userData['trackerTheta'];
  if (typeof tracker === 'number') {
    parts.push(`tracker θ ${formatDegrees(tracker)}`);
  }
  parts.push(`cluster θ ${formatDegrees(cluster)}`);
  const delta = userData['angleDelta'];
  if (typeof delta === 'number' && Number.isFinite(delta)) {
    parts.push(`Δ ${formatDegrees(delta)}`);
  }
  if (userData['angleMatched'] === true) {
    parts.push('matched by angle');
  }
  return parts.join(' · ');
}

/** Nearest ancestor (including the object) that satisfies `test`. */
function findAncestor(object: Object3D, test: (node: Object3D) => boolean): Object3D | undefined {
  for (let node: Object3D | null = object; node; node = node.parent) {
    if (test(node)) {
      return node;
    }
  }
  return undefined;
}

function particleFor(object: Object3D, trackID: number | undefined): ParticleInfo | undefined {
  if (trackID === undefined) {
    return undefined;
  }
  const eventGroup = findAncestor(object, (node) => node.userData['particles'] instanceof Map);
  return (eventGroup?.userData['particles'] as Map<number, ParticleInfo> | undefined)?.get(trackID);
}

/**
 * Resolves what to show for a hovered/selected 3D object.
 *
 * - **Event data** (hits, truth objects, trajectories) carries `pdgid`,
 *   `time` and `trackID` in userData. Its label comes from the collection
 *   Group it sits under: the nearest ancestor, since truth arrows and
 *   soft-secondary trajectories are nested a level deeper. Its provenance
 *   comes from the event group's `particles` index.
 * - **ATAR strips** in strip mode resolve through `instanceId`
 *   (paintStripHits() keeps the instance → strip mapping).
 * - **Lit calorimeter crystals** report their copy number and the event's
 *   summed energy in them.
 * - **Anything else** falls back to its own `name`, e.g. a geometry volume.
 */
export function resolveHoverInfo(object: Object3D, instanceId?: number): HoverInfo | null {
  if (object.userData['stripPlane'] !== undefined && instanceId !== undefined) {
    const strip = (object.userData['strips'] as StripState[] | undefined)?.[instanceId];
    if (strip) {
      const trackID = strip.trackIDs.size === 1 ? [...strip.trackIDs][0] : undefined;
      const particle = particleFor(object, trackID);
      return {
        label: `ATAR layer ${strip.layer} · ${strip.side} (${strip.side === 'front' ? 'x' : 'y'}) · strip ${strip.strip}`,
        time: strip.firstTime,
        edep: strip.edep,
        trackID: trackID ?? [...strip.trackIDs].sort((a, b) => a - b)[0],
        pdgid: particle?.pdgid,
        origin:
          strip.trackIDs.size > 1 ? `${strip.trackIDs.size} particles: TIDs ${[...strip.trackIDs].sort((a, b) => a - b).join(', ')}` : particle?.origin,
      };
    }
  }

  // Reconstruction objects: a crystal or cluster has no single particle.
  if (object.userData['recoKind'] !== undefined && object.userData['pdgid'] === undefined) {
    const crystal = object.userData['crystalId'] as number | undefined;
    return {
      label: `Reco · ${object.userData['recoKind']}${crystal ? ` ${crystal}` : ''}`,
      time: object.userData['time'] as number | undefined,
      edep: object.userData['edep'] as number | undefined,
    };
  }
  if (object.userData['pdgid'] !== undefined) {
    const collection = findAncestor(object, (node) => node.name in COLLECTION_LABELS);
    const truthKind = (object.userData['truthKind'] ?? object.userData['recoKind']) as string | undefined;
    const base = collection ? COLLECTION_LABELS[collection.name] : object.parent?.name || 'Unknown';
    const trackID = object.userData['trackID'] as number | undefined;
    const particle = particleFor(object, trackID);
    return {
      label: truthKind ? `${base} · ${truthKind}` : base,
      pdgid: object.userData['pdgid'] as number,
      time: object.userData['time'] as number | undefined,
      edep: object.userData['edep'] as number | undefined,
      trackID,
      origin: particle?.origin,
      process: (object.userData['process'] as string | undefined) ?? particle?.creatorProcess,
      detail: angleDetail(object.userData),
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
