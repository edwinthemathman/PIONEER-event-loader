import { BoxGeometry, Color, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Matrix4, Quaternion, SphereGeometry } from 'three';
// @ts-ignore - jsroot ships no types for its ESM subpath exports (see rntuple-event-loader.ts)
import { openFile } from 'jsroot/io';
// @ts-ignore - see above
import { readHeaderFooter, rntupleProcess } from 'jsroot/rntuple';
// @ts-ignore - see above
import { TSelector } from 'jsroot/tree';
import { EXCLUDE_FROM_CAMERA_FIT } from '../helpers/bounding-box';
import { CrystalInfo, matchCrystalByIndex } from '../helpers/crystal-matcher';
import { decodePxlID, stripCenter, stripSize } from './objects/atar-strips';

/*
 * PIONEER's reconstruction output (`<name>_rec.root`, RNTuple `rec`),
 * written by the Gaudi chain in pioneer-workspace/baseline.py
 * (schedule_full_baseline: fast detector response → tracklet/pattern/cluster
 * reco). Class definitions: pioneer-framework/main/shared/Reco/include/.
 * Units mm / ns / MeV. Coordinates a detector doesn't measure are a
 * −1e9 sentinel (an ATAR strip only measures one transverse coordinate).
 */

type XYZ = { fCoordinates: { fX: number; fY: number; fZ: number } };

/** PIRECTrackletHit: one reconstructed (smeared) hit; fVID is the ATAR strip's copy number. */
interface RecTrackletHit {
  fObsTime: number;
  fObsPos: XYZ;
  fObsEdep: number;
  fVID: number;
  /** Dominant truth particle - links reco back to the sim's trackIDs. */
  fTID: number;
  fPID: number;
}

/** PIRECCaloHit: one crystal's reconstructed energy (fVID = crystal copy number = caloID). */
interface RecCaloHit {
  fPosition: XYZ;
  fEdep: number;
  fTime: number;
  fVID: number;
}

/** PIRECCaloCluster: crystals grouped into one shower. */
interface RecCaloCluster {
  fPosition: XYZ;
  fEdep: number;
  fTime: number;
  fHitIndices: number[];
}

/** PIRECTracklet: ATAR hits the pattern recognition grouped into one particle, with its estimated PID. */
interface RecTracklet {
  fPID: number;
  fAtarHits: number[];
  fObservedTime: number;
  fIsHighIonising: boolean;
}

/** PIRECSummary: event-level reconstructed quantities. */
interface RecSummary {
  fSummedCaloEnergy: number;
  fAtarEnergy: number;
  fTotalEnergy: number;
  fTimeDelay: number;
}

/** PIDERInfo: which sim entry this reco entry came from, and its time offset. */
interface RecMcInfo {
  simIndex: number[];
  tOffset: number[];
}

/** One reconstructed event, already aligned to sim time. */
export interface RecoEvent {
  simIndex: number;
  /** Reco times are sim times + tOffset; subtract it to line reco up with the sim playback clock. */
  tOffset: number;
  atarHits: RecTrackletHit[];
  lysoHits: RecCaloHit[];
  clusters: RecCaloCluster[];
  tracklets: RecTracklet[];
  summary: RecSummary | null;
}

/** Event-level reco numbers for the UI. */
export interface RecoSummary {
  caloEnergy: number;
  atarEnergy: number;
  totalEnergy: number;
  timeDelay: number;
  tracklets: Array<{ pdgid: number; hits: number }>;
}

// jsroot 7.11.1 throws "No columns found" on enum fields (they carry no
// columns of their own); relabelled as std::atomic<…>, it reads their
// underlying-integer child instead - verified to read every field
// correctly against real michel/pienu reco output.
const ENUM_TYPES = new Set([
  'PIDetectorType',
  'PIDERInfo::ProducingProcess',
  'PIRECAtarVertex::EndpointOverlapType',
  'PIRECAtarPattern::MudifNess',
  'PIRECAtarPattern::PidifNess',
]);

