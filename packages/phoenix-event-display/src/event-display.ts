import { Group, Object3D, Vector3, Box3, Line, BufferGeometry, BufferAttribute, LineDashedMaterial, Mesh, Material, CylinderGeometry } from 'three';
import { SceneManager } from './managers/scene-manager';
import { RendererManager } from './managers/renderer-manager';
import { ControlsManager } from './managers/controls-manager';
import { SelectionManager, HoverCallback, SelectionCallback } from './managers/selection-manager';
import { PickManager, PickCallback, PickAnchorCallback } from './managers/pick-manager';
import type { EventTruth, ParticleInfo } from './loaders/truth';
import type { RecoSummary } from './loaders/rntuple-reco-loader';
import { ImportManager, GeometryLoadResult } from './managers/import-manager';
import { GeometryFormat, geometryFormatOf } from './loaders/geometry/detect';
import { expandBoxExcludingFlagged, EXCLUDE_FROM_CAMERA_FIT } from './helpers/bounding-box';
import { buildCrystalIndex, CrystalInfo } from './helpers/crystal-matcher';
import type { AtarRenderMode, CrystalEnergy, RntupleEventLoader } from './loaders/rntuple-event-loader';
import {
  STRIP_PLANE_PREFIX,
  StripHitInput,
  StripState,
  accumulateStripHits,
  paintStripHits,
  stripShown,
} from './loaders/objects/atar-strips';
import { AtarViewController, AtarViewPreset } from './views/atar-view-controller';
import { thetaPhiDeg } from './helpers/direction-match';
import { MOMENTUM_COLLECTION, placeMomentumArrows } from './loaders/momentum-link';

/** Event-data collections that take part in layer highlighting and particle-follow dimming. */
const EMPHASIS_COLLECTIONS = [
  'RNTupleTracker',
  'RNTupleAtar',
  'RNTupleCalo',
  'RNTupleDtar',
  'RNTupleHaloMon',
  'RNTupleTruth',
  'RNTupleTrajectories',
  'RNTupleReco',
  'RNTupleMomentum',
];

/** World size (mm) a magnified ATAR, tracker, or calorimeter view is scaled up to. */
export const MAGNIFIED_VIEW_SPAN = 150;

/** Field of view used inside a magnified detector view, restored on exit. */
export const MAGNIFIED_VIEW_FOV = 40;

/** scale = targetSpan / partSpan. A non-positive span stays at 1. */
export function magnifiedViewScale(partSpan: number, targetSpan = MAGNIFIED_VIEW_SPAN): number {
  if (!(partSpan > 0) || !Number.isFinite(partSpan)) {
    return 1;
  }
  return targetSpan / partSpan;
}

/** Event collections hidden in a magnified view unless they belong to the focused detector. */
const ISOLATED_EVENT_COLLECTIONS = ['RNTupleTracker', 'RNTupleAtar', 'RNTupleCalo', 'RNTupleDtar', 'RNTupleHaloMon'];

const MAGNIFIED_PARTS = new Set(['Atar', 'Tracker', 'Calorimeter']);

/** World-space point used by the slow-motion follow camera. */
function worldPointOf(object: Object3D): Vector3 | null {
  const geometry = (object as Partial<Mesh>).geometry as BufferGeometry | undefined;
  if (!geometry) {
    return null;
  }
  if (geometry.type === 'CylinderGeometry') {
    const height = (geometry as CylinderGeometry).parameters.height;
    return object.localToWorld(new Vector3(0, height / 2, 0));
  }
  if (geometry.type === 'SphereGeometry' || geometry.type === 'OctahedronGeometry') {
    return object.getWorldPosition(new Vector3());
  }
  const attribute = geometry.getAttribute('position');
  if (attribute && attribute.count > 0) {
    return object.localToWorld(new Vector3().fromBufferAttribute(attribute, attribute.count - 1));
  }
  return object instanceof Mesh ? object.getWorldPosition(new Vector3()) : null;
}

export interface EventDisplayConfig {
  /** ID of the DOM element the renderer's canvas will be mounted into. */
  elementId: string;
}

/** One entry in EventDisplay's DETECTOR_PARTS focus config - see focusOnPart(). */
interface DetectorPartFocus {
  /** Name passed to focusOnCollection() to refit the camera. Halo only; magnified parts fit their geometry. */
  cameraTarget: string;
  /** Geometry left visible in a magnified view, or left undimmed for the halo view. */
  geometryGroups: string[];
  /** Hit collection kept visible when this part is magnified. */
  eventCollection?: string;
}

interface ViewSnapshot {
  nodes: { node: Object3D; visible: boolean }[];
  fov: number;
}

/**
 * Facade class that wires together all managers and loaders, mirroring
 * upstream Phoenix's EventDisplay. This is the main entry point a UI layer
 * (Angular, React, or plain JS) should use.
 */
export class EventDisplay {
  readonly sceneManager = new SceneManager();
  readonly rendererManager = new RendererManager();
  readonly controlsManager: ControlsManager;
  readonly selectionManager = new SelectionManager();
  readonly pickManager = new PickManager();
  readonly importManager = new ImportManager();
  /** The dedicated ATAR view (see enterAtarView()). */
  readonly atarView: AtarViewController;
  private crystalIndex: CrystalInfo[] = [];
  private bloomBeforeAtarView = true;

