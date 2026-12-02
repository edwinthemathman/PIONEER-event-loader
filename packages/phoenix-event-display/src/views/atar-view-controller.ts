import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  Material,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import type { CrystalInfo } from '../helpers/crystal-matcher';
import {
  AtarHitRecord,
  ConeSummary,
  CrystalDeposit,
  StopPoint,
  coneSummary,
  crystalsInCone,
  hitVector,
  stopPointFor,
  stopPointOptions,
  thetaPhiDeg,
} from '../helpers/direction-match';
import { energyFraction } from '../helpers/heat-color';
import { particleLabel } from '../helpers/particle-label';
import { STRIP_PLANE_PREFIX, viridis } from '../loaders/objects/atar-strips';
import { buildArrow } from '../loaders/objects/tracks';
import { MOMENTUM_COLLECTION } from '../loaders/momentum-link';
import type { EventTruthDecay } from '../loaders/truth';

export type AtarColorBy = 'species' | 'energy' | 'time';
export type AtarViewPreset = 'beam' | 'side' | 'top' | 'iso';

/** What the ATAR view needs from the display around it. */
export interface AtarViewHost {
  geometryGroup(): Group;
  eventGroup(): Object3D | undefined;
  /** The ATAR's real bounding box (mm, scale 1). */
  atarBox(): Box3 | undefined;
  layerNodes(): Object3D[];
  crystalIndex(): CrystalInfo[];
  truthDecays(): EventTruthDecay[];
  crystalDeposits(): CrystalDeposit[];
  setConeMatches(matches: Map<Mesh, Color>): void;
  atarRenderMode(): string;
}

/** One particle that left hits in the ATAR. */
export interface AtarParticle {
  trackID: number;
  pdgid: number;
  label: string;
  hits: number;
  edep: number;
  firstTime: number;
  lastTime: number;
}

/** A vector as the UI sees it. */
export interface AtarVectorInfo {
  id: string;
  kind: 'hits' | 'truth';
  label: string;
  color: string;
  selected: boolean;
  originKey: string | null;
  originOptions: Array<{ key: string; label: string }>;
  theta: number;
  phi: number;
  summary: ConeSummary | null;
}

export interface AtarViewState {
  active: boolean;
  selectMode: boolean;
  selectedHits: number;
  selectedTrackIDs: number[];
  particles: AtarParticle[];
  vectors: AtarVectorInfo[];
  coneAngleDeg: number;
  hitScale: number;
  hitsOnTop: boolean;
  colorBy: AtarColorBy;
  labels: boolean;
}

interface AtarVector {
  id: string;
  kind: 'hits' | 'truth';
  label: string;
  color: Color;
  selected: boolean;
  origin: Vector3;
  direction: Vector3;
  time: number;
  hitIndices: number[];
  originKey: string | null;
  originOptions: StopPoint[];
  matched: CrystalInfo[];
  summary: ConeSummary | null;
}

interface HitStyle {
  color: Color;
  scale: Vector3;
  depthTest: boolean;
  renderOrder: number;
}

const OVERLAY_NAME = 'AtarViewOverlay';
const VECTORS_NAME = 'AtarVectors';
const HALO_NAME = 'AtarSelectHalo';
const ATAR_COLLECTION = 'RNTupleAtar';
const STYLE_KEY = '__atarViewStyle';
const VECTOR_COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#65a30d'];
/** How far a selected vector's ray is drawn - past the calorimeter (mm). */
const RAY_LENGTH_MM = 2000;
// 24 layers sit in ~7 mm: label every 8th (plus the last) so the numbers stay readable from any angle.
const LAYER_LABEL_EVERY = 8;

/**
 * The dedicated ATAR view: the ATAR alone, drawn as outlines so hits are the
 * brightest thing on screen, plus hit selection and direction vectors whose
 * cones are matched against the calorimeter. EventDisplay owns the camera
 * and the magnified-view scale; this owns everything the view adds on top,
 * and puts all of it back on exit().
 */
