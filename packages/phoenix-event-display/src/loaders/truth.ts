import { Color, Group, Mesh, MeshBasicMaterial, Object3D, OctahedronGeometry, Vector3 } from 'three';
import { buildArrow, buildDashedTrack, buildHit, buildTrajectoryLine } from './objects/tracks';
import { EXCLUDE_FROM_CAMERA_FIT } from '../helpers/bounding-box';
import { decodeEventType } from '../helpers/event-type';
import { isNeutrino, particleLabel } from '../helpers/particle-label';

/*
 * MC-truth records from PIONEER's sim RNTuple, mirroring the C++ headers in
 * pioneer-framework/main/shared/MonteCarlo/include/. Units are Geant4's
 * defaults (mm, ns, MeV) throughout.
 */

type XYZVector = { fCoordinates: { fX: number; fY: number; fZ: number } };

/** PIMCInfo: one per event. `type` is a 64-bit PIEventType bitmask. */
export interface PIMCInfo {
  run: number;
  event: number;
  time?: number;
  type?: number | bigint | string;
  hasPositronStop?: boolean;
  positronStopX?: number;
  positronStopY?: number;
  positronStopZ?: number;
}

/** PIMCInit: the generated primary particle (the beam π⁺, TID 1). */
export interface PIMCInit {
  pdgid: number;
  vtx_x: number;
  vtx_y: number;
  vtx_z: number;
  mom_x: number;
  mom_y: number;
  mom_z: number;
  time: number;
}

/** PIMCDecay: one per decay (π⁺→μ⁺ν, μ⁺→e⁺νν̄, ...), with daughter momenta at the vertex. */
export interface PIMCDecay {
  motherPDGID: number;
  motherTID: number;
  time: number;
  posX: number;
  posY: number;
  posZ: number;
  daughterPDGID: number[];
  daughterTID: number[];
  daughterMom: XYZVector[];
}

/**
 * PIMCTrack: one per Geant4 track, only present with /output/SaveTrack on.
 * The per-step arrays are parallel; post_* is each step's *end* point
 * (PIMCTrack.hh's own comments wrongly say "beginning").
 */
export interface PIMCTrack {
  pdgid: number;
  trackID: number;
  parentID: number;
  parentProcess: number;
  pre_x: number;
  pre_y: number;
  pre_z: number;
  pre_time: number;
  processID: number[];
  edep: number[];
  post_x: number[];
  post_y: number[];
  post_z: number[];
  post_px: number[];
  post_py: number[];
  post_pz: number[];
  postTime: number[];
}

/** Everything known about one particle (by Geant4 trackID) from the truth fields. */
export interface ParticleInfo {
  trackID: number;
  pdgid: number;
  parentTID?: number;
  birthTime: number;
  birthPos: Vector3;
  decayTime?: number;
  decayPos?: Vector3;
  /** Human-readable provenance, e.g. "from μ⁺ decay at 200.9 ns". */
  origin: string;
  creatorProcess?: string;
}

export interface EventTruthDecay {
  time: number;
  motherPdgid: number;
  motherTID: number;
  position: { x: number; y: number; z: number };
  daughters: Array<{ pdgid: number; trackID: number }>;
}

/** Event-level truth summary for UI (event-class badge, decay chapters). */
export interface EventTruth {
  typeFlags: string[];
  primary?: { pdgid: number; time: number };
  decays: EventTruthDecay[];
  positronStop: { x: number; y: number; z: number } | null;
}

const TRUTH_COLLECTION = 'RNTupleTruth';
const TRAJECTORY_COLLECTION = 'RNTupleTrajectories';
const SOFT_SECONDARIES_GROUP = 'SoftSecondaries';

const VERTEX_RADIUS = 0.6;
const MAX_TRAJECTORIES = 5000;
// Showers in the LYSO produce thousands of low-energy e⁻/γ - drawn only when
// the user asks for "all secondaries", so the decay chain stays readable.
const SOFT_MOMENTUM_MEV = 1;
const MIN_TRAJECTORY_PATH_MM = 1;

function formatNs(t: number): string {
  return `${t < 100 ? t.toFixed(1) : t.toFixed(0)} ns`;
}

function magnitude(v: { fX: number; fY: number; fZ: number }): number {
  return Math.hypot(v.fX, v.fY, v.fZ);
}

/** Arrow length grows with |p| but stays readable at ATAR scale (mm). */
function arrowLength(momentumMeV: number): number {
  return Math.min(12, Math.max(2, 2 + 3 * Math.log10(1 + momentumMeV)));
}

/** Copies `data` onto an object and all its descendants, so hover/time filtering work on any part of e.g. an arrow. */
function tag(object: Object3D, data: Record<string, unknown>): void {
  object.traverse((o) => Object.assign(o.userData, data));
}