  private container?: HTMLElement;
  private animationHandle?: number;
  private atarRenderMode: AtarRenderMode = 'raw';
  // Strip view state: per-strip totals for the current event, re-painted on
  // every time-cutoff change. The planes themselves are geometry, built by
  // ImportManager under each AtarLayer{n}.
  private atarStripPlanes: Group[] = [];
  private highlightedAtarLayer: number | null = null;
  private readonly collectionVisibility = new Map<string, boolean>();
  private showAllTrajectories = false;
  private followedTrackId: number | null = null;
  // Stronger than DIM_OPACITY_FACTOR: following one particle is about
  // isolating its path from everything else in the event.
  private readonly FOLLOW_DIM_FACTOR = 0.1;
  private atarStrips = new Map<number, StripState>();
  private eventTimeCutoff: number | null = null;
  /** Species the user has switched off. Kept across events, like collection visibility. */
  private hiddenPdgids = new Set<number>();

  // LOD state for ATAR multi-scale zoom
  private atarBox?: Box3;
  private atarCenter?: Vector3;
  private atarRadius?: number;
  private atarLodManualOverride = false;
  private atarCenterLine?: Line;
  private animationFrameCount = 0;
  private readonly LOD_THROTTLE_FRAMES = 10;
  private readonly LOD_DISTANCE_THRESHOLD_MULTIPLIER = 6;
  // Floor for focusOnCollection()'s camera distance, as a fraction of the
  // whole scene's own scale - see that method's doc comment.
  private readonly FOCUS_MIN_DISTANCE_FRACTION = 0.25;
  private playbackSpeedMultiplier = 1;

  // Opacity factor applied to geometry groups NOT belonging to the
  // currently-focused part, so unfocused parts are dimmed (still visible
  // for context) rather than hidden - see focusOnPart().
  private readonly DIM_OPACITY_FACTOR = 0.2;
  private readonly DETECTOR_PARTS: Record<string, DetectorPartFocus> = {
    Atar: { cameraTarget: 'AtarDetailed', geometryGroups: ['AtarDetailed', 'AtarCenterLine'], eventCollection: 'RNTupleAtar' },
    Tracker: { cameraTarget: 'TrackerLayers', geometryGroups: ['TrackerLayers'], eventCollection: 'RNTupleTracker' },
    Calorimeter: { cameraTarget: 'CrystalShell', geometryGroups: ['CrystalShell'], eventCollection: 'RNTupleCalo' },
    HaloMonitor: { cameraTarget: 'HaloInstallation', geometryGroups: ['HaloInstallation'] },
  };
  private viewSnapshot: ViewSnapshot | null = null;
  private activeMagnifiedPart: string | null = null;
  private activeFocusGroups: string[] = [];

  // ATAR's real sandwich-layer count (see ImportManager's AtarLayer{N}
  // renaming) - used by the per-layer highlight slider below.
  private readonly ATAR_LAYER_COUNT = 24;

  constructor(private readonly config: EventDisplayConfig) {
    this.controlsManager = new ControlsManager(1);
    this.atarView = new AtarViewController({
      geometryGroup: () => this.sceneManager.getGeometryGroup(),
      eventGroup: () => this.currentEventGroup(),
      atarBox: () => this.atarBox,
      layerNodes: () => this.getAtarLayerNodes(),
      crystalIndex: () => this.crystalIndex,
      truthDecays: () => this.getEventTruth()?.decays ?? [],
      crystalDeposits: () => this.getCaloCrystals(),
      setConeMatches: (matches) => this.sceneManager.setConeMatches(matches),
      atarRenderMode: () => this.atarRenderMode,
    });
  }

  /** Sets up the renderer/scene/camera/controls and starts the render loop. */
  init(): void {
    const container = document.getElementById(this.config.elementId);
    if (!container) {
      throw new Error(`No element found with id "${this.config.elementId}"`);
    }
    this.container = container;

    this.rendererManager.init(container);
    this.sceneManager.setEdgeResolution(container.clientWidth, container.clientHeight);
    this.controlsManager.onResize(container.clientWidth / container.clientHeight);
    this.controlsManager.init(this.rendererManager.getDomElement());
    // Event data first: hovering a hit should never be blocked by the
    // translucent calorimeter or tracker shell in front of it.
    this.selectionManager.init(this.controlsManager.getCamera(), this.rendererManager.getRenderer(), [
      this.sceneManager.getEventDataGroup(),
      this.sceneManager.getGeometryGroup(),
    ]);

    this.selectionManager.onSelectionChange(({ object, instanceId, shiftKey }) => {
      if (this.atarView.handleClick(object, shiftKey)) {
        return;
      }
      // Shift+click keeps meaning "follow this particle"; a plain click picks.
      if (this.pickManager.active && !shiftKey) {
        this.pickManager.select(this.sceneManager.getScene(), object, instanceId);
      }
    });

    window.addEventListener('resize', this.onWindowResize);

    this.animate();
  }

  /**
   * Keeps the renderer's drawing buffer and the camera's aspect ratio in
   * sync on every resize. Splitting these across two uncoordinated resize
   * listeners (one per manager) previously left the camera's aspect stale
   * after page load, so the scene appeared squashed/stretched to match the
   * new canvas shape instead of resizing cleanly.
   */
  private onWindowResize = (): void => {
    if (!this.container) {
      return;
    }
    const { clientWidth, clientHeight } = this.container;
    this.rendererManager.onResize(clientWidth, clientHeight);
    this.sceneManager.setEdgeResolution(clientWidth, clientHeight);
    this.controlsManager.onResize(clientWidth / clientHeight);
  };

  private animate = (): void => {
    this.animationHandle = requestAnimationFrame(this.animate);
    this.controlsManager.update();
    if (this.container) {
      this.pickManager.updateAnchor(this.controlsManager.getCamera(), this.container.clientWidth, this.container.clientHeight);
    }

    // Update ATAR LOD throttled to every ~10 frames
    if (this.animationFrameCount % this.LOD_THROTTLE_FRAMES === 0) {
      this.updateAtarLod();
    }
    this.animationFrameCount++;

    this.rendererManager.render(this.sceneManager.getScene(), this.controlsManager.getCamera());
  };

