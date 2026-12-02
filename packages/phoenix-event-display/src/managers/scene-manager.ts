import {
  Scene,
  Group,
  AmbientLight,
  DirectionalLight,
  Object3D,
  Color,
  Mesh,
  MeshLambertMaterial,
  MeshBasicMaterial,
  Line,
  LineBasicMaterial,
  EdgesGeometry,
  Vector2,
} from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { GEOMETRY_GROUP_NAME, EVENT_DATA_GROUP_NAME } from '../helpers/constants';
import { heatColor } from '../helpers/heat-color';

/**
 * Owns the three.js Scene along with two top-level groups (geometry and event
 * data) so the two can be cleared/toggled independently, mirroring Phoenix's
 * scene-manager.
 */
/** Quiet crystals stay a hairline; the hottest draw a heavier black perimeter (capped so adjacent outlines never merge into a solid mass). */
const CRYSTAL_EDGE_MIN_PX = 1;
const CRYSTAL_EDGE_MAX_PX = 6;

export function crystalEdgeWidth(fraction: number): number {
  const t = Math.min(1, Math.max(0, fraction));
  return CRYSTAL_EDGE_MIN_PX + (CRYSTAL_EDGE_MAX_PX - CRYSTAL_EDGE_MIN_PX) * t * t;
}

export class SceneManager {
  private readonly scene: Scene;
  private readonly geometries: Group;
  private readonly eventData: Group;
  private readonly litCrystals = new Set<Mesh>();
  private readonly coneCrystals = new Set<Mesh>();
  private readonly edgeMaterials: LineMaterial[] = [];
  private readonly edgeResolution = new Vector2(800, 600);
  private timeCutoff: number | null = null;
  /** PDG IDs the user has switched off. Hits, truth, and trajectories of those species stay hidden. */
  private hiddenPdgids = new Set<number>();

  constructor() {
    this.scene = new Scene();

    this.geometries = new Group();
    this.geometries.name = GEOMETRY_GROUP_NAME;
    this.scene.add(this.geometries);

    this.eventData = new Group();
    this.eventData.name = EVENT_DATA_GROUP_NAME;
    this.scene.add(this.eventData);

    this.scene.add(new AmbientLight(0xffffff, 0.6));
    const directional = new DirectionalLight(0xffffff, 0.8);
    directional.position.set(500, 800, 500);
    this.scene.add(directional);
  }

  getScene(): Scene {
    return this.scene;
  }

  addGeometry(object: Object3D, name: string): void {
    object.name = name;
    this.geometries.add(object);
  }

  addEventDataGroup(group: Group): void {
    this.eventData.add(group);
  }

  clearEventData(): void {
    this.timeCutoff = null;
    while (this.eventData.children.length > 0) {
      this.eventData.remove(this.eventData.children[0]);
    }
  }

  clearGeometry(): void {
    while (this.geometries.children.length > 0) {
      this.geometries.remove(this.geometries.children[0]);
    }
  }

  /**
   * Toggles every object with this name anywhere under the geometry group,
   * not just a single direct child. Real ROOT geometry nests named
   * sub-parts (e.g. "AtarDetailed" lives several levels inside the
   * top-level detector group), so a direct-children-only search would
   * silently no-op for those. Toggling *every* match (not just the first)
   * lets several sibling volumes share one logical, toggleable identity -
   * e.g. ImportManager renames all 9 of PIONEER's halo-monitor
   * "Installation" rings to the shared name "HaloInstallation" so they can
   * be shown/hidden together as one group.
   */
  setGeometryVisibility(name: string, visible: boolean): void {
    this.geometries.traverse((node) => {
      if (node.name === name) {
        node.visible = visible;
      }
    });
  }

