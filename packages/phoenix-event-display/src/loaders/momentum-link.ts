import { Color, Group, Vector3 } from 'three';
import { buildArrow } from './objects/tracks';
import { arrowLength } from './truth';

/** Same-track calorimeter cluster is kept when the tracker agrees within this angle. */
export const ANGLE_MATCH_LIMIT_RAD = (15 * Math.PI) / 180;

export const MOMENTUM_COLLECTION = 'RNTupleMomentum';

/** One Geant4 step in the ATAR or the tracker (mm). */
export interface StepHit {
  trackID: number;
  time: number;
  pdgid: number;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

/** One calorimeter shower centroid (mm). */
export interface CaloShowerPoint {
  trackID: number;
  edep: number;
  time: number;
  x: number;
  y: number;
  z: number;
}

/** A momentum arrow from an ATAR exit toward a calorimeter cluster. */
export interface MomentumLink {
  trackID: number;
  pdgid: number;
  time: number;
  /** Last ATAR-hit endpoint (mm). */
  atarExit: Vector3;
  /** Energy-weighted cluster center the arrow points at (mm). */
  centroid: Vector3;
  /** Unit direction from the ATAR exit toward the centroid. */
  direction: Vector3;
  /** Drawn length (mm), from |p|. Not the ATAR-to-calo distance. */
  length: number;
  momentum: number;
  /** Tracker-step polar angle from +z, when the tracker saw this particle. */
  trackerTheta: number | null;
  /** Polar angle of the ATAR-to-centroid direction. */
  clusterTheta: number;
  /** Angle between the tracker step and the ATAR-to-centroid direction. */
  angleDelta: number;
  /** True when the same-track cluster was replaced by a closer angle. */
  angleMatched: boolean;
}

export interface MomentumMatchInput {
  atarHits: StepHit[];
  trackerHits: StepHit[];
  caloShowers: CaloShowerPoint[];
  /** |p| in MeV at the ATAR exit. Null skips the particle (no invented momentum). */
  momentumAt: (trackID: number, atarExit: Vector3) => number | null;
}

interface Centroid {
  trackID: number;
  position: Vector3;
  time: number;
}

function thetaFromZ(direction: Vector3): number {
  const z = direction.length() > 0 ? direction.z / direction.length() : 1;
  return Math.acos(Math.min(1, Math.max(-1, z)));
}

function angleBetween(a: Vector3, b: Vector3): number {
  const denom = a.length() * b.length();
  if (denom === 0) {
    return Infinity;
  }
  return Math.acos(Math.min(1, Math.max(-1, a.dot(b) / denom)));
}

/** Energy-weighted center of one track's calorimeter showers. */
function centroidsOf(showers: CaloShowerPoint[]): Centroid[] {
  const grouped = new Map<number, CaloShowerPoint[]>();
  for (const shower of showers) {
    const list = grouped.get(shower.trackID) ?? [];
    list.push(shower);
    grouped.set(shower.trackID, list);
  }
  const centroids: Centroid[] = [];
  for (const [trackID, hits] of grouped) {
    const weighted = hits.reduce((sum, hit) => sum + Math.max(hit.edep, 0), 0);
    const position = new Vector3();
    for (const hit of hits) {
      const weight = weighted > 0 ? Math.max(hit.edep, 0) : 1;
      position.addScaledVector(new Vector3(hit.x, hit.y, hit.z), weight);
    }
    position.multiplyScalar(1 / (weighted > 0 ? weighted : hits.length));
    centroids.push({ trackID, position, time: Math.min(...hits.map((hit) => hit.time)) });
  }
  return centroids;
}

function trackerDirection(hits: StepHit[]): Vector3 | null {
  const sum = new Vector3();
  for (const hit of hits) {
    sum.add(new Vector3(hit.x1 - hit.x0, hit.y1 - hit.y0, hit.z1 - hit.z0));
  }
  if (sum.length() < 1e-6) {
    return null;
  }
  return sum.normalize();
}

/**
 * One arrow per particle that stops in the ATAR and deposits in the
 * calorimeter. The same-track cluster is used when the tracker step points
 * within 15° of it; otherwise the cluster whose direction best matches the
 * tracker is used and the link is marked angle-matched.
 */
export function matchMomentumArrows(input: MomentumMatchInput): MomentumLink[] {
  const atarByTrack = new Map<number, StepHit[]>();
  for (const hit of input.atarHits) {
    const list = atarByTrack.get(hit.trackID) ?? [];
    list.push(hit);
    atarByTrack.set(hit.trackID, list);
  }
  const trackerByTrack = new Map<number, StepHit[]>();
  for (const hit of input.trackerHits) {
    const list = trackerByTrack.get(hit.trackID) ?? [];
    list.push(hit);
    trackerByTrack.set(hit.trackID, list);
  }
  const centroids = centroidsOf(input.caloShowers);
  const links: MomentumLink[] = [];

  for (const [trackID, hits] of atarByTrack) {
    const same = centroids.find((centroid) => centroid.trackID === trackID);
    if (!same) {
      continue;
    }
    const last = hits.reduce((best, hit) => (hit.time >= best.time ? hit : best));
    const atarExit = new Vector3(last.x1, last.y1, last.z1);
    const momentum = input.momentumAt(trackID, atarExit);
    if (momentum === null || !(momentum > 0)) {
      continue;
    }

    const trackerDir = trackerDirection(trackerByTrack.get(trackID) ?? []);
    let chosen = same;
    let angleMatched = false;
    let angleDelta = trackerDir ? angleBetween(trackerDir, same.position.clone().sub(atarExit)) : 0;
    if (trackerDir && angleDelta > ANGLE_MATCH_LIMIT_RAD) {
      let bestDelta = Infinity;
      for (const centroid of centroids) {
        const delta = angleBetween(trackerDir, centroid.position.clone().sub(atarExit));
        if (delta < bestDelta) {
          bestDelta = delta;
          chosen = centroid;
        }
      }
      angleDelta = bestDelta;
      angleMatched = chosen.trackID !== trackID;
    }

    const toward = chosen.position.clone().sub(atarExit);
    if (toward.length() < 1e-6) {
      continue;
    }
    const direction = toward.normalize();
    links.push({
      trackID,
      pdgid: last.pdgid,
      time: last.time,
      atarExit,
      centroid: chosen.position.clone(),
      direction,
      length: arrowLength(momentum),
      momentum,
      trackerTheta: trackerDir ? thetaFromZ(trackerDir) : null,
      clusterTheta: thetaFromZ(direction),
      angleDelta,
      angleMatched,
    });
  }
  return links;
}

function tag(object: Group, data: Record<string, unknown>): void {
  object.traverse((node) => Object.assign(node.userData, data));
}

/** Arrows anchored at the ATAR exit. The calorimeter view moves the head onto the cluster. */
export function buildMomentumCollection(links: MomentumLink[], colorFor: (pdgid: number) => Color): Group {
  const group = new Group();
  group.name = MOMENTUM_COLLECTION;
  group.userData['excludeFromTimeSeries'] = true;

  for (const link of links) {
    const arrow = buildArrow(new Vector3(), link.direction, link.length, colorFor(link.pdgid));
    arrow.position.copy(link.atarExit);
    tag(arrow, {
      time: link.time,
      pdgid: link.pdgid,
      trackID: link.trackID,
      momentum: link.momentum,
      truthKind: 'ATAR → calo',
      trackerTheta: link.trackerTheta,
      clusterTheta: link.clusterTheta,
      angleDelta: link.angleDelta,
      angleMatched: link.angleMatched,
    });
    arrow.userData['direction'] = link.direction;
    arrow.userData['arrowLength'] = link.length;
    arrow.userData['atarExit'] = link.atarExit;
    arrow.userData['centroid'] = link.centroid;
    group.add(arrow);
  }
  return group;
}

/** Moves each arrow's tail so the head sits on the cluster, or back to the ATAR exit. */
export function placeMomentumArrows(collection: Group | undefined, anchor: 'atar' | 'calo'): void {
  if (!collection) {
    return;
  }
  for (const arrow of collection.children) {
    const direction = arrow.userData['direction'] as Vector3 | undefined;
    const length = arrow.userData['arrowLength'] as number | undefined;
    const atarExit = arrow.userData['atarExit'] as Vector3 | undefined;
    const centroid = arrow.userData['centroid'] as Vector3 | undefined;
    if (!direction || length === undefined || !atarExit || !centroid) {
      continue;
    }
    if (anchor === 'calo') {
      arrow.position.copy(centroid).addScaledVector(direction, -length);
    } else {
      arrow.position.copy(atarExit);
    }
  }
}