const FIELDS = ['_Event_mc_info', '_Event_atar_fr', '_Event_lyso_fr', '_Event_lyso_cluster', '_Event_tracklets', '_Event_summary_realistic'];

interface FieldDescriptor {
  fieldName: string;
  typeName: string;
}

/** Relabels RVec and enum field types so jsroot's RNTuple reader decodes them (see ENUM_TYPES). */
export function patchRecoFieldTypes(fieldDescriptors: FieldDescriptor[]): void {
  for (const field of fieldDescriptors) {
    if (field.typeName.startsWith('ROOT::VecOps::RVec<')) {
      field.typeName = `std::vector<${field.typeName.slice('ROOT::VecOps::RVec<'.length, -1)}>`;
    }
    if (ENUM_TYPES.has(field.typeName)) {
      field.typeName = `std::atomic<${field.typeName}>`;
    }
  }
}

/**
 * A whole reco file, read once. Read sequentially from entry 0 in one pass
 * and cached, never by seeking: jsroot 7.11.1's nested-collection reader
 * mis-reads index lists like a cluster's fHitIndices after a `firstentry`
 * seek (confirmed: 3 items read where ROOT has 7). Reco is ~5 kB per event,
 * so caching all of it costs little. Keyed by `simIndex`: reco keeps only
 * events passing its selection, so some sim events have no reco at all.
 */
export class RecoFile {
  private constructor(private readonly bySimIndex: Map<number, RecoEvent>) {}

  static async open(source: string | File | ArrayBuffer): Promise<RecoFile> {
    const file = await openFile(source as string);
    const tuple = await file.readObject('rec;1');
    await readHeaderFooter(tuple);
    patchRecoFieldTypes(tuple.builder.fieldDescriptors);

    const events = new Map<number, RecoEvent>();
    const selector = new TSelector();
    FIELDS.forEach((field) => selector.addBranch(field, field));
    selector.Process = function () {
      const o = this.tgtobj as Record<string, unknown>;
      const info = o['_Event_mc_info'] as RecMcInfo;
      const simIndex = info.simIndex[0];
      events.set(simIndex, {
        simIndex,
        tOffset: info.tOffset[0] ?? 0,
        atarHits: (o['_Event_atar_fr'] as RecTrackletHit[]) ?? [],
        lysoHits: (o['_Event_lyso_fr'] as RecCaloHit[]) ?? [],
        clusters: (o['_Event_lyso_cluster'] as RecCaloCluster[]) ?? [],
        tracklets: (o['_Event_tracklets'] as RecTracklet[]) ?? [],
        summary: ((o['_Event_summary_realistic'] as RecSummary[]) ?? [])[0] ?? null,
      });
    };
    await rntupleProcess(tuple, selector, {});
    return new RecoFile(events);
  }

  /** Builds a RecoFile from already-decoded events (tests, or other sources). */
  static fromEvents(events: RecoEvent[]): RecoFile {
    return new RecoFile(new Map(events.map((e) => [e.simIndex, e])));
  }

  /** The reco event for a sim entry, or undefined if reco dropped it. */
  eventForSimEntry(simEntry: number): RecoEvent | undefined {
    return this.bySimIndex.get(simEntry);
  }

  get size(): number {
    return this.bySimIndex.size;
  }
}

export const RECO_COLLECTION = 'RNTupleReco';
// Reco is drawn as outlines in one light accent, so it never reads as truth.
const RECO_COLOR = new Color(0x7fe3ff);
// Tracklet PID tints keep reco readable as "reconstructed as π / μ / e".
const RECO_PID_COLORS: Record<number, number> = { 211: 0xff9a7a, '-211': 0xff9a7a, '-13': 0x8fb2ff, 13: 0x8fb2ff, '-11': 0xffa3c2, 11: 0x9bffb4 };

function outline(geometry: BoxGeometry | SphereGeometry, color: Color): LineSegments {
  return new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial({ color, transparent: true, opacity: 0.95 }));
}