export class AtarViewController {
  active = false;
  selectMode = false;
  private hitScale = 2;
  private hitsOnTop = true;
  private colorBy: AtarColorBy = 'species';
  private labels = true;
  private coneAngleDeg = 10;
  private highlightedLayer: number | null = null;
  private readonly hiddenAtarMeshes = new Map<Object3D, boolean>();
  private overlay?: Group;
  private layerFill?: Mesh;
  private readonly selectedHits = new Set<number>();
  private vectors: AtarVector[] = [];
  private nextVectorId = 1;
  private eventKey: string | null = null;
  private readonly listeners: Array<() => void> = [];

  constructor(private readonly host: AtarViewHost) {}

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private changed(): void {
    this.listeners.forEach((listener) => listener());
  }

  // ---------------------------------------------------------------- enter / exit

  enter(): void {
    if (this.active) {
      return;
    }
    this.active = true;
    this.hideAtarMeshes();
    this.buildOverlay();
    this.restyleHits();
    if (this.vectors.length === 0) {
      this.rebuildTruthVectors();
    }
    this.redrawVectors();
    this.changed();
  }

  exit(): void {
    if (!this.active) {
      return;
    }
    this.active = false;
    this.selectMode = false;
    this.clearSelection(false);
    for (const [node, visible] of this.hiddenAtarMeshes) {
      node.visible = visible;
    }
    this.hiddenAtarMeshes.clear();
    this.overlay?.parent?.remove(this.overlay);
    disposeTree(this.overlay);
    this.overlay = undefined;
    this.layerFill = undefined;
    this.restoreHits();
    this.changed();
  }

  /** Called by EventDisplay after every event load (including a reload of the same event). */
  onEventLoaded(eventKey: string): void {
    const sameEvent = eventKey === this.eventKey;
    this.eventKey = eventKey;
    const keptHitVectors = sameEvent ? this.vectors.filter((v) => v.kind === 'hits') : [];
    const keptSelection = sameEvent ? [...this.selectedHits] : [];
    const selectedTruth = new Set(sameEvent ? this.vectors.filter((v) => v.kind === 'truth' && v.selected).map((v) => v.label) : []);
    this.selectedHits.clear();
    this.vectors = [];
    this.rebuildTruthVectors();
    for (const vector of this.vectors) {
      vector.selected = selectedTruth.has(vector.label);
    }
    this.vectors.push(...keptHitVectors);
    if (this.active) {
      this.restyleHits();
    }
    keptSelection.forEach((index) => this.selectedHits.add(index));
    this.paintSelection();
    this.recompute();
  }

  // ---------------------------------------------------------------- presentation

  setHitScale(scale: number): void {
    this.hitScale = Math.min(8, Math.max(1, scale));
    this.restyleHits();
    this.changed();
  }

  setHitsOnTop(onTop: boolean): void {
    this.hitsOnTop = onTop;
    this.restyleHits();
    this.changed();
  }

  setColorBy(mode: AtarColorBy): void {
    this.colorBy = mode;
    this.restyleHits();
    this.changed();
  }

  setLabels(show: boolean): void {
    this.labels = show;
    this.overlay?.traverse((node) => {
      if (node.userData['atarViewLabel']) {
        node.visible = show;
      }
    });
    this.changed();
  }

  /** Mirrors the layer slider: fills the chosen layer's outline. */
  setHighlightedLayer(index: number | null): void {
    this.highlightedLayer = index;
    this.placeLayerFill();
  }

  /** The ATAR's box in world space (after the magnified view's scale), for camera presets and orbit. */
  worldAtarBox(): Box3 | null {
    const box = this.host.atarBox();
    if (!box) {
      return null;
    }
    const scale = this.host.geometryGroup().scale.x;
    return new Box3(box.min.clone().multiplyScalar(scale), box.max.clone().multiplyScalar(scale));
  }