  stop(): void {
    if (this.animationHandle !== undefined) {
      cancelAnimationFrame(this.animationHandle);
    }
    window.removeEventListener('resize', this.onWindowResize);
  }

  /** Adds a pre-built Object3D as detector geometry. */
  loadGeometry(geometry: Object3D, name: string): void {
    const group = this.importManager.importObject(geometry);
    this.sceneManager.addGeometry(group, name);
    this.frameOrRefocus();
  }

  /** Loads a single event (by key) from an opened RNTuple file using the given loader, returning the resulting group so callers can later toggle its visibility or remove it. */
  async loadEvent(rawSource: unknown, eventKey: string, loader: RntupleEventLoader): Promise<Group> {
    // Crystal centroids are world positions. A magnified view's scale would
    // move them off the millimeter hit coordinates, so match at real size.
    if (this.activeMagnifiedPart) {
      this.sceneManager.setViewScale(1);
    }
    loader.setAtarRenderMode(this.atarRenderMode);
    this.crystalIndex = buildCrystalIndex(this.sceneManager.getGeometryGroup());
    loader.setCrystalIndex(this.crystalIndex);
    loader.setCrystalHighlightCallback((crystal: CrystalInfo, energy: CrystalEnergy) => {
      this.sceneManager.lightCrystal(crystal.mesh, energy);
    });
    const group = await loader.buildEventData(rawSource, eventKey);
    this.sceneManager.addEventDataGroup(group);
    this.atarStrips = accumulateStripHits((group.userData['atarStripHits'] as StripHitInput[] | undefined) ?? []);
    this.eventTimeCutoff = null;
    this.followedTrackId = null;
    this.applyCollectionVisibility();
    this.hideUnfocusedCollections();
    this.applyEventDataEmphasis();
    this.sceneManager.setHiddenPdgids(this.hiddenPdgids);
    this.paintAtarStrips();
    // Refit the camera to include the newly loaded event data - without
    // this, event data at a different scale/position than wherever the
    // camera was last pointed (e.g. a freshly uploaded file) would be added
    // to the scene but never actually appear on screen.
    this.frameOrRefocus();
    this.atarView.onEventLoaded(eventKey);
    if (this.atarView.active) {
      this.aimAtarViewCamera(null);
    }
    return group;
  }

  /**
   * Loads real detector geometry from a ROOT file's TGeoManager (see
   * ImportManager.loadGeometryFromRoot()). Kept for existing callers;
   * loadGeometryFile() handles every format.
   */
  async loadGeometryFromRoot(
    source: string | File | ArrayBuffer,
    name: string,
    options?: { objectName?: string; replace?: boolean },
  ): Promise<void> {
    const group = await this.importManager.loadGeometryFromRoot(source, options?.objectName);
    this.installGeometry(group, name, options?.replace ?? true);
  }

  /**
   * Loads detector geometry from any supported file: TGeoManager .root,
   * GDML, Geant4 text geometry (.tg), or a mesh (.obj/.stl/.ply/.gltf/.glb).
   * The format comes from `options.format` or the file name.
   *
   * Detector formats replace the current geometry by default (this is for
   * switching detector files); meshes are added alongside it as an extra
   * part unless `replace: true`.
   *
   * @returns the format read, the geometry SHA1 the file records (GDML), and any warnings
   */
  async loadGeometryFile(
    source: string | File | ArrayBuffer,
    name: string,
    options?: { format?: GeometryFormat; replace?: boolean; unitToMm?: number },
  ): Promise<Omit<GeometryLoadResult, 'group'>> {
    const fileName = typeof source === 'string' ? source : source instanceof ArrayBuffer ? name : source.name;
    const format = options?.format ?? geometryFormatOf(fileName);
    if (!format) {
      throw new Error(`${fileName}: not a geometry file this display reads (.root, .gdml, .tg, .obj, .stl, .ply, .gltf, .glb)`);
    }
    const { group, ...info } = await this.importManager.loadGeometryFile(source, format, name, options?.unitToMm);
    this.installGeometry(group, name, options?.replace ?? info.isDetector);
    return info;
  }

  /**
   * Scene bookkeeping around a freshly built geometry group: swap out the
   * old geometry (when replacing), add the new one, refresh the ATAR caches
   * and point the camera at it.
   */
  private installGeometry(group: Group, name: string, replace: boolean): void {
    if (replace) {
      // Also removes the ATAR center line, which lives in the geometry
      // group (see addAtarCenterLine()) rather than directly on the scene.
      this.sceneManager.clearGeometry();
      // Clear ATAR LOD state when geometry changes
      this.atarBox = undefined;
      this.atarCenter = undefined;
      this.atarRadius = undefined;
      this.atarLodManualOverride = false;
    }
    this.sceneManager.addGeometry(group, name);

    // ATAR radius and crystal-adjacent caches are in real millimeters.
    if (this.activeMagnifiedPart) {
      this.sceneManager.setViewScale(1);
    }
    // Cache ATAR bounding box for LOD updates
    this.cacheAtarBoundingBox();
    this.atarStripPlanes = this.findAtarStripPlanes();
    this.applyAtarStripVisibility();
    this.paintAtarStrips();

    // Refit the camera to the new geometry's bounding box - without this,
    // a differently-sized detector could load off-screen from wherever the
    // camera was previously pointed. A magnified view refits that part.
    this.frameOrRefocus();
  }

  /** Repositions the camera to frame everything currently loaded (geometry and event data alike). */
  private frameScene(): void {
    this.controlsManager.fitToObject(this.sceneManager.getScene());
  }

  /** Keeps a magnified detector view framed after a new event or geometry load. */
  private frameOrRefocus(): void {
    if (this.activeMagnifiedPart) {
      this.focusOnPart(this.activeMagnifiedPart, this.activeFocusGroups);
      return;
    }
    this.frameScene();
  }