/**
 * The reco overlay for one event, as outlines:
 * - each reconstructed ATAR strip hit as its full strip box, tinted by the
 *   PID of the tracklet the pattern recognition put it in;
 * - each crystal with reconstructed (smeared) energy as the crystal's own
 *   edges, so reco and truth energy can be compared crystal by crystal;
 * - each LYSO cluster as a wire sphere sized by its energy.
 * Tracklet fits and ATAR vertices aren't drawn: their positions live in a
 * per-view projected space (one coordinate is always the −1e9 sentinel),
 * not 3D. Every object is time-shifted to the sim clock and carries the
 * truth `trackID` so following a particle highlights its reco too.
 */
export function buildRecoCollection(event: RecoEvent, crystalIndex: CrystalInfo[]): Group {
  const group = new Group();
  group.name = RECO_COLLECTION;
  group.userData[EXCLUDE_FROM_CAMERA_FIT] = true;
  group.userData['excludeFromTimeSeries'] = true;
  group.visible = false; // opt-in overlay
  const toSimTime = (t: number) => t - event.tOffset;

  const trackletOf = new Map<number, RecTracklet>();
  event.tracklets.forEach((tracklet) => tracklet.fAtarHits.forEach((i) => trackletOf.set(i, tracklet)));

  const unitBox = new BoxGeometry(1, 1, 1);
  const matrix = new Matrix4();
  event.atarHits.forEach((hit, i) => {
    const strip = decodePxlID(hit.fVID);
    if (!strip) {
      return;
    }
    const tracklet = trackletOf.get(i);
    const color = new Color(tracklet ? (RECO_PID_COLORS[tracklet.fPID] ?? RECO_COLOR) : RECO_COLOR);
    const box = outline(unitBox, color);
    box.applyMatrix4(matrix.compose(stripCenter(strip.plane, strip.strip), new Quaternion(), stripSize(strip.side)));
    Object.assign(box.userData, {
      time: toSimTime(hit.fObsTime),
      edep: hit.fObsEdep,
      trackID: hit.fTID,
      pdgid: tracklet?.fPID ?? hit.fPID,
      recoKind: tracklet ? 'ATAR strip (tracklet)' : 'ATAR strip',
    });
    group.add(box);
  });

  for (const hit of event.lysoHits) {
    const crystal = matchCrystalByIndex(hit.fVID, crystalIndex);
    if (!crystal) {
      continue;
    }
    crystal.mesh.updateWorldMatrix(true, false);
    const edges = new LineSegments(
      new EdgesGeometry(crystal.mesh.geometry, 20),
      new LineBasicMaterial({ color: RECO_COLOR, transparent: true, opacity: 0.95 }),
    );
    edges.applyMatrix4(crystal.mesh.matrixWorld);
    Object.assign(edges.userData, { time: toSimTime(hit.fTime), edep: hit.fEdep, crystalId: hit.fVID, recoKind: 'crystal energy' });
    group.add(edges);
  }

  const maxCluster = Math.max(...event.clusters.map((c) => c.fEdep), 1e-9);
  for (const cluster of event.clusters) {
    const radius = 4 + 8 * Math.sqrt(cluster.fEdep / maxCluster);
    const sphere = outline(new SphereGeometry(radius, 10, 6), new Color(0xffffff));
    const p = cluster.fPosition.fCoordinates;
    sphere.position.set(p.fX, p.fY, p.fZ);
    Object.assign(sphere.userData, { time: toSimTime(cluster.fTime), edep: cluster.fEdep, recoKind: 'LYSO cluster' });
    group.add(sphere);
  }
  return group;
}

/** Event-level reco numbers (null when reco produced no summary for the event). */
export function summarizeReco(event: RecoEvent): RecoSummary | null {
  if (!event.summary) {
    return null;
  }
  return {
    caloEnergy: event.summary.fSummedCaloEnergy,
    atarEnergy: event.summary.fAtarEnergy,
    totalEnergy: event.summary.fTotalEnergy,
    timeDelay: event.summary.fTimeDelay,
    tracklets: event.tracklets.map((t) => ({ pdgid: t.fPID, hits: t.fAtarHits.length })),
  };
}

