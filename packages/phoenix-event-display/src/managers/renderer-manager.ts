import { WebGLRenderer, Scene, Camera } from 'three';

/**
 * Owns the WebGLRenderer: canvas creation, sizing to its container, and the
 * per-frame render call. Mirrors Phoenix's renderer-manager.
 */
export class RendererManager {
  private renderer?: WebGLRenderer;
  private container?: HTMLElement;

  init(container: HTMLElement): void {
    this.container = container;

    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);

    window.addEventListener('resize', () => {
      this.onResize(this.container!.clientWidth, this.container!.clientHeight);
    });
  }

  onResize(width: number, height: number): void {
    this.renderer?.setSize(width, height);
  }

  getDomElement(): HTMLCanvasElement {
    if (!this.renderer) {
      throw new Error('RendererManager.init() must be called before getDomElement()');
    }
    return this.renderer.domElement;
  }

  getRenderer(): WebGLRenderer {
    if (!this.renderer) {
      throw new Error('RendererManager.init() must be called before getRenderer()');
    }
    return this.renderer;
  }

  render(scene: Scene, camera: Camera): void {
    this.renderer?.render(scene, camera);
  }
}