  clearEvent(): void {
    this.pickManager.clear(this.sceneManager.getScene());
    this.sceneManager.setConeMatches(new Map());
    this.sceneManager.resetLitCrystals();
    this.sceneManager.clearEventData();
    this.atarStrips = new Map();
    this.paintAtarStrips();
  }

  /** Reframes the camera on everything currently loaded (falls back to the hardcoded default if nothing is). */
  resetCamera(): void {
    this.exitMagnifiedView();
    this.activeMagnifiedPart = null;
    const geometryGroup = this.sceneManager.getGeometryGroup();
    if (geometryGroup.children.length === 0) {
      this.controlsManager.resetCamera();
    } else {
      this.frameScene();
    }
  }

  /** Scrubs event data chronologically - see SceneManager.setEventDataTimeCutoff(). */
  setEventDataTimeCutoff(cutoff: number | null): void {
    this.sceneManager.setEventDataTimeCutoff(cutoff);
    this.eventTimeCutoff = cutoff;
    this.paintAtarStrips();
  }

  /** See SceneManager.getEventDataTimeSeries(). */
  getEventDataTimeSeries(): { time: number; pdgid?: number }[] {
    return this.sceneManager.getEventDataTimeSeries();
  }

  getScene() {
    return this.sceneManager.getScene();
  }

  /** Registers a callback fired on every hover move/leave over geometry or event data - see SelectionManager.onHover(). */
  onHover(callback: HoverCallback): void {
    this.selectionManager.onHover(callback);
  }

  /**
   * Repositions the camera to frame a specific named collection (e.g.
   * 'RNTupleAtar'), rather than the entire scene. Reuses fitToObject's
   * existing bounding-box and exclusion logic, so outliers like calo showers
   * are still skipped.
   */
  /**
   * Focuses the camera on a named collection (e.g. one event's sparse
   * 'RNTupleAtar' hit data, which can be sub-mm across next to a detector
   * spanning tens of units). Floors the fit distance to a fraction of the
   * whole scene's own scale - see ControlsManager.fitToObject()'s
   * `minDistance` doc comment for why: without it, focusing on something
   * this much smaller than its surroundings puts the camera inside nearby
   * unrelated geometry (e.g. the tracker support structure) instead of
   * showing a sensible close-up.
   */
  focusOnCollection(name: string): void {
    const object = this.sceneManager.findObjectByName(name);
    if (!object) {
      return;
    }
    const sceneBox = new Box3();
    expandBoxExcludingFlagged(sceneBox, this.sceneManager.getScene());
    const sceneRadius = sceneBox.isEmpty() ? 0 : Math.max(...sceneBox.getSize(new Vector3()).toArray());
    this.controlsManager.fitToObject(object, 1.8, sceneRadius * this.FOCUS_MIN_DISTANCE_FRACTION);
  }

  /**
   * Focuses one detector part. ATAR, the tracker bullet, and the calorimeter
   * each get an isolated view: every other detector is hidden and the part
   * (plus its hits) is scaled to MAGNIFIED_VIEW_SPAN so the camera can frame
   * it from a comfortable distance. The halo monitor keeps the older
   * dim-and-frame behavior. Unknown part names are a no-op.
   * `allGeometryGroupNames` is the app's checkbox list, not a second copy
   * of the geometry tree.
   */
  focusOnPart(part: string, allGeometryGroupNames: string[]): void {
    const config = this.DETECTOR_PARTS[part];
    if (!config) {
      return;
    }
    this.exitMagnifiedView();
    if (!MAGNIFIED_PARTS.has(part)) {
      this.activeMagnifiedPart = null;
      this.focusOnCollection(config.cameraTarget);
      for (const name of allGeometryGroupNames) {
        this.sceneManager.setGeometryOpacityFactor(name, config.geometryGroups.includes(name) ? 1 : this.DIM_OPACITY_FACTOR);
      }
      this.anchorMomentumArrows('atar');
      return;
    }

    for (const name of allGeometryGroupNames) {
      this.sceneManager.setGeometryOpacityFactor(name, 1);
    }
    this.viewSnapshot = this.captureView(allGeometryGroupNames);
    this.activeMagnifiedPart = part;
    this.activeFocusGroups = [...allGeometryGroupNames];
    for (const name of allGeometryGroupNames) {
      this.setNamedVisible(this.sceneManager.getGeometryGroup(), name, config.geometryGroups.includes(name));
    }
    for (const name of ISOLATED_EVENT_COLLECTIONS) {
      if (name === config.eventCollection) {
        continue;
      }
      this.setNamedVisible(this.sceneManager.getEventDataGroup(), name, false);
    }

    const span = this.partSpan(config.geometryGroups);
    this.sceneManager.setViewScale(magnifiedViewScale(span));
    const camera = this.controlsManager.getCamera();
    camera.fov = MAGNIFIED_VIEW_FOV;
    camera.updateProjectionMatrix();
    this.fitNamedGeometry(config.geometryGroups);
    this.anchorMomentumArrows(part === 'Calorimeter' ? 'calo' : 'atar');
  }

  /** Restores scale, field of view, visibility, and opacity after focusOnPart(). */
  clearPartFocus(allGeometryGroupNames: string[]): void {
    this.exitMagnifiedView();
    this.activeMagnifiedPart = null;
    for (const name of allGeometryGroupNames) {
      this.sceneManager.setGeometryOpacityFactor(name, 1);
    }
    this.anchorMomentumArrows('atar');
  }