  private hideAtarMeshes(): void {
    const atar = this.host.geometryGroup().getObjectByName('AtarDetailed');
    atar?.traverse((node) => {
      if (!(node instanceof Mesh) || insideStripPlane(node)) {
        return;
      }
      this.hiddenAtarMeshes.set(node, node.visible);
      node.visible = false;
    });
  }

  private buildOverlay(): void {
    const box = this.host.atarBox();
    if (!box) {
      return;
    }
    const overlay = new Group();
    overlay.name = OVERLAY_NAME;
    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());

    overlay.add(boxOutline(size, center, 0x1e293b, 1));
    this.host.layerNodes().forEach((layer, i) => {
      const range = layer.userData['worldZRange'] as { min: number; max: number } | undefined;
      if (!range) {
        return;
      }
      const depth = Math.max(range.max - range.min, 1e-3);
      const layerCenter = new Vector3(center.x, center.y, (range.min + range.max) / 2);
      overlay.add(boxOutline(new Vector3(size.x, size.y, depth), layerCenter, 0x64748b, 0.55));
      if (i % LAYER_LABEL_EVERY === 0 || i === this.host.layerNodes().length - 1) {
        const label = textSprite(`${i}`, size.y * 0.04);
        label.position.set(box.max.x + size.x * 0.06, box.max.y, layerCenter.z);
        overlay.add(label);
      }
    });

    const title = textSprite('layer', size.y * 0.05);
    title.position.set(box.max.x + size.x * 0.06, box.max.y + size.y * 0.08, box.min.z);
    overlay.add(title);

    // 5 mm scale bar under the front face.
    const barLength = 5;
    const barY = box.min.y - size.y * 0.06;
    const bar = new Line(
      new BufferGeometry().setAttribute(
        'position',
        new Float32BufferAttribute([box.min.x, barY, box.min.z, box.min.x + barLength, barY, box.min.z], 3),
      ),
      new LineBasicMaterial({ color: 0x0f172a }),
    );
    overlay.add(bar);
    const barLabel = textSprite('5 mm', size.y * 0.05);
    barLabel.position.set(box.min.x + barLength / 2, barY - size.y * 0.05, box.min.z);
    overlay.add(barLabel);

    overlay.traverse((node) => {
      if (node instanceof Sprite) {
        node.userData['atarViewLabel'] = true;
        node.visible = this.labels;
      }
    });