  /**
   * Scales every mesh under a named top-level group toward its own cached
   * baseline opacity by `factor` (1 = full baseline/"undimmed", <1 =
   * dimmed) - used to visually de-emphasize unfocused detector parts
   * without hiding them (see EventDisplay.focusOnPart()). Groups that
   * already render translucent by design (e.g. AtarDetailed at 0.15,
   * TrackerLayers/CrystalShell at 0.3 - see ImportManager) must dim/
   * restore relative to their own baseline, not snap to a hardcoded 1.0.
   * The baseline is cached in userData on first touch so repeated calls
   * always multiply from the true original opacity instead of compounding
   * against an already-dimmed value. Matches setGeometryVisibility()'s
   * traverse-by-name idiom, so it works identically whether `name` names
   * a single Mesh (e.g. TrackerLayers) or a Group whose meshes are nested
   * children (e.g. AtarDetailed).
   */
  setGeometryOpacityFactor(name: string, factor: number): void {
    this.geometries.traverse((node) => {
      if (node.name !== name) {
        return;
      }
      node.traverse((child) => {
        if (!(child instanceof Mesh)) {
          return;
        }
        // A lit crystal stays at full brightness (dimming the rest of the
        // calorimeter is the point of focusing elsewhere, not dimming the
        // energy readout) - but its translucent unlit material is still
        // dimmed, so it's consistent if the crystal goes dark again.
        const material = (child.userData['unlitMaterial'] ?? child.material) as Mesh['material'];
        if (!(material instanceof MeshLambertMaterial) && !(material instanceof MeshBasicMaterial)) {
          return;
        }
        if (child.userData['baseOpacity'] === undefined) {
          child.userData['baseOpacity'] = material.opacity;
        }
        material.opacity = (child.userData['baseOpacity'] as number) * factor;
        material.transparent = true;
      });
    });
  }

  /**
   * Dims (or restores) individual event-data objects within a named
   * collection group (e.g. 'RNTupleAtar') whose userData does NOT satisfy
   * `keepFullOpacity`, scaling each matched object's own material opacity
   * toward its cached baseline by `dimFactor` - mirrors
   * setGeometryOpacityFactor()'s baseline-relative dimming, but keyed by a
   * per-child predicate over userData instead of a fixed top-level name,
   * since one collection holds many individually-dimmable hit objects, not
   * one uniform mesh group (see EventDisplay.setAtarHighlightedLayer()).
   * Event-data hit objects span two material families depending on ATAR
   * render mode - MeshBasicMaterial (raw-mode hit tubes/markers) and
   * LineDashedMaterial (track-mode dashed inferred tracks) - both are
   * handled here, unlike setGeometryOpacityFactor() which only needs
   * Mesh+Lambert/Basic.
   */
  setEventDataOpacityByPredicate(
    collectionName: string,
    keepFullOpacity: (userData: Record<string, unknown>) => boolean,
    dimFactor: number,
  ): void {
    this.eventData.traverse((node) => {
      if (node.name !== collectionName) {
        return;
      }
      node.traverse((child) => {
        if (!(child instanceof Mesh) && !(child instanceof Line)) {
          return;
        }
        const material = child.material;
        // LineBasicMaterial covers LineDashedMaterial too (its subclass):
        // truth arrows and trajectories are plain lines, track mode dashed.
        if (
          !(material instanceof MeshLambertMaterial) &&
          !(material instanceof MeshBasicMaterial) &&
          !(material instanceof LineBasicMaterial)
        ) {
          return;
        }
        if (child.userData['baseOpacity'] === undefined) {
          child.userData['baseOpacity'] = material.opacity;
        }
        const factor = keepFullOpacity(child.userData) ? 1 : dimFactor;
        material.opacity = (child.userData['baseOpacity'] as number) * factor;
        material.transparent = true;
      });
    });
  }

  /** Hides every hit, truth object, and trajectory whose PDG ID is in `pdgids`. An empty list shows them all again. */
  setHiddenPdgids(pdgids: Iterable<number>): void {
    this.hiddenPdgids = new Set(pdgids);
    this.setEventDataTimeCutoff(this.timeCutoff);
  }