  /** A freshly built event starts with every collection visible; re-hide the ones an isolated part view excludes (e.g. DTAR hits in the ATAR view). */
  private hideUnfocusedCollections(): void {
    const part = this.activeMagnifiedPart;
    if (!part) {
      return;
    }
    const keep = this.DETECTOR_PARTS[part]?.eventCollection;
    for (const name of ISOLATED_EVENT_COLLECTIONS) {
      if (name !== keep) {
        this.setNamedVisible(this.sceneManager.getEventDataGroup(), name, false);
      }
    }
  }

  private captureView(geometryNames: string[]): ViewSnapshot {
    const names = new Set([...geometryNames, ...ISOLATED_EVENT_COLLECTIONS]);
    const nodes: ViewSnapshot['nodes'] = [];
    const grab = (root: Object3D) => {
      root.traverse((node) => {
        if (names.has(node.name)) {
          nodes.push({ node, visible: node.visible });
        }
      });
    };
    grab(this.sceneManager.getGeometryGroup());
    grab(this.sceneManager.getEventDataGroup());
    return { nodes, fov: this.controlsManager.getCamera().fov };
  }

  private exitMagnifiedView(): void {
    if (this.viewSnapshot) {
      for (const { node, visible } of this.viewSnapshot.nodes) {
        node.visible = visible;
      }
      const camera = this.controlsManager.getCamera();
      camera.fov = this.viewSnapshot.fov;
      camera.updateProjectionMatrix();
      this.viewSnapshot = null;
    }
    this.sceneManager.setViewScale(1);
  }

  private setNamedVisible(root: Object3D, name: string, visible: boolean): void {
    root.traverse((node) => {
      if (node.name === name) {
        node.visible = visible;
      }
    });
  }

  /** Longest side of the named geometry, in real millimeters (call at scale 1). */
  private partSpan(names: string[]): number {
    this.sceneManager.getGeometryGroup().updateMatrixWorld(true);
    const box = new Box3();
    this.unionNamed(this.sceneManager.getGeometryGroup(), names, box);
    if (box.isEmpty()) {
      return 0;
    }
    const size = box.getSize(new Vector3());
    return Math.max(size.x, size.y, size.z);
  }

  private fitNamedGeometry(names: string[]): void {
    this.sceneManager.getGeometryGroup().updateMatrixWorld(true);
    const box = new Box3();
    this.unionNamed(this.sceneManager.getGeometryGroup(), names, box);
    this.controlsManager.fitToBox(box, 1.8, 0);
  }

  private unionNamed(root: Object3D, names: string[], box: Box3): void {
    const wanted = new Set(names);
    root.traverse((node) => {
      if (wanted.has(node.name)) {
        expandBoxExcludingFlagged(box, node);
      }
    });
  }

  private anchorMomentumArrows(anchor: 'atar' | 'calo'): void {
    const collection = this.currentEventGroup()?.getObjectByName(MOMENTUM_COLLECTION);
    placeMomentumArrows(collection instanceof Group ? collection : undefined, anchor);
  }

  /**
   * Parks the camera on the followed particle's latest point at or before
   * `cutoff`. The offset is a fraction of the magnified view span when one
   * is open, so the chase still frames the particle after a scale change.
   */
  frameFollowedParticle(cutoff: number | null): boolean {
    if (this.followedTrackId === null) {
      return false;
    }
    const point = this.latestPointForTrack(this.followedTrackId, cutoff);
    if (!point) {
      return false;
    }
    const distance = (this.activeMagnifiedPart ? MAGNIFIED_VIEW_SPAN : 80) * 0.45;
    const camera = this.controlsManager.getCamera();
    camera.position.copy(point).add(new Vector3(distance, distance * 0.35, distance));
    camera.lookAt(point);
    return true;
  }

  private latestPointForTrack(trackID: number, cutoff: number | null): Vector3 | null {
    const skip = new Set(['RNTupleTruth', 'RNTupleMomentum', 'RNTupleTrajectories', 'RNTupleReco', 'SoftSecondaries']);
    let bestTime = -Infinity;
    let best: Vector3 | null = null;
    const visit = (node: Object3D, skipped: boolean) => {
      const skipHere = skipped || skip.has(node.name);
      if (!skipHere && node.userData['trackID'] === trackID && typeof node.userData['time'] === 'number') {
        const time = node.userData['time'] as number;
        if ((cutoff === null || time <= cutoff) && time >= bestTime) {
          const point = worldPointOf(node);
          if (point) {
            bestTime = time;
            best = point;
          }
        }
      }
      for (const child of node.children) {
        visit(child, skipHere);
      }
    };
    visit(this.sceneManager.getEventDataGroup(), false);
    return best;
  }

  private getAtarLayerNodes(): Object3D[] {
    const nodes: Object3D[] = [];
    for (let i = 0; i < this.ATAR_LAYER_COUNT; i++) {
      const node = this.sceneManager.findObjectByName(`AtarLayer${i}`);
      if (node) {
        nodes.push(node);
      }
    }
    return nodes;
  }

  /**
   * Isolates one ATAR sandwich layer (0-23): dims every other layer's
   * geometry, and dims every ATAR hit whose z falls outside the selected
   * layer's real world-space z-range (cached by ImportManager), so the
   * detector can be inspected slice-by-slice. `null` restores every layer
   * and every hit to its own baseline opacity.
   */
  setAtarHighlightedLayer(index: number | null): void {
    for (let i = 0; i < this.ATAR_LAYER_COUNT; i++) {
      this.sceneManager.setGeometryOpacityFactor(
        `AtarLayer${i}`,
        index === null || i === index ? 1 : this.DIM_OPACITY_FACTOR,
      );
    }
    this.highlightedAtarLayer = index;
    this.atarView.setHighlightedLayer(index);
    this.applyEventDataEmphasis();
  }

