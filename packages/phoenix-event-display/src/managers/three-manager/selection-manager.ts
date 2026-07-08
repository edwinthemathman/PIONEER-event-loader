import { Raycaster, Vector2, Camera, Object3D, WebGLRenderer } from 'three';

export type SelectionCallback = (object: Object3D | null) => void;

/**
 * Raycasting-based click picking against a set of candidate groups.
 * Mirrors Phoenix's selection-manager.
 */
export class SelectionManager {
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private camera?: Camera;
  private renderer?: WebGLRenderer;
  private candidates: Object3D[] = [];
  private callbacks: SelectionCallback[] = [];

  init(camera: Camera, renderer: WebGLRenderer, candidates: Object3D[]): void {
    this.camera = camera;
    this.renderer = renderer;
    this.candidates = candidates;
    renderer.domElement.addEventListener('click', (event) => this.onMouseClick(event));
  }

  onSelectionChange(callback: SelectionCallback): void {
    this.callbacks.push(callback);
  }

  onMouseClick(event: MouseEvent): Object3D | null {
    if (!this.camera || !this.renderer) {
      return null;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const intersects = this.raycaster.intersectObjects(this.candidates, true);
    const selected = intersects.length > 0 ? intersects[0].object : null;

    this.callbacks.forEach((callback) => callback(selected));
    return selected;
  }
}