  /**
   * Hides event-data objects whose userData.time exceeds cutoff (set by
   * loaders that carry real timing data, e.g. RntupleEventLoader), so a UI
   * can scrub through an event chronologically. Objects with no time tag
   * (including the collection Groups themselves) are left untouched, so
   * this never fights with a collection's own visibility. A species the
   * user has switched off stays hidden at every cutoff. `cutoff: null`
   * means "show everything" that is still enabled.
   */
  setEventDataTimeCutoff(cutoff: number | null): void {
    this.timeCutoff = cutoff;
    this.eventData.traverse((child) => {
      const stepTimes = child.userData['stepTimes'] as Float32Array | undefined;
      const trajectory = stepTimes !== undefined && child instanceof Line;
      if (child.userData['time'] !== undefined && !trajectory) {
        const inTime = cutoff === null || child.userData['time'] <= cutoff;
        child.visible = inTime && this.speciesVisible(child.userData);
      }
      // Trajectories grow step by step instead of popping in whole.
      if (trajectory && stepTimes) {
        let steps = stepTimes.length;
        if (cutoff !== null) {
          steps = 0;
          while (steps < stepTimes.length && stepTimes[steps] <= cutoff) {
            steps++;
          }
        }
        child.geometry.setDrawRange(0, steps);
        child.visible = steps >= 2 && this.speciesVisible(child.userData);
      }
      // Tagged objects with no clock (the positron stop) still follow the species toggle.
      if (!trajectory && child.userData['time'] === undefined && typeof child.userData['pdgid'] === 'number') {
        child.visible = this.speciesVisible(child.userData);
      }
    });
    // Lit calorimeter crystals are geometry, not event data, but they
    // follow the same clock: each ignites when its shower arrives.
    for (const crystal of this.litCrystals) {
      this.applyCrystalLitState(crystal);
    }
  }

  /**
   * Every time-tagged *hit*'s time (and, when the loader set one, its
   * pdgid) - e.g. for a UI to draw a hit-time histogram or a per-species
   * breakdown alongside setEventDataTimeCutoff()'s scrubber. Collections
   * flagged `excludeFromTimeSeries` (the MC-truth overlay and trajectories)
   * are skipped: they're time-tagged so the scrubber can reveal them, but
   * they aren't detector hits and would distort hit counts.
   */
  getEventDataTimeSeries(): { time: number; pdgid?: number }[] {
    const series: { time: number; pdgid?: number }[] = [];
    const visit = (node: Object3D) => {
      if (node.userData['excludeFromTimeSeries']) {
        return;
      }
      if (node.userData['time'] !== undefined) {
        series.push({ time: node.userData['time'], pdgid: node.userData['pdgid'] });
      }
      node.children.forEach(visit);
    };
    visit(this.eventData);
    return series;
  }

  getGeometryGroup(): Group {
    return this.geometries;
  }

  getEventDataGroup(): Group {
    return this.eventData;
  }

  /** Uniform scale about the origin for a magnified detector view. 1 restores real millimeters. */
  setViewScale(scale: number): void {
    this.geometries.scale.setScalar(scale);
    this.eventData.scale.setScalar(scale);
    this.geometries.updateMatrixWorld(true);
    this.eventData.updateMatrixWorld(true);
  }

  /** Canvas size for crystal-outline fat lines, which are sized in pixels. */
  setEdgeResolution(width: number, height: number): void {
    this.edgeResolution.set(width, height);
    for (const material of this.edgeMaterials) {
      material.resolution.set(width, height);
    }
  }

  /**
   * Searches the full scene tree (both geometry and event-data groups) for an
   * object by name, doing a depth-first traverse. Returns the first match or
   * undefined if not found. Used by LOD proxies, crystal matching, and other
   * features that need to find a named object anywhere in the hierarchy, not
   * just direct children.
   */
  findObjectByName(name: string): Object3D | undefined {
    let found: Object3D | undefined;
    const search = (node: Object3D) => {
      if (node.name === name) {
        found = node;
        return; // Found - stop traversing
      }
      for (const child of node.children) {
        if (found) return; // Already found - stop
        search(child);
      }
    };
    // Search geometry first, then event data
    search(this.geometries);
    if (!found) {
      search(this.eventData);
    }
    return found;
  }