  /**
   * Opens the dedicated ATAR view: the magnified ATAR on its own, drawn as
   * outlines, with an orbit camera, no bloom and the hit/vector tools of
   * AtarViewController. `allGeometryGroupNames` is the same list
   * focusOnPart() takes.
   */
  enterAtarView(allGeometryGroupNames: string[]): void {
    this.focusOnPart('Atar', allGeometryGroupNames);
    this.atarView.enter();
    this.atarView.setHighlightedLayer(this.highlightedAtarLayer);
    this.bloomBeforeAtarView = this.rendererManager.isBloomEnabled();
    this.rendererManager.setBloomEnabled(false);
    this.aimAtarViewCamera('iso');
  }

  /** Leaves the ATAR view and returns to the whole-detector view. Vectors and their calo matches stay. */
  exitAtarView(allGeometryGroupNames: string[]): void {
    if (!this.atarView.active) {
      return;
    }
    this.atarView.exit();
    this.controlsManager.setOrbitTarget(null);
    this.rendererManager.setBloomEnabled(this.bloomBeforeAtarView);
    this.clearPartFocus(allGeometryGroupNames);
    this.frameScene();
  }

  /** Points the ATAR view's camera from one side (null keeps the current angle and only re-centres the orbit). */
  setAtarViewPreset(preset: AtarViewPreset): void {
    this.aimAtarViewCamera(preset);
  }

  private aimAtarViewCamera(preset: AtarViewPreset | null): void {
    const box = this.atarView.worldAtarBox();
    if (!box) {
      return;
    }
    this.controlsManager.setOrbitTarget(box.getCenter(new Vector3()));
    if (preset) {
      this.controlsManager.viewFrom(box, preset);
    }
  }

  /**
   * Every calorimeter crystal as seen from the ATAR centre (θ from +z, φ from
   * +x, degrees), with this event's energy and time where it fired - the
   * calo map's cells.
   */
  getCaloMap(): Array<{ volumeId: number; theta: number; phi: number; edep: number; time: number | null }> {
    const center = this.atarBox?.getCenter(new Vector3()) ?? new Vector3();
    const deposits = new Map(this.getCaloCrystals().map((c) => [c.caloID, c] as const));
    return this.crystalIndex.map((crystal) => {
      const { theta, phi } = thetaPhiDeg(crystal.centroid.clone().sub(center));
      const deposit = deposits.get(crystal.volumeId);
      return { volumeId: crystal.volumeId, theta, phi, edep: deposit?.edep ?? 0, time: deposit?.time ?? null };
    });
  }

  /**
   * Follows one particle (Geant4 trackID) across every detector: its hits,
   * truth objects and trajectory stay bright, everything else dims, and in
   * strip mode only the strips it fired stay lit. `null` stops following.
   * Combines with the ATAR layer highlight rather than replacing it - see
   * applyEventDataEmphasis(). Cleared on every new event, since track IDs
   * are only meaningful within one event.
   */
  setFollowedTrack(trackID: number | null): void {
    this.followedTrackId = trackID;
    this.applyEventDataEmphasis();
    this.paintAtarStrips();
  }

  /**
   * Whether the current event has a reconstruction (only when the sim file
   * was paired with its *_rec.root), plus its summary numbers. null when no
   * reco file is paired.
   */
  getEventReco(): { reconstructed: boolean; summary: RecoSummary | null } | null {
    return (this.currentEventGroup()?.userData['reco'] as { reconstructed: boolean; summary: RecoSummary | null } | undefined) ?? null;
  }

  /** Event-level MC truth for the current event (type flags, decay chain, positron stop) - null for non-RNTuple data. */
  getEventTruth(): EventTruth | null {
    return (this.currentEventGroup()?.userData['truth'] as EventTruth | undefined) ?? null;
  }

  /**
   * Shows or hides one event-data collection (e.g. 'RNTupleTruth',
   * 'RNTupleTrajectories'). Remembered across events, since each event
   * builds a fresh group.
   */
  setCollectionVisible(name: string, visible: boolean): void {
    this.collectionVisibility.set(name, visible);
    this.applyCollectionVisibility();
  }

  /** Whether the current event has a given collection (e.g. trajectories only exist in SaveTrack files). */
  hasCollection(name: string): boolean {
    return !!this.currentEventGroup()?.getObjectByName(name);
  }

  /** Reveals the soft (<1 MeV) e⁻/γ shower trajectories normally hidden to keep the decay chain readable. */
  setShowAllTrajectories(show: boolean): void {
    this.showAllTrajectories = show;
    this.applyCollectionVisibility();
  }

  private applyCollectionVisibility(): void {
    const group = this.currentEventGroup();
    if (!group) {
      return;
    }
    for (const [name, visible] of this.collectionVisibility) {
      const collection = group.getObjectByName(name);
      if (collection) {
        collection.visible = visible;
      }
    }
    const soft = group.getObjectByName('SoftSecondaries');
    if (soft) {
      soft.visible = this.showAllTrajectories;
    }
  }

  /** Identity and provenance of one particle in the current event (from the loader's truth index). */
  getParticle(trackID: number): ParticleInfo | undefined {
    return (this.currentEventGroup()?.userData['particles'] as Map<number, ParticleInfo> | undefined)?.get(trackID);
  }

  /**
   * "Search by click": while on, a plain click picks the particle hit or
   * detector part under the cursor (highlight box + onPick result) instead of
   * grabbing the mouse for look-around.
   */
  setPickMode(on: boolean): void {
    this.pickManager.setActive(on, this.sceneManager.getScene());
    this.controlsManager.setClickToLook(!on);
  }

  isPickMode(): boolean {
    return this.pickManager.active;
  }

  /** Registers a callback for each pick (null when the pick is cleared). */
  onPick(callback: PickCallback): void {
    this.pickManager.onPick(callback);
  }

  /** Registers a callback with the on-screen point above the picked object, every time it moves (null when hidden). */
  onPickAnchor(callback: PickAnchorCallback): void {
    this.pickManager.onAnchor(callback);
  }

