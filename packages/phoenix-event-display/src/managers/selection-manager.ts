import { Raycaster, Vector2, Vector3, Camera, Object3D, WebGLRenderer, Intersection, Mesh, InstancedMesh } from 'three';

// How close (in CSS pixels) the cursor must be to a hit's centre for the
// sub-pixel fallback in nearestOnScreen() to pick it.
const SCREEN_PICK_RADIUS_PX = 8;

/** A click on the 3D view: what was picked (if anything) and the modifier state that decides what the click means. */
export interface SelectionEvent {
  object: Object3D | null;
  /** Which instance was hit, when `object` is an InstancedMesh (e.g. an ATAR strip). */
  instanceId?: number;
  shiftKey: boolean;
}

export type SelectionCallback = (event: SelectionEvent) => void;

export interface HoverEvent {
  object: Object3D | null;
  /** Which instance was hit, when `object` is an InstancedMesh (e.g. an ATAR strip). */
  instanceId?: number;
  clientX: number;
  clientY: number;
}

export type HoverCallback = (event: HoverEvent) => void;

/**
 * Raycasting-based click picking and hover picking against a set of
 * candidate groups. Mirrors Phoenix's selection-manager.
 */
export class SelectionManager {
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private camera?: Camera;
  private renderer?: WebGLRenderer;
  private candidates: Object3D[] = [];
  private callbacks: SelectionCallback[] = [];
  private hoverCallbacks: HoverCallback[] = [];
  // Gates raycasting to at most once per animation frame - pointermove can
  // fire far more often than 60fps, and candidates can include 1000+ ATAR
  // hit meshes, so raycasting on every raw event would be wasteful.
  private hoverFramePending = false;
  // A drag (orbiting the camera) ends in a click event too; ignore clicks that moved further than this.
  private pointerDownAt: { x: number; y: number } | null = null;
  private readonly CLICK_MAX_DRAG_PX = 5;

  init(camera: Camera, renderer: WebGLRenderer, candidates: Object3D[]): void {
    this.camera = camera;
    this.renderer = renderer;
    this.candidates = candidates;
    renderer.domElement.addEventListener('pointerdown', (event) => (this.pointerDownAt = { x: event.clientX, y: event.clientY }));
    renderer.domElement.addEventListener('click', (event) => {
      const down = this.pointerDownAt;
      this.pointerDownAt = null;
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > this.CLICK_MAX_DRAG_PX) {
        return;
      }
      this.onMouseClick(event);
    });
    renderer.domElement.addEventListener('pointermove', (event) => this.onPointerMove(event));
    renderer.domElement.addEventListener('pointerleave', () => this.onPointerLeave());
  }

  onSelectionChange(callback: SelectionCallback): void {
    this.callbacks.push(callback);
  }

  onHover(callback: HoverCallback): void {
    this.hoverCallbacks.push(callback);
  }

  onMouseClick(event: MouseEvent): Object3D | null {
    const hit = this.raycastAt(event.clientX, event.clientY);
    const selection: SelectionEvent = { object: hit?.object ?? null, instanceId: hit?.instanceId, shiftKey: event.shiftKey };
    this.callbacks.forEach((callback) => callback(selection));
    return selection.object;
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.hoverFramePending) {
      return;
    }
    this.hoverFramePending = true;
    const { clientX, clientY } = event;
    requestAnimationFrame(() => {
      this.hoverFramePending = false;
      const hit = this.raycastAt(clientX, clientY);
      const event: HoverEvent = { object: hit?.object ?? null, instanceId: hit?.instanceId, clientX, clientY };
      this.hoverCallbacks.forEach((callback) => callback(event));
    });
  }

  private onPointerLeave(): void {
    this.hoverCallbacks.forEach((callback) => callback({ object: null, clientX: 0, clientY: 0 }));
  }

  /**
   * The rendered object whose centre projects closest to the cursor, within
   * SCREEN_PICK_RADIUS_PX. Instanced meshes are skipped: their per-instance
   * centres aren't the object's, and ATAR strips are long enough to ray-pick.
   */
  private nearestOnScreen(root: Object3D, clientX: number, clientY: number, rect: DOMRect): Intersection | null {
    const camera = this.camera!;
    let best: { object: Object3D; px: number; distance: number; point: Vector3 } | null = null;
    root.traverse((object) => {
      const geometry = (object as Partial<Mesh>).geometry;
      if (!geometry || object instanceof InstancedMesh || !isRendered(object)) {
        return;
      }
      if (!geometry.boundingSphere) {
        geometry.computeBoundingSphere();
      }
      const point = geometry.boundingSphere!.center.clone().applyMatrix4(object.matrixWorld);
      const ndc = point.clone().project(camera);
      if (ndc.z < -1 || ndc.z > 1) {
        return; // behind the camera or past the far plane
      }
      const px = Math.hypot(
        rect.left + ((ndc.x + 1) / 2) * rect.width - clientX,
        rect.top + ((1 - ndc.y) / 2) * rect.height - clientY,
      );
      if (px <= SCREEN_PICK_RADIUS_PX && (!best || px < best.px)) {
        best = { object, px, distance: point.distanceTo(camera.position), point };
      }
    });
    const found = best as { object: Object3D; distance: number; point: Vector3 } | null;
    return found ? { object: found.object, distance: found.distance, point: found.point } : null;
  }

  private raycastAt(clientX: number, clientY: number): Intersection | null {
    if (!this.camera || !this.renderer) {
      return null;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    // three's default 1-unit (1 mm) line threshold makes every thin truth
    // line and trajectory a fat pick target that swallows nearby hits.
    this.raycaster.params.Line = { threshold: 0.3 };
    // Candidates are in priority order: a hit in an earlier group wins even
    // if a later group's object is closer to the camera.
    for (const [i, candidate] of this.candidates.entries()) {
      const hit = this.raycaster.intersectObject(candidate, true).find((h) => isRendered(h.object));
      if (hit) {
        return hit;
      }
      // Tracker/ATAR hits are sub-millimetre tubes - often narrower than a
      // pixel at normal viewing distance, so an exact ray almost never
      // touches them. For the top-priority group (event data), fall back to
      // whatever is within a few pixels of the cursor on screen.
      if (i === 0) {
        const near = this.nearestOnScreen(candidate, clientX, clientY, rect);
        if (near) {
          return near;
        }
      }
    }
    return null;
  }
}

/**
 * three.js raycasting ignores visibility, so without this, hover/click
 * would pick hidden geometry (e.g. the default-hidden Cabling shell, or
 * ATAR layer volumes whose surfaces strip mode hides via material.visible).
 */
function isRendered(object: Object3D): boolean {
  const material = (object as Partial<Mesh>).material;
  if (material && !Array.isArray(material) && !material.visible) {
    return false;
  }
  for (let node: Object3D | null = object; node; node = node.parent) {
    if (!node.visible) {
      return false;
    }
  }
  return true;
}