  /**
   * Lights up a calorimeter crystal with the energy a shower deposited in
   * it. The crystal swaps to its own opaque, emissive material, colored from
   * the heat scale by `fraction` (0-1, see energyFraction()). Swapping
   * rather than tinting the shared-translucent original matters: emissive on
   * a 0.3-opacity material blends away to almost nothing, and the
   * translucent shell's depth sorting would hide it behind its neighbours.
   * The crystal only appears lit once the time cutoff reaches `time`, so
   * crystals ignite during playback when their shower arrives. Calling it
   * again for an already-lit crystal updates it in place.
   */
  lightCrystal(crystal: Mesh, info: { edep: number; time: number; fraction: number; pdgids?: number[] }): void {
    if (!crystal.userData['unlitMaterial']) {
      crystal.userData['unlitMaterial'] = crystal.material;
    }
    const unlit = crystal.userData['unlitMaterial'] as MeshLambertMaterial;
    (crystal.userData['litMaterial'] as MeshLambertMaterial | undefined)?.dispose();

    const color = heatColor(info.fraction);
    crystal.userData['litMaterial'] = new MeshLambertMaterial({
      color,
      emissive: color.clone().multiplyScalar(0.55 + 0.45 * info.fraction),
      transparent: true,
      opacity: 0.92,
      side: unlit.side,
    });
    crystal.userData['litTime'] = info.time;
    crystal.userData['litEdep'] = info.edep;
    crystal.userData['litPdgids'] = info.pdgids ?? [];
    this.litCrystals.add(crystal);
    this.attachCrystalEdge(crystal, info.fraction);
    this.applyCrystalLitState(crystal);
  }

  /** Every currently-lit crystal mesh, e.g. for a UI legend or tests. */
  getLitCrystals(): Mesh[] {
    return [...this.litCrystals];
  }

  /** Restores every lit crystal to its normal translucent material - called before each new event. */
  resetLitCrystals(): void {
    for (const crystal of this.litCrystals) {
      crystal.material = crystal.userData['unlitMaterial'] as MeshLambertMaterial;
      (crystal.userData['litMaterial'] as MeshLambertMaterial).dispose();
      this.removeCrystalEdge(crystal);
      crystal.renderOrder = 0;
      for (const key of ['unlitMaterial', 'litMaterial', 'litTime', 'litEdep', 'lit', 'litPdgids']) {
        delete crystal.userData[key];
      }
    }
    this.litCrystals.clear();
  }

  /**
   * Outlines the crystals that lie inside an ATAR-view direction cone, in the
   * vector's colour. Replaces the previous set; an empty map clears them.
   * Drawn on top of everything so the match reads from any angle.
   */
  setConeMatches(matches: Map<Mesh, Color>): void {
    for (const crystal of this.coneCrystals) {
      this.removeEdge(crystal, 'coneEdge');
    }
    this.coneCrystals.clear();
    for (const [crystal, color] of matches) {
      const lines = this.buildEdge(crystal, color, 5);
      if (!lines) {
        continue;
      }
      lines.material.depthTest = false;
      lines.scale.setScalar(1.03);
      lines.renderOrder = 6;
      crystal.add(lines);
      crystal.userData['coneEdge'] = lines;
      this.coneCrystals.add(crystal);
    }
  }

  /** Crystals currently outlined by setConeMatches(). */
  getConeMatches(): Mesh[] {
    return [...this.coneCrystals];
  }

  private buildEdge(crystal: Mesh, color: Color | number, width: number): LineSegments2 | null {
    const edges = new EdgesGeometry(crystal.geometry, 30);
    const position = edges.getAttribute('position');
    if (!position || position.count < 2) {
      edges.dispose();
      return null;
    }
    const geometry = new LineSegmentsGeometry();
    geometry.fromEdgesGeometry(edges);
    edges.dispose();
    const material = new LineMaterial({ color, linewidth: width, transparent: false });
    material.resolution.copy(this.edgeResolution);
    this.edgeMaterials.push(material);
    const lines = new LineSegments2(geometry, material);
    lines.raycast = () => {
      // Decoration: the crystal mesh owns hover.
    };
    return lines;
  }