  /** Registers a callback for clicks on the 3D view - see SelectionManager.onSelectionChange(). */
  onSelect(callback: SelectionCallback): void {
    this.selectionManager.onSelectionChange(callback);
  }

  /**
   * The single place event-data dimming is decided, so the ATAR layer
   * slider and particle-follow compose: an object stays at full opacity
   * only if it passes *both* - inside the highlighted layer's z-window (ATAR
   * hits only) and belonging to the followed track (when one is set).
   * Applying either feature on its own would otherwise reset the other's
   * dimming, since both scale the same per-material baseline.
   */
  private applyEventDataEmphasis(): void {
    const zRange =
      this.highlightedAtarLayer === null
        ? undefined
        : (this.sceneManager.findObjectByName(`AtarLayer${this.highlightedAtarLayer}`)?.userData['worldZRange'] as
            | { min: number; max: number }
            | undefined);
    const followed = this.followedTrackId;
    const factor = followed === null ? this.DIM_OPACITY_FACTOR : this.FOLLOW_DIM_FACTOR;

    for (const collection of EMPHASIS_COLLECTIONS) {
      const layerFiltered = collection === 'RNTupleAtar' && zRange !== undefined;
      this.sceneManager.setEventDataOpacityByPredicate(
        collection,
        (userData) => {
          const z = userData['z'];
          const inLayer = !layerFiltered || (typeof z === 'number' && z >= zRange!.min && z <= zRange!.max);
          const onTrack = followed === null || userData['trackID'] === followed;
          return inLayer && onTrack;
        },
        factor,
      );
    }
  }

  getAtarLayerCount(): number {
    return this.ATAR_LAYER_COUNT;
  }

  /** The ATAR geometry's real bounding box, for panels/overlays that need its footprint (e.g. the 2D projection panel's reference rectangle) - null until geometry is loaded. */
  getAtarBoxInfo(): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null {
    if (!this.atarBox) {
      return null;
    }
    return {
      min: { x: this.atarBox.min.x, y: this.atarBox.min.y, z: this.atarBox.min.z },
      max: { x: this.atarBox.max.x, y: this.atarBox.max.y, z: this.atarBox.max.z },
    };
  }

  /**
   * Sets how ATAR hits are drawn - raw Geant4 steps, inferred per-track
   * paths, or the real strips they fired. Raw/track take effect on the next
   * loaded event (the loader builds them); strip visibility applies now.
   */
  setAtarRenderMode(mode: AtarRenderMode): void {
    this.atarRenderMode = mode;
    this.applyAtarStripVisibility();
  }

  private findAtarStripPlanes(): Group[] {
    const planes: Group[] = [];
    this.sceneManager.getGeometryGroup().traverse((node) => {
      if (node instanceof Group && node.name.startsWith(STRIP_PLANE_PREFIX)) {
        planes.push(node);
      }
    });
    return planes.sort((a, b) => a.userData['plane'] - b.userData['plane']);
  }

  private applyAtarStripVisibility(): void {
    const strips = this.atarRenderMode === 'strips';
    this.atarStripPlanes.forEach((plane) => (plane.visible = strips));
    // The 24 jsroot-built layer volumes stack into a near-opaque block that
    // buries the fired strips, and in strip mode the real strips *are* the
    // sensors - so hide the volumes' own surfaces. This uses
    // material.visible, not Object3D.visible: the strip planes are their
    // children and must stay visible.
    this.sceneManager.findObjectByName('AtarDetailed')?.traverse((node) => {
      if (!(node instanceof Mesh) || node.parent?.name.startsWith(STRIP_PLANE_PREFIX)) {
        return;
      }
      const material = node.material as Material;
      material.visible = !strips;
    });
    const steps = this.sceneManager.getEventDataGroup().getObjectByName('RNTupleAtar');
    if (steps) {
      steps.visible = !strips;
    }
  }

  /** Shows or hides one particle species everywhere it is drawn. Remembered across events. */
  setHiddenPdgids(pdgids: Iterable<number>): void {
    this.hiddenPdgids = new Set(pdgids);
    this.sceneManager.setHiddenPdgids(this.hiddenPdgids);
    this.paintAtarStrips();
  }

  private paintAtarStrips(): void {
    const strips = new Map<number, StripState>();
    for (const [pxlID, strip] of this.atarStrips) {
      if (stripShown(strip, this.hiddenPdgids)) {
        strips.set(pxlID, strip);
      }
    }
    paintStripHits(this.atarStripPlanes, strips, this.eventTimeCutoff, this.followedTrackId);
  }

  /** Caches the ATAR geometry's bounding box for use by LOD distance checks. */
  private cacheAtarBoundingBox(): void {
    const atarDetailed = this.sceneManager.findObjectByName('AtarDetailed');
    if (!atarDetailed) {
      return;
    }

    const box = new Box3();
    expandBoxExcludingFlagged(box, atarDetailed);
    if (box.isEmpty()) {
      return;
    }

    this.atarBox = box;
    this.atarCenter = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    this.atarRadius = Math.max(size.x, size.y, size.z) / 2;

    this.addAtarCenterLine();
  }

  // Hard cap on the center line's half-length (scene units), so a
  // degenerate/near-zero ATAR radius can't be scaled up into an absurdly
  // large or numerically unstable buffer - see addAtarCenterLine().
  private readonly ATAR_CENTER_LINE_MAX_HALF_LENGTH = 1e4;

