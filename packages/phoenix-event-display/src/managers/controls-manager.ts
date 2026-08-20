import { Box3, Object3D, PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DEFAULT_CAMERA } from '../helpers/constants';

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

  /**
   * Repositions the camera to frame the given object, so switching between
   * geometries at very different physical scales (e.g. a ~600-unit
   * procedural detector vs. a real ~75-unit ROOT detector geometry) still
   * looks reasonable instead of leaving the camera at a fixed distance
   * tuned for whichever geometry loaded first.
   */
  fitToObject(object: Object3D, paddingFactor = 1.8): void {
    const box = new Box3().setFromObject(object);
    if (box.isEmpty()) {
      return;
    }

    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    const radius = Math.max(size.x, size.y, size.z) || 1;
    const distance = radius * paddingFactor;

    this.camera.near = Math.max(distance / 1000, 0.01);
    this.camera.far = distance * 100;
    this.camera.updateProjectionMatrix();

    this.camera.position.set(center.x + distance, center.y + distance * 0.5, center.z + distance);
    this.camera.lookAt(center);

    if (this.controls) {
      this.controls.target.copy(center);
      this.controls.update();
    }
  }
}
