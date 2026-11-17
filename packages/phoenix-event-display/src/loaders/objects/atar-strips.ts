import { BoxGeometry, Color, Group, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';

/**
 * The ATAR's real strip layout, in mm, from PIONEER's generation files:
 * - `pioneer-workspace/baseline_geometry.json`: nLayers 48 (sensor planes),
 *   nStrips 100, stripWidth 0.02 cm, stripLength 2 cm, stripThickness
 *   0.012 cm, layerStagger 0.03 cm.
 * - `g4run/baseline_geometry.gdml`: 24 `atar_sandwich_layer_N` at 0.288 mm
 *   pitch (layer n's global z = 0.288·n), each holding a front sensor
 *   (z −0.0695 mm, strips along Y at x = (i − 49.5)·0.2 mm) and a back
 *   sensor (z +0.0695 mm, rotated −90° so its strips run along X at
 *   y = (i − 49.5)·0.2 mm). The ±0.3 mm stagger flips sign with layer
 *   parity: even layers put the front sensor at y = +0.3 and the back at
 *   x = −0.3, odd layers the opposite.
 *
 * Built synthetically because jsroot never builds this level: the strip
 * level holds 9696 nodes, past its default 1000-node cap. Validated against
 * real data: all 175,854 ATAR hits in 200 michel_sim.root events fall inside
 * the strip box their pxlID decodes to.
 */
export const ATAR_STRIP_GEOMETRY = {
  firstPxlID: 100000,
  planes: 48,
  stripsPerPlane: 100,
  pitch: 0.2,
  stripLength: 20,
  stripThickness: 0.12,
  layerPitch: 0.288,
  sensorZOffset: 0.0695,
  stagger: 0.3,
} as const;

// Hits merged per strip below this total are dropped, matching PIONEER's
// reference notebook (make-general-atar-event-display.ipynb).
export const STRIP_EDEP_THRESHOLD_MEV = 1e-3;

export type StripSide = 'front' | 'back';

export interface StripAddress {
  /** Sensor plane, 0-47 (front and back of each sandwich layer). */
  plane: number;
  /** Sandwich layer, 0-23 (= AtarLayer{layer}). */
  layer: number;
  side: StripSide;
  strip: number;
}

/**
 * pxlID is the strip's Geant4 copy number (PIAtarSD.cc:62):
 * `100000 + 200·layer + 100·side + strip`, side 0 = front, 1 = back.
 */
export function decodePxlID(pxlID: number): StripAddress | null {
  const offset = pxlID - ATAR_STRIP_GEOMETRY.firstPxlID;
  if (!Number.isInteger(pxlID) || offset < 0 || offset >= ATAR_STRIP_GEOMETRY.planes * ATAR_STRIP_GEOMETRY.stripsPerPlane) {
    return null;
  }
  const plane = Math.floor(offset / ATAR_STRIP_GEOMETRY.stripsPerPlane);
  return { plane, layer: plane >> 1, side: plane % 2 === 0 ? 'front' : 'back', strip: offset % ATAR_STRIP_GEOMETRY.stripsPerPlane };
}

/** The measured coordinate's axis: front strips measure x (run along y), back strips measure y. */
export function measuredAxis(side: StripSide): 'x' | 'y' {
  return side === 'front' ? 'x' : 'y';
}

/** Global centre of a strip (mm), in the same Geant4 world frame as the hit positions. */
export function stripCenter(plane: number, strip: number): Vector3 {
  const g = ATAR_STRIP_GEOMETRY;
  const layer = plane >> 1;
  const front = plane % 2 === 0;
  const along = (strip - (g.stripsPerPlane - 1) / 2) * g.pitch;
  const stagger = (layer % 2 === 0 ? 1 : -1) * g.stagger;
  const z = g.layerPitch * layer + (front ? -g.sensorZOffset : g.sensorZOffset);
  return front ? new Vector3(along, stagger, z) : new Vector3(-stagger, along, z);
}

/** Box dimensions (x, y, z) of one strip on a given side. */
export function stripSize(side: StripSide): Vector3 {
  const g = ATAR_STRIP_GEOMETRY;
  return side === 'front'
    ? new Vector3(g.pitch, g.stripLength, g.stripThickness)
    : new Vector3(g.stripLength, g.pitch, g.stripThickness);
}

export const STRIP_PLANE_PREFIX = 'AtarStripPlane';

/**
 * Builds the 48 sensor planes as `AtarStripPlane{p}` groups, each holding
 * a faint outline of all 100 strips plus a second InstancedMesh ("StripHits")
 * that paintStripHits() fills with just the strips the current event hit.
 * Instance matrices are in the global frame, so callers should
 * `layer.attach(plane)` (which preserves world transforms) to parent each
 * plane under its sandwich layer - so the exploded view and layer slider
 * move/dim strips along with their layer for free. Materials are per plane
 * for the same reason: dimming one layer must not dim them all.
 */
export function buildAtarStripPlanes(): Group[] {
  const g = ATAR_STRIP_GEOMETRY;
  const unitBox = new BoxGeometry(1, 1, 1);
  const planes: Group[] = [];
  const matrix = new Matrix4();
  const identity = new Quaternion();

  for (let p = 0; p < g.planes; p++) {
    const side: StripSide = p % 2 === 0 ? 'front' : 'back';
    const size = stripSize(side);

    // Slightly undersized so the hit boxes (full size) enclose the outline
    // instead of z-fighting with it.
    const outline = new InstancedMesh(
      unitBox,
      new MeshBasicMaterial({ color: 0x9fb3c8, transparent: true, opacity: 0.07, depthWrite: false }),
      g.stripsPerPlane,
    );
    outline.name = 'StripOutline';
    outline.raycast = () => {}; // never hover-picks over the real hits
    const outlineSize = size.clone().multiply(new Vector3(side === 'front' ? 0.8 : 1, side === 'front' ? 1 : 0.8, 0.9));
    for (let s = 0; s < g.stripsPerPlane; s++) {
      outline.setMatrixAt(s, matrix.compose(stripCenter(p, s), identity, outlineSize));
    }

    const hits = new InstancedMesh(unitBox, new MeshBasicMaterial({ color: 0xffffff }), g.stripsPerPlane);
    hits.name = 'StripHits';
    hits.count = 0;
    hits.userData['stripPlane'] = p;
    hits.userData['strips'] = [];
    // Instance matrices are global and change per event, so the default
    // per-object frustum culling (on the empty geometry) would be wrong.
    hits.frustumCulled = false;
    outline.frustumCulled = false;

    const plane = new Group();
    plane.name = `${STRIP_PLANE_PREFIX}${p}`;
    plane.userData['plane'] = p;
    plane.userData['side'] = side;
    plane.visible = false;
    plane.add(outline, hits);
    planes.push(plane);
  }
  return planes;
}

/** One ATAR step, the minimal fields the strip view needs. */
export interface StripHitInput {
  pxlID: number;
  edep: number;
  time: number;
  trackID: number;
  pdgid?: number;
}

/** Everything one event deposited in one strip. */
export interface StripState extends StripAddress {
  pxlID: number;
  edep: number;
  /** Earliest step time in the strip (ns) - when it lights up in playback. */
  firstTime: number;
  trackIDs: Set<number>;
  /** Particle species that deposited in this strip. */
  pdgids: Set<number>;
}

/** Merges per-step ATAR hits into per-strip totals (summed edep, earliest time, contributing tracks). */
export function accumulateStripHits(hits: StripHitInput[]): Map<number, StripState> {
  const strips = new Map<number, StripState>();
  for (const hit of hits) {
    let state = strips.get(hit.pxlID);
    if (!state) {
      const address = decodePxlID(hit.pxlID);
      if (!address) {
        continue;
      }
      state = { ...address, pxlID: hit.pxlID, edep: 0, firstTime: Infinity, trackIDs: new Set(), pdgids: new Set() };
      strips.set(hit.pxlID, state);
    }
    state.edep += hit.edep;
    state.firstTime = Math.min(state.firstTime, hit.time);
    state.trackIDs.add(hit.trackID);
    if (hit.pdgid !== undefined) {
      state.pdgids.add(hit.pdgid);
    }
  }
  for (const [pxlID, state] of strips) {
    if (state.edep <= STRIP_EDEP_THRESHOLD_MEV) {
      strips.delete(pxlID);
    }
  }
  return strips;
}

/** A strip stays drawn while any species that hit it is still shown. A strip with no species tag stays drawn. */
export function stripShown(strip: { pdgids?: Set<number> }, hidden: ReadonlySet<number>): boolean {
  if (hidden.size === 0 || !strip.pdgids || strip.pdgids.size === 0) {
    return true;
  }
  for (const pdgid of strip.pdgids) {
    if (!hidden.has(pdgid)) {
      return true;
    }
  }
  return false;
}

const VIRIDIS = ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'].map((hex) => new Color(hex));

/** Viridis (the reference notebook's colormap) at t ∈ [0, 1]. */
export function viridis(t: number): Color {
  const x = Math.min(1, Math.max(0, t)) * (VIRIDIS.length - 1);
  const i = Math.min(Math.floor(x), VIRIDIS.length - 2);
  return VIRIDIS[i].clone().lerp(VIRIDIS[i + 1], x - i);
}

/** Log-scale edep → [0, 1] from the threshold up to the event's hottest strip. */
export function stripEnergyFraction(edep: number, maxEdep: number): number {
  const lo = Math.log10(STRIP_EDEP_THRESHOLD_MEV);
  const hi = Math.log10(Math.max(maxEdep, STRIP_EDEP_THRESHOLD_MEV * 10));
  return (Math.log10(Math.max(edep, STRIP_EDEP_THRESHOLD_MEV)) - lo) / (hi - lo);
}

/**
 * Fills each plane's StripHits mesh with the strips hit at or before
 * `cutoff`, colored by summed energy. When `followedTrackId` is set, strips
 * that track never touched are drawn dim, so one particle's path through
 * the layers stands out.
 */
export function paintStripHits(
  planes: Group[],
  strips: Map<number, StripState>,
  cutoff: number | null,
  followedTrackId: number | null = null,
): void {
  const maxEdep = Math.max(STRIP_EDEP_THRESHOLD_MEV, ...[...strips.values()].map((s) => s.edep));
  const byPlane = new Map<number, StripState[]>();
  for (const state of strips.values()) {
    if (cutoff === null || state.firstTime <= cutoff) {
      const list = byPlane.get(state.plane) ?? [];
      list.push(state);
      byPlane.set(state.plane, list);
    }
  }

  const matrix = new Matrix4();
  const identity = new Quaternion();
  for (const plane of planes) {
    const hits = plane.getObjectByName('StripHits') as InstancedMesh | undefined;
    if (!hits) {
      continue;
    }
    const list = byPlane.get(plane.userData['plane'] as number) ?? [];
    list.forEach((state, i) => {
      hits.setMatrixAt(i, matrix.compose(stripCenter(state.plane, state.strip), identity, stripSize(state.side)));
      const color = viridis(stripEnergyFraction(state.edep, maxEdep));
      if (followedTrackId !== null && !state.trackIDs.has(followedTrackId)) {
        color.multiplyScalar(0.15);
      }
      hits.setColorAt(i, color);
    });
    hits.count = list.length;
    hits.userData['strips'] = list;
    hits.instanceMatrix.needsUpdate = true;
    if (hits.instanceColor) {
      hits.instanceColor.needsUpdate = true;
    }
  }
}
