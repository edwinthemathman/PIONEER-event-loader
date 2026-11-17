import { Box3Helper, Camera, Color, Object3D, Scene, Vector3 } from 'three';
import { PickResult, describePick, pickBounds } from '../helpers/pick';

const HIGHLIGHT_COLOR = 0xffe066;
const HIGHLIGHT_NAME = 'PickHighlight';

/** Where to draw the pick label, in CSS pixels from the canvas's top-left corner. */
export interface ScreenPoint {
  x: number;
  y: number;
}

export type PickCallback = (result: PickResult | null) => void;
export type PickAnchorCallback = (point: ScreenPoint | null) => void;

/**
 * "Search by click": while active, a click picks the particle hit or detector
 * part under the cursor, draws a highlight box around it and reports what it
 * is (see describePick()). The label anchor is reported every frame so a UI
 * layer can pin a caption above the box as the camera moves.
 */
export class PickManager {
  active = false;
  private highlight?: Box3Helper;
  private anchor?: Vector3;
  private lastPoint: ScreenPoint | null = null;
  private readonly pickCallbacks: PickCallback[] = [];
  private readonly anchorCallbacks: PickAnchorCallback[] = [];

  onPick(callback: PickCallback): void {
    this.pickCallbacks.push(callback);
  }

  onAnchor(callback: PickAnchorCallback): void {
    this.anchorCallbacks.push(callback);
  }

  setActive(active: boolean, scene: Scene): void {
    this.active = active;
    if (!active) {
      this.clear(scene);
    }
  }

  /** Picks `object` (or, for null, an empty-space click that clears the pick). Returns what was picked. */
  select(scene: Scene, object: Object3D | null, instanceId?: number): PickResult | null {
    this.removeHighlight(scene);
    const result = object ? describePick(object, instanceId) : null;
    if (object && result) {
      const box = pickBounds(object, instanceId);
      this.highlight = new Box3Helper(box, new Color(HIGHLIGHT_COLOR));
      this.highlight.name = HIGHLIGHT_NAME;
      this.highlight.renderOrder = 999;
      const material = this.highlight.material as { depthTest: boolean; transparent: boolean };
      material.depthTest = false;
      material.transparent = true;
      scene.add(this.highlight);
      this.anchor = new Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2);
    } else {
      this.anchor = undefined;
    }
    this.pickCallbacks.forEach((callback) => callback(result));
    if (!result) {
      this.emitAnchor(null);
    }
    return result;
  }

  /** Removes the highlight and tells listeners nothing is picked. */
  clear(scene: Scene): void {
    const hadPick = this.highlight !== undefined;
    this.removeHighlight(scene);
    this.anchor = undefined;
    if (hadPick) {
      this.pickCallbacks.forEach((callback) => callback(null));
    }
    this.emitAnchor(null);
  }

  /** Projects the highlight's top edge to the screen. Call once per frame. */
  updateAnchor(camera: Camera, width: number, height: number): void {
    if (!this.anchor || this.anchorCallbacks.length === 0) {
      return;
    }
    const ndc = this.anchor.clone().project(camera);
    if (ndc.z < -1 || ndc.z > 1) {
      this.emitAnchor(null);
      return;
    }
    this.emitAnchor({ x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height });
  }

  private emitAnchor(point: ScreenPoint | null): void {
    const last = this.lastPoint;
    const moved =
      (point === null) !== (last === null) || (point !== null && last !== null && Math.hypot(point.x - last.x, point.y - last.y) >= 0.5);
    if (!moved) {
      return;
    }
    this.lastPoint = point;
    this.anchorCallbacks.forEach((callback) => callback(point));
  }

  private removeHighlight(scene: Scene): void {
    if (!this.highlight) {
      return;
    }
    scene.remove(this.highlight);
    this.highlight.geometry.dispose();
    (this.highlight.material as { dispose(): void }).dispose();
    this.highlight = undefined;
  }
}