/** Maps Geant4 process IDs to names from MCRunHeader.processes (an array of {first, second} pairs). */
export function processNameMap(processes: unknown): Map<number, string> {
  const map = new Map<number, string>();
  if (Array.isArray(processes)) {
    for (const entry of processes as Array<{ first?: number; second?: string }>) {
      if (typeof entry?.first === 'number' && entry.second !== undefined) {
        map.set(entry.first, String(entry.second));
      }
    }
  }
  return map;
}

/**
 * Builds the per-event particle index (trackID → identity + provenance).
 * The primary comes from `init` (always TID 1), decay daughters from
 * `decay`, and - when the file has trajectories - every other tracked
 * secondary from `track`, named by its creator process.
 */
export function buildParticleIndex(
  init: PIMCInit[],
  decays: PIMCDecay[],
  tracks: PIMCTrack[],
  processNames: Map<number, string>,
): Map<number, ParticleInfo> {
  const particles = new Map<number, ParticleInfo>();
  const primary = init[0];
  if (primary) {
    particles.set(1, {
      trackID: 1,
      pdgid: primary.pdgid,
      birthTime: primary.time,
      birthPos: new Vector3(primary.vtx_x, primary.vtx_y, primary.vtx_z),
      origin: 'beam primary',
    });
  }

  for (const decay of [...decays].sort((a, b) => a.time - b.time)) {
    const position = new Vector3(decay.posX, decay.posY, decay.posZ);
    const mother = particles.get(decay.motherTID);
    if (mother) {
      mother.decayTime = decay.time;
      mother.decayPos = position;
    } else {
      particles.set(decay.motherTID, {
        trackID: decay.motherTID,
        pdgid: decay.motherPDGID,
        birthTime: decay.time,
        birthPos: position,
        decayTime: decay.time,
        decayPos: position,
        origin: 'unknown origin',
      });
    }
    decay.daughterTID.forEach((tid, k) => {
      particles.set(tid, {
        trackID: tid,
        pdgid: decay.daughterPDGID[k],
        parentTID: decay.motherTID,
        birthTime: decay.time,
        birthPos: position.clone(),
        origin: `from ${particleLabel(decay.motherPDGID)} decay at ${formatNs(decay.time)}`,
      });
    });
  }

  for (const track of tracks) {
    const creator = track.parentProcess >= 0 ? (processNames.get(track.parentProcess) ?? `proc ${track.parentProcess}`) : undefined;
    const known = particles.get(track.trackID);
    if (known) {
      known.creatorProcess = creator;
      continue;
    }
    const parent = particles.get(track.parentID);
    particles.set(track.trackID, {
      trackID: track.trackID,
      pdgid: track.pdgid,
      parentTID: track.parentID || undefined,
      birthTime: track.pre_time,
      birthPos: new Vector3(track.pre_x, track.pre_y, track.pre_z),
      origin: `${creator ?? 'created'} from ${parent ? particleLabel(parent.pdgid) : 'TID'} ${track.parentID}`,
      creatorProcess: creator,
    });
  }
  return particles;
}

/** Event-level truth (type flags, decay chain, positron stop) for the UI. */
export function summarizeEventTruth(info: PIMCInfo | undefined, init: PIMCInit[], decays: PIMCDecay[]): EventTruth {
  const stop =
    info?.hasPositronStop &&
    Number.isFinite(info.positronStopX) &&
    Number.isFinite(info.positronStopY) &&
    Number.isFinite(info.positronStopZ)
      ? { x: info.positronStopX!, y: info.positronStopY!, z: info.positronStopZ! }
      : null;
  return {
    typeFlags: decodeEventType(info?.type),
    primary: init[0] ? { pdgid: init[0].pdgid, time: init[0].time } : undefined,
    decays: [...decays]
      .sort((a, b) => a.time - b.time)
      .map((d) => ({
        time: d.time,
        motherPdgid: d.motherPDGID,
        motherTID: d.motherTID,
        position: { x: d.posX, y: d.posY, z: d.posZ },
        daughters: d.daughterTID.map((trackID, k) => ({ trackID, pdgid: d.daughterPDGID[k] })),
      })),
    positronStop: stop,
  };
}

/**
 * The decay-tree overlay: primary vertex, a dashed link along each decaying
 * particle's straight-line truth path (birth → decay vertex), a vertex
 * marker at each decay, a momentum arrow per daughter (neutrinos dashed and
 * grey, since they leave no hits), and the positron stop point.
 */