  /**
   * Adds a dotted line through the ATAR center along the beam (Z) axis,
   * extended far enough past the ATAR itself to read as continuing off
   * indefinitely, for depth perspective. Lives in the geometry group
   * (named 'AtarCenterLine') rather than directly on the scene, so the
   * app's existing generic setGeometryVisibility()-based toggle mechanism
   * (same one used for TrackerSupport/HaloInstallation/Cabling) can
   * show/hide it with no bespoke API of its own.
   */
  private addAtarCenterLine(): void {
    if (!this.atarCenter || this.atarRadius === undefined) {
      return;
    }

    // Rebuilt every time the ATAR center is recomputed (e.g. a new geometry
    // file loads). Always starts visible, matching the app's geometry
    // checkboxes, which reset to their defaults on every geometry load -
    // carrying a previous hidden state over would leave the checkbox
    // ticked while the line stays hidden.
    this.atarCenterLine?.parent?.remove(this.atarCenterLine);

    const halfLength = Math.min(
      Math.max(this.atarRadius, 1e-6) * 200,
      this.ATAR_CENTER_LINE_MAX_HALF_LENGTH,
    );
    const geometry = new BufferGeometry();
    const positions = new Float32Array([
      this.atarCenter.x, this.atarCenter.y, this.atarCenter.z - halfLength,
      this.atarCenter.x, this.atarCenter.y, this.atarCenter.z + halfLength,
    ]);
    geometry.setAttribute('position', new BufferAttribute(positions, 3));

    const material = new LineDashedMaterial({
      color: 0xFFFF00, // Bright yellow for visibility
      dashSize: this.atarRadius * 0.05,
      gapSize: this.atarRadius * 0.03,
      linewidth: 2,
    });

    const line = new Line(geometry, material);
    line.computeLineDistances();
    // Reference overlay, not real detector geometry - exclude it from
    // camera-framing bounding-box math (see fitToObject()) so its fixed
    // length can't push the auto-fit camera out further than the actual
    // geometry warrants.
    line.userData[EXCLUDE_FROM_CAMERA_FIT] = true;

    this.atarCenterLine = line;
    this.sceneManager.addGeometry(line, 'AtarCenterLine');
  }

  /** Updates ATAR LOD visibility based on camera distance, respecting manual overrides. */
  private updateAtarLod(): void {
    if (!this.atarCenter || this.atarRadius === undefined) {
      return;
    }

    // If user has manually toggled one of the LOD layers, don't auto-update.
    // A magnified view also owns visibility: LOD would otherwise pop the
    // ATAR back on top of the tracker or calorimeter.
    if (this.atarLodManualOverride || this.activeMagnifiedPart) {
      return;
    }

    const camera = this.controlsManager.getCamera();
    const distance = camera.position.distanceTo(this.atarCenter);
    const threshold = this.atarRadius * this.LOD_DISTANCE_THRESHOLD_MULTIPLIER;

    const atarDetailed = this.sceneManager.findObjectByName('AtarDetailed');
    const atarProxy = this.sceneManager.findObjectByName('AtarProxy');

    if (!atarDetailed || !atarProxy) {
      return;
    }

    // Close: show detailed, hide proxy. The strip view always needs the
    // detailed ATAR - its strip planes are children of the sandwich layers.
    if (distance < threshold || this.atarRenderMode === 'strips') {
      atarDetailed.visible = true;
      atarProxy.visible = false;
    } else {
      // Far: show proxy, hide detailed
      atarDetailed.visible = false;
      atarProxy.visible = true;
    }
  }

  /**
   * Shows or hides the whole ATAR (detailed model and far-away proxy together).
   * Showing it hands control back to the distance-based LOD.
   */
  setAtarVisible(visible: boolean): void {
    if (!visible) {
      for (const name of ['AtarDetailed', 'AtarProxy']) {
        const node = this.sceneManager.findObjectByName(name);
        if (node) {
          node.visible = false;
        }
      }
      this.atarLodManualOverride = true;
      return;
    }
    this.atarLodManualOverride = false;
    this.updateAtarLod();
  }

  /**
   * Called when the user manually toggles geometry visibility, marks the
   * ATAR LOD as manually overridden so updateAtarLod() won't fight the user's choice.
   */
  setGeometryVisibility(name: string, visible: boolean): void {
    if (name === 'AtarDetailed' || name === 'AtarProxy') {
      this.atarLodManualOverride = true;
    }
    this.sceneManager.setGeometryVisibility(name, visible);
  }

  /**
   * Energy per lit calorimeter crystal in the current event, hottest first
   * (computed by RntupleEventLoader - see CrystalEnergy). Empty for events
   * with no calo showers.
   */
  getCaloCrystals(): CrystalEnergy[] {
    return (this.currentEventGroup()?.userData['caloCrystals'] as CrystalEnergy[] | undefined) ?? [];
  }

  /** Toggles bloom post-processing (makes lit calorimeter crystals glow). */
  setBloomEnabled(enabled: boolean): void {
    this.rendererManager.setBloomEnabled(enabled);
  }

  private currentEventGroup(): Object3D | undefined {
    const eventDataGroup = this.sceneManager.getEventDataGroup();
    return eventDataGroup.children[eventDataGroup.children.length - 1];
  }

  /** Gets the camera movement speed multiplier (1 = default). */
  getCameraMoveSpeed(): number {
    return this.controlsManager.getMoveSpeed();
  }

  /** Sets the camera movement speed (affects WASD flying speed). */
  setCameraMoveSpeed(speed: number): void {
    this.controlsManager.setMoveSpeed(speed);
  }

  /** Gets the playback speed multiplier (1 = default, 0.5 = half speed, 2 = double speed). */
  getPlaybackSpeedMultiplier(): number {
    return this.playbackSpeedMultiplier;
  }

  /** Sets the playback speed multiplier for particle animations. */
  setPlaybackSpeedMultiplier(multiplier: number): void {
    this.playbackSpeedMultiplier = Math.max(0.01, Math.min(5, multiplier));
  }
}
