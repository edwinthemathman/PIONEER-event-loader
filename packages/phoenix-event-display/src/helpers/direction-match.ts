import { Box3, Vector3 } from 'three';
import type { CrystalInfo } from './crystal-matcher';
import type { EventTruthDecay } from '../loaders/truth';

/** One ATAR step, reduced to what the ATAR view needs (positions in mm, at the step midpoint). */
export interface AtarHitRecord {
  /** Index into the event's raw `atar` field. */
  index: number;
  trackID: number;
  pdgid: number;
  time: number;
  edep: number;
  x: number;
  y: number;
  z: number;
}

/** A place a hit-built vector can start from. */
export interface StopPoint {
  /** Stable key for the UI ("decay:2", "hit"). */
  key: string;
  label: string;
  position: Vector3;
  time: number;
}

/** Energy, by crystal, deposited in this event (subset of CrystalEnergy). */
export interface CrystalDeposit {
  caloID: number;
  edep: number;
  time: number;
}

export interface ConeSummary {
  crystals: number;
  /** Energy (MeV) in the matched crystals. */
  edep: number;
  /** edep / the event's total calorimeter energy, 0-1 (0 when the calo is empty). */
  fraction: number;
  /** Earliest time a matched crystal fired (ns), or null when none fired. */
  firstTime: number | null;
  /** firstTime minus the vector's time (ns). */
  deltaT: number | null;
  /** True when a matched crystal fired before the ATAR hits - it cannot be caused by them. */
  beforeHits: boolean;
}

const PARTICLE_NAMES: Record<number, string> = { 211: 'π⁺', [-211]: 'π⁻', [-13]: 'μ⁺', 13: 'μ⁻', [-11]: 'e⁺', 11: 'e⁻' };

/**
 * Every decay vertex inside the ATAR (the candidate stop points), earliest
 * first, plus the earliest selected hit as a fallback when there's no truth.
 */
export function stopPointOptions(hits: AtarHitRecord[], decays: EventTruthDecay[], atarBox: Box3 | null): StopPoint[] {
  const options: StopPoint[] = [];
  const inside = (p: Vector3): boolean => !atarBox || atarBox.containsPoint(p);
  decays
    .map((decay, i) => ({ decay, i, position: new Vector3(decay.position.x, decay.position.y, decay.position.z) }))
    .filter(({ position }) => inside(position))
    .sort((a, b) => a.decay.time - b.decay.time)
    .forEach(({ decay, i, position }) => {
      const name = PARTICLE_NAMES[decay.motherPdgid] ?? `PDG ${decay.motherPdgid}`;
      options.push({ key: `decay:${i}`, label: `${name} stop (${decay.time.toFixed(1)} ns)`, position, time: decay.time });
    });
  const first = earliest(hits);
  if (first) {
    options.push({ key: 'hit', label: 'Earliest selected hit', position: new Vector3(first.x, first.y, first.z), time: first.time });
  }
  return options;
}

/**
 * The default stop point for a selection: the latest ATAR decay vertex at or
 * before the earliest selected hit (the π⁺ stop for pion hits, the μ⁺ stop for
 * positron hits), or the earliest selected hit when no vertex qualifies.
 */
export function stopPointFor(hits: AtarHitRecord[], decays: EventTruthDecay[], atarBox: Box3 | null): StopPoint | null {
  const options = stopPointOptions(hits, decays, atarBox);
  const first = earliest(hits);
  if (!first) {
    return null;
  }
  const vertices = options.filter((o) => o.key !== 'hit' && o.time <= first.time);
  return vertices.length > 0 ? vertices[vertices.length - 1] : (options.find((o) => o.key === 'hit') ?? null);
}

function earliest(hits: AtarHitRecord[]): AtarHitRecord | null {
  return hits.reduce<AtarHitRecord | null>((best, hit) => (!best || hit.time < best.time ? hit : best), null);
}

/** Energy-weighted centre of the hits (plain mean when no energy was deposited). */
export function hitCentroid(hits: AtarHitRecord[]): Vector3 | null {
  if (hits.length === 0) {
    return null;
  }
  const total = hits.reduce((sum, hit) => sum + Math.max(hit.edep, 0), 0);
  const centre = new Vector3();
  for (const hit of hits) {
    centre.add(new Vector3(hit.x, hit.y, hit.z).multiplyScalar(total > 0 ? Math.max(hit.edep, 0) : 1));
  }
  return centre.multiplyScalar(1 / (total > 0 ? total : hits.length));
}

/** Unit direction from the origin to the hits' centre; null when they coincide. */
export function hitVector(origin: Vector3, hits: AtarHitRecord[]): Vector3 | null {
  const centre = hitCentroid(hits);
  if (!centre) {
    return null;
  }
  const direction = centre.sub(origin);
  return direction.length() < 1e-6 ? null : direction.normalize();
}

/** Crystals whose centre lies within `halfAngleRad` of the ray from `origin` along `direction`. */
export function crystalsInCone(origin: Vector3, direction: Vector3, halfAngleRad: number, crystals: CrystalInfo[]): CrystalInfo[] {
  const axis = direction.clone().normalize();
  const cosLimit = Math.cos(halfAngleRad);
  return crystals.filter((crystal) => {
    const toward = crystal.centroid.clone().sub(origin);
    const length = toward.length();
    return length > 0 && toward.dot(axis) / length >= cosLimit;
  });
}

/** What the calorimeter recorded inside one vector's cone. */
export function coneSummary(matched: CrystalInfo[], deposits: CrystalDeposit[], vectorTime: number): ConeSummary {
  const ids = new Set(matched.map((crystal) => crystal.volumeId));
  const inCone = deposits.filter((deposit) => ids.has(deposit.caloID));
  const total = deposits.reduce((sum, deposit) => sum + deposit.edep, 0);
  const edep = inCone.reduce((sum, deposit) => sum + deposit.edep, 0);
  const firstTime = inCone.length > 0 ? Math.min(...inCone.map((deposit) => deposit.time)) : null;
  const deltaT = firstTime === null ? null : firstTime - vectorTime;
  return {
    crystals: matched.length,
    edep,
    fraction: total > 0 ? edep / total : 0,
    firstTime,
    deltaT,
    beforeHits: deltaT !== null && deltaT < 0,
  };
}

/** Polar (from +z) and azimuthal angles of a direction, in degrees - the calo map's axes. */
export function thetaPhiDeg(direction: Vector3): { theta: number; phi: number } {
  const length = direction.length() || 1;
  const theta = (Math.acos(Math.min(1, Math.max(-1, direction.z / length))) * 180) / Math.PI;
  const phi = (Math.atan2(direction.y, direction.x) * 180) / Math.PI;
  return { theta, phi };
}
