import { Raycaster, Vector2, Camera, Object3D, WebGLRenderer } from 'three';

export type SelectionCallback = (object: Object3D | null) => void;

export interface HoverEvent {
  object: Object3D | null;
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

  init(camera: Camera, renderer: WebGLRenderer, candidates: Object3D[]): void {
    this.camera = camera;
    this.renderer = renderer;
    this.candidates = candidates;
    renderer.domElement.addEventListener('click', (event) => this.onMouseClick(event));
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
    const selected = this.raycastAt(event.clientX, event.clientY);
    this.callbacks.forEach((callback) => callback(selected));
    return selected;
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.hoverFramePending) {
      return;
    }
    this.hoverFramePending = true;
    const { clientX, clientY } = event;
    requestAnimationFrame(() => {
      this.hoverFramePending = false;
      const object = this.raycastAt(clientX, clientY);
      this.hoverCallbacks.forEach((callback) => callback({ object, clientX, clientY }));
    });
  }

  private onPointerLeave(): void {
    this.hoverCallbacks.forEach((callback) => callback({ object: null, clientX: 0, clientY: 0 }));
  }

  private raycastAt(clientX: number, clientY: number): Object3D | null {
    if (!this.camera || !this.renderer) {
      return null;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const intersects = this.raycaster.intersectObjects(this.candidates, true);
    return intersects.length > 0 ? intersects[0].object : null;
  }
}