    this.layerFill = new Mesh(
      new BoxGeometry(size.x, size.y, 1),
      new MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.22, depthWrite: false }),
    );
    this.layerFill.visible = false;
    overlay.add(this.layerFill);

    overlay.traverse((node) => {
      node.raycast = () => {
        // Decoration only - clicks go to the hits.
      };
    });
    this.overlay = overlay;
    this.host.geometryGroup().add(overlay);
    this.placeLayerFill();
  }

  private placeLayerFill(): void {
    const fill = this.layerFill;
    if (!fill) {
      return;
    }
    const layer = this.highlightedLayer === null ? undefined : this.host.layerNodes()[this.highlightedLayer];
    const range = layer?.userData['worldZRange'] as { min: number; max: number } | undefined;
    const box = this.host.atarBox();
    if (!range || !box) {
      fill.visible = false;
      return;
    }
    const center = box.getCenter(new Vector3());
    fill.position.set(center.x, center.y, (range.min + range.max) / 2);
    fill.scale.set(1, 1, Math.max(range.max - range.min, 1e-3));
    fill.visible = true;
  }

  private atarHitMeshes(): Mesh[] {
    const collection = this.host.eventGroup()?.getObjectByName(ATAR_COLLECTION);
    const meshes: Mesh[] = [];
    collection?.traverse((node) => {
      if (node instanceof Mesh && node.name !== HALO_NAME) {
        meshes.push(node);
      }
    });
    return meshes;
  }

  private restyleHits(): void {
    if (!this.active) {
      return;
    }
    const meshes = this.atarHitMeshes();
    const edeps = meshes.map((m) => (m.userData['edep'] as number | undefined) ?? 0);
    const times = meshes.map((m) => (m.userData['time'] as number | undefined) ?? 0);
    const maxEdep = Math.max(0, ...edeps);
    const minTime = Math.min(...times);
    const timeSpan = Math.max(...times) - minTime || 1;

    meshes.forEach((mesh, i) => {
      const material = mesh.material as MeshBasicMaterial;
      if (!mesh.userData[STYLE_KEY]) {
        mesh.userData[STYLE_KEY] = {
          color: material.color.clone(),
          scale: mesh.scale.clone(),
          depthTest: material.depthTest,
          renderOrder: mesh.renderOrder,
        } satisfies HitStyle;
      }
      const original = mesh.userData[STYLE_KEY] as HitStyle;
      const color =
        this.colorBy === 'energy'
          ? viridis(energyFraction(edeps[i], maxEdep))
          : this.colorBy === 'time'
            ? viridis((times[i] - minTime) / timeSpan)
            : original.color;
      material.color.copy(color);
      material.depthTest = !this.hitsOnTop;
      mesh.renderOrder = this.hitsOnTop ? 10 : original.renderOrder;
      // A raw step is a cylinder along its own y axis: thicken it without lengthening it.
      if (mesh.geometry.type === 'CylinderGeometry') {
        mesh.scale.set(original.scale.x * this.hitScale, original.scale.y, original.scale.z * this.hitScale);
      } else if (mesh.geometry.type === 'SphereGeometry') {
        mesh.scale.copy(original.scale).multiplyScalar(this.hitScale);
      }
    });
  }

  private restoreHits(): void {
    for (const mesh of this.atarHitMeshes()) {
      const original = mesh.userData[STYLE_KEY] as HitStyle | undefined;
      if (!original) {
        continue;
      }
      const material = mesh.material as MeshBasicMaterial;
      material.color.copy(original.color);
      material.depthTest = original.depthTest;
      mesh.renderOrder = original.renderOrder;
      mesh.scale.copy(original.scale);
      delete mesh.userData[STYLE_KEY];
    }
  }

  // ---------------------------------------------------------------- particles and selection

  private hitTable(): AtarHitRecord[] {
    return (this.host.eventGroup()?.userData['atarHits'] as AtarHitRecord[] | undefined) ?? [];
  }

  particles(): AtarParticle[] {
    const byTrack = new Map<number, AtarParticle>();
    for (const hit of this.hitTable()) {
      const particle = byTrack.get(hit.trackID) ?? {
        trackID: hit.trackID,
        pdgid: hit.pdgid,
        label: particleLabel(hit.pdgid),
        hits: 0,
        edep: 0,
        firstTime: Infinity,
        lastTime: -Infinity,
      };
      particle.hits++;
      particle.edep += hit.edep;
      particle.firstTime = Math.min(particle.firstTime, hit.time);
      particle.lastTime = Math.max(particle.lastTime, hit.time);
      byTrack.set(hit.trackID, particle);
    }
    return [...byTrack.values()].sort((a, b) => a.firstTime - b.firstTime);
  }

  setSelectMode(on: boolean): void {
    this.selectMode = on && this.active;
    this.changed();
  }

  /**
   * A click on the 3D view while selecting. Returns true when the ATAR view
   * handled it. Raw mode selects single steps; track and strip modes select
   * the whole particle. Shift adds to the selection, a plain click replaces
   * it, and a click on nothing clears it.
   */
  handleClick(object: Object3D | null, additive: boolean): boolean {
    if (!this.active || !this.selectMode) {
      return false;
    }
    if (!additive) {
      this.selectedHits.clear();
    }
    const raw = object?.userData['raw'] as { field?: string; index?: number } | undefined;
    const trackID = object?.userData['trackID'] as number | undefined;
    if (object && raw?.field === 'atar' && typeof raw.index === 'number' && this.host.atarRenderMode() === 'raw') {
      if (additive && this.selectedHits.has(raw.index)) {
        this.selectedHits.delete(raw.index);
      } else {
        this.selectedHits.add(raw.index);
      }
    } else if (object && typeof trackID === 'number' && inCollection(object, ATAR_COLLECTION)) {
      this.hitTable()
        .filter((hit) => hit.trackID === trackID)
        .forEach((hit) => this.selectedHits.add(hit.index));
    }
    this.paintSelection();
    this.changed();
    return true;
  }

  /** Selects every ATAR hit of one particle (replacing the selection unless `additive`). */
  selectParticle(trackID: number, additive = false): void {
    if (!additive) {
      this.selectedHits.clear();
    }
    this.hitTable()
      .filter((hit) => hit.trackID === trackID)
      .forEach((hit) => this.selectedHits.add(hit.index));
    this.paintSelection();
    this.changed();
  }

  clearSelection(notify = true): void {
    this.selectedHits.clear();
    this.paintSelection();
    if (notify) {
      this.changed();
    }
  }

  private paintSelection(): void {
    for (const mesh of this.atarHitMeshes()) {
      const halo = mesh.getObjectByName(HALO_NAME);
      const raw = mesh.userData['raw'] as { field?: string; index?: number } | undefined;
      const selected = raw?.field === 'atar' && typeof raw.index === 'number' && this.selectedHits.has(raw.index);
      if (selected && !halo && this.active) {
        mesh.geometry.computeBoundingSphere();
        const radius = (mesh.geometry.boundingSphere?.radius ?? 0.3) * 1.5;
        const ring = new Mesh(
          new SphereGeometry(radius, 10, 8),
          new MeshBasicMaterial({ color: 0xfacc15, wireframe: true, depthTest: false, transparent: true, opacity: 0.9 }),
        );
        ring.name = HALO_NAME;
        ring.renderOrder = 11;
        ring.raycast = () => {
          // The hit under it owns the click.
        };
        mesh.add(ring);
      } else if ((!selected || !this.active) && halo) {
        mesh.remove(halo);
        disposeTree(halo);
      }
    }
  }

  // ---------------------------------------------------------------- vectors

  /** Makes a vector from the current selection (or the given hits). Returns its id, or null when there's nothing to point at. */
  addHitVector(hitIndices: number[] = [...this.selectedHits]): string | null {
    const wanted = new Set(hitIndices);
    const hits = this.hitTable().filter((hit) => wanted.has(hit.index));
    const atarBox = this.host.atarBox() ?? null;
    const stop = stopPointFor(hits, this.host.truthDecays(), atarBox);
    if (!stop) {
      return null;
    }
    const direction = hitVector(stop.position, hits);
    if (!direction) {
      return null;
    }
    const tracks = new Set(hits.map((hit) => hit.trackID));
    const first = hits.reduce((best, hit) => (hit.time < best.time ? hit : best));
    const who = tracks.size === 1 ? `${particleLabel(first.pdgid)} #${first.trackID}` : `${tracks.size} particles`;
    const vector: AtarVector = {
      id: `v${this.nextVectorId++}`,
      kind: 'hits',
      label: `${who} · ${hits.length} hit${hits.length === 1 ? '' : 's'}`,
      color: new Color(VECTOR_COLORS[this.vectors.length % VECTOR_COLORS.length]),
      selected: true,
      origin: stop.position.clone(),
      direction,
      time: first.time,
      hitIndices: hits.map((hit) => hit.index),
      originKey: stop.key,
      originOptions: stopPointOptions(hits, this.host.truthDecays(), atarBox),
      matched: [],
      summary: null,
    };
    this.vectors.push(vector);
    // The selection has become the vector; clear it so its halos don't bury the view.
    this.selectedHits.clear();
    this.paintSelection();
    this.recompute();
    return vector.id;
  }

  /** Moves a hit vector's start to another stop point (see stopPointOptions()). */
  setVectorOrigin(id: string, key: string): void {
    const vector = this.vectors.find((v) => v.id === id && v.kind === 'hits');
    const option = vector?.originOptions.find((o) => o.key === key);
    if (!vector || !option) {
      return;
    }
    const wanted = new Set(vector.hitIndices);
    const direction = hitVector(option.position, this.hitTable().filter((hit) => wanted.has(hit.index)));
    if (!direction) {
      return;
    }
    vector.origin = option.position.clone();
    vector.direction = direction;
    vector.originKey = key;
    this.recompute();
  }

  setVectorSelected(id: string, selected: boolean): void {
    const vector = this.vectors.find((v) => v.id === id);
    if (vector) {
      vector.selected = selected;
      this.recompute();
    }
  }

  removeVector(id: string): void {
    this.vectors = this.vectors.filter((v) => v.id !== id || v.kind === 'truth');
    this.recompute();
  }

  setConeAngle(degrees: number): void {
    this.coneAngleDeg = Math.min(30, Math.max(2, degrees));
    this.recompute();
  }

  /** The truth momentum arrows (ATAR exit → calo cluster) as vectors, unselected. */
  private rebuildTruthVectors(): void {
    const arrows = this.host.eventGroup()?.getObjectByName(MOMENTUM_COLLECTION)?.children ?? [];
    for (const arrow of arrows) {
      const direction = arrow.userData['direction'] as Vector3 | undefined;
      const exit = arrow.userData['atarExit'] as Vector3 | undefined;
      if (!direction || !exit) {
        continue;
      }
      const pdgid = arrow.userData['pdgid'] as number;
      const momentum = arrow.userData['momentum'] as number | undefined;
      this.vectors.push({
        id: `t${arrow.userData['trackID']}`,
        kind: 'truth',
        label: `truth ${particleLabel(pdgid)} #${arrow.userData['trackID']}${momentum ? ` · ${momentum.toFixed(1)} MeV/c` : ''}`,
        color: new Color(VECTOR_COLORS[(this.vectors.length + 4) % VECTOR_COLORS.length]),
        selected: false,
        origin: exit.clone(),
        direction: direction.clone().normalize(),
        time: (arrow.userData['time'] as number | undefined) ?? 0,
        hitIndices: [],
        originKey: null,
        originOptions: [],
        matched: [],
        summary: null,
      });
    }
  }

  /** Re-matches every selected vector against the calorimeter, redraws, and notifies. */
  private recompute(): void {
    const crystals = this.host.crystalIndex();
    const deposits = this.host.crystalDeposits();
    const half = (this.coneAngleDeg * Math.PI) / 180;
    const matches = new Map<Mesh, Color>();
    for (const vector of this.vectors) {
      if (!vector.selected) {
        vector.matched = [];
        vector.summary = null;
        continue;
      }
      vector.matched = crystalsInCone(vector.origin, vector.direction, half, crystals);
      vector.summary = coneSummary(vector.matched, deposits, vector.time);
      for (const crystal of vector.matched) {
        if (!matches.has(crystal.mesh)) {
          matches.set(crystal.mesh, vector.color);
        }
      }
    }
    this.host.setConeMatches(matches);
    this.redrawVectors();
    this.changed();
  }

  private redrawVectors(): void {
    const eventGroup = this.host.eventGroup();
    const old = eventGroup?.getObjectByName(VECTORS_NAME);
    if (old) {
      old.parent?.remove(old);
      disposeTree(old);
    }
    if (!eventGroup) {
      return;
    }
    const group = new Group();
    group.name = VECTORS_NAME;
    group.userData['excludeFromTimeSeries'] = true;
    const box = this.host.atarBox();
    const arrowLength = box ? Math.max(...box.getSize(new Vector3()).toArray()) * 0.6 : 12;
    for (const vector of this.vectors) {
      if (!vector.selected && vector.kind === 'truth') {
        continue;
      }
      const arrow = buildArrow(vector.origin, vector.direction, arrowLength, vector.color);
      const vectorGroup = new Group();
      vectorGroup.add(arrow);
      if (vector.selected) {
        const end = vector.origin.clone().addScaledVector(vector.direction, RAY_LENGTH_MM);
        const ray = new Line(
          new BufferGeometry().setFromPoints([vector.origin, end]),
          new LineDashedMaterial({ color: vector.color, dashSize: 4, gapSize: 3, depthTest: false }),
        );
        ray.computeLineDistances();
        vectorGroup.add(ray);
      }
      vectorGroup.traverse((node) => {
        node.renderOrder = 12;
        const material = (node as Mesh).material as Material | undefined;
        if (material) {
          material.depthTest = false;
          material.transparent = true;
          material.opacity = vector.selected ? 1 : 0.35;
        }
        node.raycast = () => {
          // Vectors are drawn, not picked.
        };
      });
      group.add(vectorGroup);
    }
    if (group.children.length > 0) {
      eventGroup.add(group);
    }
  }

  // ---------------------------------------------------------------- state

  getState(): AtarViewState {
    const selectedTracks = new Set(
      this.hitTable()
        .filter((hit) => this.selectedHits.has(hit.index))
        .map((hit) => hit.trackID),
    );
    return {
      active: this.active,
      selectMode: this.selectMode,
      selectedHits: this.selectedHits.size,
      selectedTrackIDs: [...selectedTracks],
      particles: this.particles(),
      vectors: this.vectors.map((vector) => {
        const { theta, phi } = thetaPhiDeg(vector.direction);
        return {
          id: vector.id,
          kind: vector.kind,
          label: vector.label,
          color: `#${vector.color.getHexString()}`,
          selected: vector.selected,
          originKey: vector.originKey,
          originOptions: vector.originOptions.map((o) => ({ key: o.key, label: o.label })),
          theta,
          phi,
          summary: vector.summary,
        };
      }),
      coneAngleDeg: this.coneAngleDeg,
      hitScale: this.hitScale,
      hitsOnTop: this.hitsOnTop,
      colorBy: this.colorBy,
      labels: this.labels,
    };
  }

  /** Matched crystals per selected vector (volume IDs), for the calo map. */
  coneMatches(): Array<{ id: string; color: string; volumeIds: number[] }> {
    return this.vectors
      .filter((v) => v.selected)
      .map((v) => ({ id: v.id, color: `#${v.color.getHexString()}`, volumeIds: v.matched.map((c) => c.volumeId) }));
  }
}

