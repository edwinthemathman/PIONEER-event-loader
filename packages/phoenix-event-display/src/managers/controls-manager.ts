import { Box3, Object3D, PerspectiveCamera, Vector3 } from 'three';
import { FreeCameraControls } from './free-camera-controls';
import { DEFAULT_CAMERA } from '../helpers/constants';
import { expandBoxExcludingFlagged } from '../helpers/bounding-box';

/**
 * Owns the camera and its controls. Uses a sandbox-game-style freecam
 * (FreeCameraControls) rather than an orbit camera: click-to-look-around +
 * WASD-to-fly, so any part of a large detector can be inspected up close
 * instead of being locked to a fixed pivot's orbit radius.
 */
export class ControlsManager {
  private readonly camera: PerspectiveCamera;
  private controls?: FreeCameraControls;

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
    this.controls = new FreeCameraControls(this.camera, domElement);
  }

  getCamera(): PerspectiveCamera {
    return this.camera;
  }

  update(): void {
    this.controls?.update();
  }

  onResize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  getMoveSpeed(): number {
    return this.controls?.moveSpeed ?? 300;
  }

  setMoveSpeed(speed: number): void {
    if (this.controls) {
      this.controls.moveSpeed = speed;
    }
  }

  /** Whether a plain click grabs the mouse for look-around. Off while picking, so a click picks instead. */
  setClickToLook(enabled: boolean): void {
    if (this.controls) {
      this.controls.clickToLook = enabled;
    }
    if (!enabled && typeof document !== 'undefined' && document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  resetCamera(): void {
    const [x, y, z] = DEFAULT_CAMERA.position;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0, 0);
  }

  /**
   * Repositions the camera to frame the given object, so switching between
   * geometries at very different physical scales (e.g. a ~600-unit
   * procedural detector vs. a real ~75-unit ROOT detector geometry) still
   * looks reasonable instead of leaving the camera at a fixed distance
   * tuned for whichever geometry loaded first. Also rescales the freecam's
   * fly speed to match, so flying feels reasonable at either scale.
   *
   * Any subtree tagged with `EXCLUDE_FROM_CAMERA_FIT` in its `userData`
   * (see helpers/bounding-box.ts) — e.g. RntupleEventLoader's calo-shower
   * collection, whose real coordinates can be ~100x larger than the
   * tracker/atar/geometry scale — is excluded from this box, so a single
   * far-flung outlier hit doesn't blow up the framing and fly the camera
   * out until everything else shrinks to invisibility.
   *
   * `minDistance` guards the opposite scale problem: fitting to something
   * much *smaller* than its surroundings (e.g. one event's sparse ATAR hit
   * data, sub-mm across, sitting inside a detector spanning tens of units)
   * would otherwise put the camera inside or immediately against unrelated
   * nearby geometry, filling the view with a single clipped-through face
   * instead of the intended close-up. Callers focusing on a small sub-part
   * should pass a floor derived from the whole scene's scale.
   */
  fitToObject(object: Object3D, paddingFactor = 1.8, minDistance = 0): void {
    const box = new Box3();
    expandBoxExcludingFlagged(box, object);
    this.fitToBox(box, paddingFactor, minDistance);
  }

  /** Frames a box the caller already measured (a magnified view unions several named parts). */
  fitToBox(box: Box3, paddingFactor = 1.8, minDistance = 0): void {
    if (box.isEmpty()) {
      return;
    }

    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    const radius = Math.max(size.x, size.y, size.z) || 1;
    const distance = Math.max(radius * paddingFactor, minDistance);

    // Set near/far planes to minimize z-fighting at small scales. The ratio
    // between far and near should be as small as practical while still showing
    // the full scene; a ratio > 10000 causes precision loss and z-fighting.
    // Use a tight ratio (10:1) that scales with distance, keeping near small
    // for close inspection and far large enough for the whole scene.
    this.camera.near = Math.max(distance / 100, 0.001);
    this.camera.far = Math.max(distance * 10, 10);
    this.camera.updateProjectionMatrix();

    this.camera.position.set(center.x + distance, center.y + distance * 0.5, center.z + distance);
    this.camera.lookAt(center);

    if (this.controls) {
      this.controls.moveSpeed = radius * 0.6;
    }
  }
}