export function buildTruthCollection(
  truth: EventTruth,
  particles: Map<number, ParticleInfo>,
  init: PIMCInit[],
  decays: PIMCDecay[],
  colorFor: (pdgid: number) => Color,
): Group {
  const group = new Group();
  group.name = TRUTH_COLLECTION;
  // The beam primary starts 500 mm upstream at the gun - keep that from
  // dragging the camera framing away from the detector.
  group.userData[EXCLUDE_FROM_CAMERA_FIT] = true;
  // Time-tagged so the scrubber reveals it, but not detector hits.
  group.userData['excludeFromTimeSeries'] = true;

  const primary = init[0];
  if (primary) {
    const vertex = buildHit(new Vector3(primary.vtx_x, primary.vtx_y, primary.vtx_z), colorFor(primary.pdgid), VERTEX_RADIUS);
    tag(vertex, { time: primary.time, pdgid: primary.pdgid, trackID: 1, truthKind: 'primary vertex' });
    group.add(vertex);
  }

  for (const decay of decays) {
    const position = new Vector3(decay.posX, decay.posY, decay.posZ);
    const mother = particles.get(decay.motherTID);
    const motherColor = colorFor(decay.motherPDGID);

    if (mother && mother.birthPos.distanceTo(position) > 1e-6) {
      const link = buildDashedTrack([mother.birthPos, position], motherColor, 0.4, 0.25);
      tag(link, { time: mother.birthTime, pdgid: decay.motherPDGID, trackID: decay.motherTID, truthKind: 'truth path' });
      group.add(link);
    }

    const vertex = buildHit(position, motherColor, VERTEX_RADIUS);
    tag(vertex, { time: decay.time, pdgid: decay.motherPDGID, trackID: decay.motherTID, truthKind: 'decay vertex' });
    group.add(vertex);

    decay.daughterTID.forEach((tid, k) => {
      const pdgid = decay.daughterPDGID[k];
      const mom = decay.daughterMom[k]?.fCoordinates;
      if (!mom || magnitude(mom) === 0) {
        return;
      }
      const arrow = buildArrow(
        position,
        new Vector3(mom.fX, mom.fY, mom.fZ),
        arrowLength(magnitude(mom)),
        colorFor(pdgid),
        isNeutrino(pdgid),
      );
      tag(arrow, { time: decay.time, pdgid, trackID: tid, momentum: magnitude(mom), truthKind: 'momentum' });
      group.add(arrow);
    });
  }

  if (truth.positronStop) {
    const { x, y, z } = truth.positronStop;
    const marker = new Mesh(
      new OctahedronGeometry(1.2),
      new MeshBasicMaterial({ color: colorFor(-11), wireframe: true }),
    );
    marker.position.set(x, y, z);
    tag(marker, { pdgid: -11, truthKind: 'positron stop' });
    group.add(marker);
  }
  return group;
}

/**
 * One thin line per Geant4 track through its per-step positions. Particles
 * in the decay tree, and anything that travels >1 mm and isn't a soft
 * (<1 MeV) e⁻/γ, go in the main group; the rest go in a hidden
 * "SoftSecondaries" subgroup (shower debris), revealed by
 * EventDisplay.setShowAllTrajectories(). `stepTimes` lets the time scrubber
 * grow each line step by step.
 */
export function buildTrajectoryCollection(
  tracks: PIMCTrack[],
  treeTrackIds: Set<number>,
  processNames: Map<number, string>,
  colorFor: (pdgid: number) => Color,
): Group {
  const group = new Group();
  group.name = TRAJECTORY_COLLECTION;
  group.userData[EXCLUDE_FROM_CAMERA_FIT] = true;
  group.userData['excludeFromTimeSeries'] = true;
  const soft = new Group();
  soft.name = SOFT_SECONDARIES_GROUP;
  soft.visible = false;
  group.add(soft);

  let drawn = 0;
  for (const track of tracks) {
    const steps = track.post_x?.length ?? 0;
    if (steps === 0) {
      continue;
    }
    if (drawn >= MAX_TRAJECTORIES) {
      console.warn(`RNTupleTrajectories: capped at ${MAX_TRAJECTORIES} of ${tracks.length} tracks`);
      break;
    }
    const points = [new Vector3(track.pre_x, track.pre_y, track.pre_z)];
    const stepTimes = new Float32Array(steps + 1);
    stepTimes[0] = track.pre_time;
    let path = 0;
    for (let i = 0; i < steps; i++) {
      const point = new Vector3(track.post_x[i], track.post_y[i], track.post_z[i]);
      path += point.distanceTo(points[points.length - 1]);
      points.push(point);
      stepTimes[i + 1] = track.postTime[i];
    }

    const p0 = Math.hypot(track.post_px[0] ?? 0, track.post_py[0] ?? 0, track.post_pz[0] ?? 0);
    const isSoft = (track.pdgid === 11 || track.pdgid === 22) && p0 < SOFT_MOMENTUM_MEV;
    const keep = treeTrackIds.has(track.trackID) || (path > MIN_TRAJECTORY_PATH_MM && !isSoft);

    const line = buildTrajectoryLine(points, colorFor(track.pdgid));
    line.userData['time'] = track.pre_time;
    line.userData['pdgid'] = track.pdgid;
    line.userData['trackID'] = track.trackID;
    line.userData['stepTimes'] = stepTimes;
    line.userData['pathLength'] = path;
    if (track.parentProcess >= 0) {
      line.userData['process'] = processNames.get(track.parentProcess) ?? `proc ${track.parentProcess}`;
    }
    (keep ? group : soft).add(line);
    drawn++;
  }
  return group;
}