function insideStripPlane(node: Object3D): boolean {
  for (let n: Object3D | null = node; n; n = n.parent) {
    if (n.name.startsWith(STRIP_PLANE_PREFIX)) {
      return true;
    }
  }
  return false;
}

function inCollection(node: Object3D, name: string): boolean {
  for (let n: Object3D | null = node; n; n = n.parent) {
    if (n.name === name) {
      return true;
    }
  }
  return false;
}

function boxOutline(size: Vector3, center: Vector3, color: number, opacity: number): LineSegments {
  const lines = new LineSegments(
    new EdgesGeometry(new BoxGeometry(size.x, size.y, size.z)),
    new LineBasicMaterial({ color, transparent: opacity < 1, opacity }),
  );
  lines.position.copy(center);
  return lines;
}

function textSprite(text: string, height: number): Sprite {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const material = new SpriteMaterial({ depthTest: false, transparent: true });
  if (canvas) {
    const context = canvas.getContext('2d');
    canvas.width = 128;
    canvas.height = 64;
    if (context) {
      context.font = '600 40px system-ui, sans-serif';
      context.fillStyle = '#0f172a';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(text, 64, 32);
    }
    material.map = new CanvasTexture(canvas);
  }
  const sprite = new Sprite(material);
  sprite.scale.set(height * 2, height, 1);
  sprite.renderOrder = 13;
  return sprite;
}

function disposeTree(root: Object3D | undefined): void {
  root?.traverse((node) => {
    const mesh = node as Mesh;
    mesh.geometry?.dispose?.();
    const material = mesh.material as Material | Material[] | undefined;
    (Array.isArray(material) ? material : material ? [material] : []).forEach((m) => {
      (m as SpriteMaterial).map?.dispose?.();
      m.dispose();
    });
  });
}
