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
} from 'three';
import { GEOMETRY_GROUP_NAME, EVENT_DATA_GROUP_NAME } from '../helpers/constants';
import { heatColor } from '../helpers/heat-color';

/**
 * Owns the three.js Scene along with two top-level groups (geometry and event
 * data) so the two can be cleared/toggled independently, mirroring Phoenix's
 * scene-manager.
 */
export class SceneManager {
  private readonly scene: Scene;
  private readonly geometries: Group;
  private readonly eventData: Group;
  private readonly litCrystals = new Set<Mesh>();
  private timeCutoff: number | null = null;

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

  setAllGeometryVisibility(visible: boolean): void {
    this.geometries.visible = visible;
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

  /**
   * Hides event-data objects whose userData.time exceeds cutoff (set by
   * loaders that carry real timing data, e.g. RntupleEventLoader), so a UI
   * can scrub through an event chronologically. Objects with no time tag
   * (including the collection Groups themselves) are left untouched, so
   * this never fights with a collection's own visibility. `cutoff: null`
   * means "show everything".
   */
  setEventDataTimeCutoff(cutoff: number | null): void {
    this.timeCutoff = cutoff;
    this.eventData.traverse((child) => {
      if (child.userData['time'] !== undefined) {
        child.visible = cutoff === null || child.userData['time'] <= cutoff;
      }
      // Trajectories grow step by step instead of popping in whole.
      const stepTimes = child.userData['stepTimes'] as Float32Array | undefined;
      if (stepTimes && child instanceof Line) {
        let steps = stepTimes.length;
        if (cutoff !== null) {
          steps = 0;
          while (steps < stepTimes.length && stepTimes[steps] <= cutoff) {
            steps++;
          }
        }
        child.geometry.setDrawRange(0, steps);
        child.visible = steps >= 2;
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
  lightCrystal(crystal: Mesh, info: { edep: number; time: number; fraction: number }): void {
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
    this.litCrystals.add(crystal);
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
      crystal.renderOrder = 0;
      for (const key of ['unlitMaterial', 'litMaterial', 'litTime', 'litEdep', 'lit']) {
        delete crystal.userData[key];
      }
    }
    this.litCrystals.clear();
  }

  private applyCrystalLitState(crystal: Mesh): void {
    const lit = this.timeCutoff === null || (crystal.userData['litTime'] as number) <= this.timeCutoff;
    crystal.userData['lit'] = lit;
    crystal.material = (lit ? crystal.userData['litMaterial'] : crystal.userData['unlitMaterial']) as MeshLambertMaterial;
    // Draw lit crystals after the translucent shell, so the glowing ones
    // composite over their unlit neighbours instead of under them.
    crystal.renderOrder = lit ? 2 : 0;
  }
}
