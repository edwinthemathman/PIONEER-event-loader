import { Camera, Euler, Vector3 } from 'three';

export interface FreeCameraControlsOptions {
  /** Units per second the camera flies at. Scaled to scene size by ControlsManager.fitToObject(). */
  moveSpeed?: number;
  /** Radians of yaw/pitch per pixel of mouse movement while pointer-locked. */
  lookSensitivity?: number;
}

const PITCH_LIMIT = Math.PI / 2 - 0.01;
// requestAnimationFrame can report a huge delta after the tab was
// backgrounded or the browser paused rendering; clamp so the camera can't
// suddenly fly a huge distance in one frame when it resumes.
const MAX_DELTA_SECONDS = 0.1;

/**
 * A sandbox-game-style freecam: click the canvas to pointer-lock and look
 * around (mouse movement maps directly to yaw/pitch around the camera's own
 * position, not a fixed orbit target), WASD + Space/Shift to fly through
 * the scene. Replaces OrbitControls, which always rotated around one fixed
 * pivot regardless of where the camera was - not useful for inspecting one
 * part of a large detector up close.
 */
export class FreeCameraControls {
  enabled = true;
  /** When false a plain click does not grab or release the mouse (used while picking). */
  clickToLook = true;
  moveSpeed: number;
  private readonly lookSensitivity: number;
  private readonly camera: Camera;
  private readonly domElement: HTMLElement;
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly keysDown = new Set<string>();
  private locked = false;
  private lastUpdateTime = performance.now();

  // Click toggles: locks on the first click, releases on the next one -
  // Esc still works too (the browser handles that natively), but a second
  // click is the primary way to stop looking around without reaching for
  // the keyboard, matching how most sandbox-game freecams behave.
  private readonly onClick = (event: MouseEvent): void => {
    // Shift+click is reserved for picking (following a particle - see
    // EventDisplay.onSelect()), so it must not grab or release the pointer.
    if (event.shiftKey || !this.clickToLook) {
      return;
    }
    if (this.locked) {
      document.exitPointerLock();
      return;
    }
    // requestPointerLock() rejects (as an unhandled promise rejection, if
    // not caught) when called too soon after a previous exit - Chrome
    // enforces a short cooldown after releasing lock to prevent lock-spam
    // abuse - or if the browser otherwise denies the request. Either way
    // that's a normal, retryable outcome (the next click tries again), not
    // an error worth surfacing.
    this.domElement.requestPointerLock()?.catch(() => {});
  };

  private readonly onPointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.domElement;
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.locked || !this.enabled) {
      return;
    }
    // Re-derive the current look direction from the camera's actual
    // orientation each time (rather than caching it) so external camera
    // moves - resetCamera()/fitToObject() calling camera.lookAt() - are
    // picked up automatically with no extra sync step.
    this.euler.setFromQuaternion(this.camera.quaternion);
    this.euler.y -= event.movementX * this.lookSensitivity;
    this.euler.x -= event.movementY * this.lookSensitivity;
    this.euler.x = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.euler.x));
    this.camera.quaternion.setFromEuler(this.euler);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    this.keysDown.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.code);
  };

  constructor(camera: Camera, domElement: HTMLElement, options: FreeCameraControlsOptions = {}) {
    this.camera = camera;
    this.domElement = domElement;
    this.moveSpeed = options.moveSpeed ?? 200;
    this.lookSensitivity = options.lookSensitivity ?? 0.0022;

    domElement.addEventListener('click', this.onClick);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
  }

  /** Whether the pointer is currently locked to the canvas (i.e. mouse-look is active). */
  isLocked(): boolean {
    return this.locked;
  }

  /** Advances camera position from any WASD/Space/Shift keys currently held. Call once per animation frame. */
  update(): void {
    const now = performance.now();
    const delta = Math.min((now - this.lastUpdateTime) / 1000, MAX_DELTA_SECONDS);
    this.lastUpdateTime = now;

    if (!this.enabled || !this.locked || this.keysDown.size === 0) {
      return;
    }

    const forward = new Vector3();
    this.camera.getWorldDirection(forward);
    const right = new Vector3().crossVectors(forward, this.camera.up).normalize();

    const move = new Vector3();
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) move.add(forward);
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) move.sub(forward);
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) move.add(right);
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) move.sub(right);
    if (this.keysDown.has('Space')) move.add(this.camera.up);
    if (this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight')) move.sub(this.camera.up);

    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(this.moveSpeed * delta);
      this.camera.position.add(move);
    }
  }

  /** Removes all document/window-level listeners this instance registered. */
  dispose(): void {
    this.domElement.removeEventListener('click', this.onClick);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('keyup', this.onKeyUp);
    if (this.locked) {
      document.exitPointerLock();
    }
  }
}
