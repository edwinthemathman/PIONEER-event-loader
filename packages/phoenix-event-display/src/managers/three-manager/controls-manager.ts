import { PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DEFAULT_CAMERA } from '../../helpers/constants';

/**
 * Owns the camera and its OrbitControls. Mirrors Phoenix's controls-manager.
 */
export class ControlsManager {
  private readonly camera: PerspectiveCamera;
  private controls?: OrbitControls;

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(
      DEFAULT_CAMERA.fov,
      aspect,
      DEFAULT_CAMERA.near,
      DEFAULT_CAMERA.far,
    );
    this.resetCamera();
  }

  init(domElement: HTMLElement): void {
    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
  }

  getCamera(): PerspectiveCamera {
    return this.camera;
  }

  getControls(): OrbitControls | undefined {
    return this.controls;
  }

  update(): void {
    this.controls?.update();
  }

  onResize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  resetCamera(): void {
    const [x, y, z] = DEFAULT_CAMERA.position;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0, 0);
    this.controls?.target.set(0, 0, 0);
    this.controls?.update();
  }
}
