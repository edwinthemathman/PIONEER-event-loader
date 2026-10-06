import { WebGLRenderer, Scene, Camera, Vector2 } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// Tuned so only bright, emissive surfaces (lit calorimeter crystals) bloom,
// while the translucent detector shell and most hit markers stay crisp.
const BLOOM_STRENGTH = 0.7;
const BLOOM_RADIUS = 0.35;
const BLOOM_THRESHOLD = 0.62;

/**
 * Owns the WebGLRenderer: canvas creation, sizing to its container, and the
 * per-frame render call. Mirrors Phoenix's renderer-manager. Optionally
 * renders through a bloom post-processing chain (see setBloomEnabled()).
 */
export class RendererManager {
  private renderer?: WebGLRenderer;
  private composer?: EffectComposer;
  private renderPass?: RenderPass;
  private bloomPass?: UnrealBloomPass;
  private bloomEnabled = true;

  init(container: HTMLElement): void {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);
  }

  onResize(width: number, height: number): void {
    this.renderer?.setSize(width, height);
    this.composer?.setSize(width, height);
    this.bloomPass?.resolution.set(width, height);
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

  setBloomEnabled(enabled: boolean): void {
    this.bloomEnabled = enabled;
  }

  getBloomEnabled(): boolean {
    return this.bloomEnabled;
  }

  render(scene: Scene, camera: Camera): void {
    if (!this.renderer) {
      return;
    }
    if (!this.bloomEnabled) {
      this.renderer.render(scene, camera);
      return;
    }
    this.ensureComposer(scene, camera).render();
  }

  /** Built lazily on first bloom render, since the passes need the scene and camera. */
  private ensureComposer(scene: Scene, camera: Camera): EffectComposer {
    const renderer = this.renderer!;
    if (!this.composer) {
      const size = renderer.getSize(new Vector2());
      this.composer = new EffectComposer(renderer);
      this.renderPass = new RenderPass(scene, camera);
      this.bloomPass = new UnrealBloomPass(size.clone(), BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
      this.composer.addPass(this.renderPass);
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }
    this.renderPass!.scene = scene;
    this.renderPass!.camera = camera;
    return this.composer;
  }
}