  private removeEdge(crystal: Mesh, key: string): void {
    const lines = crystal.userData[key] as LineSegments2 | undefined;
    if (!lines) {
      return;
    }
    crystal.remove(lines);
    lines.geometry.dispose();
    const material = lines.material as LineMaterial;
    material.dispose();
    const index = this.edgeMaterials.indexOf(material);
    if (index >= 0) {
      this.edgeMaterials.splice(index, 1);
    }
    delete crystal.userData[key];
  }

  /** A numbered PDG ID stays visible unless the user hid that species. Untagged objects are left alone. */
  private speciesVisible(userData: Record<string, unknown>): boolean {
    const pdgid = userData['pdgid'];
    return typeof pdgid !== 'number' || !this.hiddenPdgids.has(pdgid);
  }

  /** A crystal stays lit while any particle that showered in it is still shown. */
  private crystalSpeciesVisible(crystal: Mesh): boolean {
    const pdgids = crystal.userData['litPdgids'] as number[] | undefined;
    if (!pdgids || pdgids.length === 0) {
      return true;
    }
    return pdgids.some((pdgid) => !this.hiddenPdgids.has(pdgid));
  }

  private applyCrystalLitState(crystal: Mesh): void {
    const inTime = this.timeCutoff === null || (crystal.userData['litTime'] as number) <= this.timeCutoff;
    const lit = inTime && this.crystalSpeciesVisible(crystal);
    crystal.userData['lit'] = lit;
    crystal.material = (lit ? crystal.userData['litMaterial'] : crystal.userData['unlitMaterial']) as MeshLambertMaterial;
    // Draw lit crystals after the translucent shell, so the glowing ones
    // composite over their unlit neighbours instead of under them.
    crystal.renderOrder = lit ? 2 : 0;
    const edge = crystal.userData['energyEdge'] as Object3D | undefined;
    if (edge) {
      edge.visible = lit;
    }
  }

  /**
   * Black perimeter of a lit crystal. Width grows with the square of the
   * energy fraction, so a hot crystal's border is far heavier than a quiet one.
   * The heat fill stays; the edge is only the perimeter.
   */
  private attachCrystalEdge(crystal: Mesh, fraction: number): void {
    this.removeCrystalEdge(crystal);
    const edges = new EdgesGeometry(crystal.geometry, 30);
    const position = edges.getAttribute('position');
    if (!position || position.count < 2) {
      edges.dispose();
      return;
    }
    const geometry = new LineSegmentsGeometry();
    geometry.fromEdgesGeometry(edges);
    edges.dispose();

    const material = new LineMaterial({
      color: 0x000000,
      linewidth: crystalEdgeWidth(fraction),
      transparent: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    material.resolution.copy(this.edgeResolution);
    this.edgeMaterials.push(material);

    const lines = new LineSegments2(geometry, material);
    // Sit just outside the fill so the outline isn't depth-rejected against the crystal face.
    lines.scale.setScalar(1.012);
    lines.raycast = () => {
      // The crystal mesh owns hover. The outline is decoration.
    };
    lines.renderOrder = 3;
    crystal.add(lines);
    crystal.userData['energyEdge'] = lines;
  }

  private removeCrystalEdge(crystal: Mesh): void {
    const lines = crystal.userData['energyEdge'] as LineSegments2 | undefined;
    if (!lines) {
      return;
    }
    crystal.remove(lines);
    lines.geometry.dispose();
    const material = lines.material as LineMaterial;
    material.dispose();
    const index = this.edgeMaterials.indexOf(material);
    if (index >= 0) {
      this.edgeMaterials.splice(index, 1);
    }
    delete crystal.userData['energyEdge'];
  }
}
