import { PerspectiveCamera, Vector3 } from 'three';
import { FreeCameraControls } from '../src/managers/free-camera-controls';

/**
 * FreeCameraControls is written for a real browser (document-level
 * pointerlockchange/mousemove/keydown listeners, canvas.requestPointerLock()),
 * and this suite runs under Jest's plain 'node' test environment (no DOM) -
 * so `document` and the DOM element are hand-built fakes that just record
 * the listeners each constructor call registers, letting tests invoke them
 * directly to simulate browser events.
 */
function createFakeEventTarget() {
  const listeners = new Map<string, (event: any) => void>();
  return {
    addEventListener: jest.fn((type: string, handler: (event: any) => void) => {
      listeners.set(type, handler);
    }),
    removeEventListener: jest.fn((type: string) => {
      listeners.delete(type);
    }),
    fire(type: string, event: any = {}) {
      listeners.get(type)?.(event);
    },
  };
}

describe('FreeCameraControls', () => {
  let fakeDocument: ReturnType<typeof createFakeEventTarget> & {
    pointerLockElement: unknown;
    exitPointerLock: jest.Mock;
  };
  let fakeDomElement: ReturnType<typeof createFakeEventTarget> & { requestPointerLock: jest.Mock };
  let camera: PerspectiveCamera;
  let nowSpy: jest.SpyInstance;
  let currentTime: number;

  beforeEach(() => {
    currentTime = 1000;
    nowSpy = jest.spyOn(performance, 'now').mockImplementation(() => currentTime);

    fakeDocument = Object.assign(createFakeEventTarget(), {
      pointerLockElement: null as unknown,
      exitPointerLock: jest.fn(),
    });
    (global as any).document = fakeDocument;

    fakeDomElement = Object.assign(createFakeEventTarget(), { requestPointerLock: jest.fn() });
    camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  });

  afterEach(() => {
    nowSpy.mockRestore();
    delete (global as any).document;
  });

  function lock(controls: FreeCameraControls): void {
    fakeDocument.pointerLockElement = fakeDomElement;
    fakeDocument.fire('pointerlockchange');
    expect(controls.isLocked()).toBe(true);
  }

  it('requests pointer lock on click', () => {
    new FreeCameraControls(camera, fakeDomElement as any);
    fakeDomElement.fire('click');
    expect(fakeDomElement.requestPointerLock).toHaveBeenCalled();
  });

  it('releases pointer lock on a second click instead of requesting it again', () => {
    const controls = new FreeCameraControls(camera, fakeDomElement as any);
    lock(controls);
    fakeDomElement.requestPointerLock.mockClear();

    fakeDomElement.fire('click');

    expect(fakeDocument.exitPointerLock).toHaveBeenCalled();
    expect(fakeDomElement.requestPointerLock).not.toHaveBeenCalled();
  });

  it('is not locked until pointerlockchange reports this element', () => {
    const controls = new FreeCameraControls(camera, fakeDomElement as any);
    expect(controls.isLocked()).toBe(false);
    fakeDocument.pointerLockElement = { some: 'other element' };
    fakeDocument.fire('pointerlockchange');
    expect(controls.isLocked()).toBe(false);
  });

  it('rotates the camera from mouse movement only while locked', () => {
    const controls = new FreeCameraControls(camera, fakeDomElement as any, { lookSensitivity: 0.01 });
    const initialDirection = camera.getWorldDirection(new Vector3()).clone();

    fakeDocument.fire('mousemove', { movementX: 100, movementY: 0 });
    expect(camera.getWorldDirection(new Vector3()).equals(initialDirection)).toBe(true);

    lock(controls);
    fakeDocument.fire('mousemove', { movementX: 100, movementY: 0 });
    expect(camera.getWorldDirection(new Vector3()).equals(initialDirection)).toBe(false);
  });

  it('clamps pitch so looking up/down cannot flip past vertical', () => {
    const controls = new FreeCameraControls(camera, fakeDomElement as any, { lookSensitivity: 10 });
    lock(controls);
    fakeDocument.fire('mousemove', { movementX: 0, movementY: -1000 });
    const direction = camera.getWorldDirection(new Vector3());
    expect(direction.y).toBeLessThan(1);
    expect(direction.y).toBeGreaterThan(0.9);
  });

  it('moves the camera along WASD while locked, scaled by elapsed time', () => {
    const controls = new FreeCameraControls(camera, fakeDomElement as any, { moveSpeed: 10 });
    lock(controls);
    camera.position.set(0, 0, 0);
    camera.lookAt(0, 0, -1);

    fakeDocument.fire('keydown', { code: 'KeyW' });
    currentTime += 50; // 0.05s at moveSpeed 10 -> 0.5 units forward (well under the 0.1s-per-frame clamp)
    controls.update();

    expect(camera.position.z).toBeCloseTo(-0.5, 5);
    expect(camera.position.x).toBeCloseTo(0, 5);
  });

  it('stops moving once the key is released', () => {
    const controls = new FreeCameraControls(camera, fakeDomElement as any, { moveSpeed: 10 });
    lock(controls);
    camera.position.set(0, 0, 0);
    camera.lookAt(0, 0, -1);

    fakeDocument.fire('keydown', { code: 'KeyW' });
    currentTime += 500;
    controls.update();
    fakeDocument.fire('keyup', { code: 'KeyW' });
    const afterFirstMove = camera.position.clone();

    currentTime += 500;
    controls.update();
    expect(camera.position.equals(afterFirstMove)).toBe(true);
  });

  it('does not move or rotate once disabled', () => {
    const controls = new FreeCameraControls(camera, fakeDomElement as any, { moveSpeed: 10 });
    lock(controls);
    controls.enabled = false;

    const initialPosition = camera.position.clone();
    fakeDocument.fire('keydown', { code: 'KeyW' });
    currentTime += 500;
    controls.update();
    fakeDocument.fire('mousemove', { movementX: 500, movementY: 0 });

    expect(camera.position.equals(initialPosition)).toBe(true);
  });

  it('dispose() removes its listeners and releases pointer lock', () => {
    const controls = new FreeCameraControls(camera, fakeDomElement as any);
    lock(controls);

    controls.dispose();

    expect(fakeDomElement.removeEventListener).toHaveBeenCalledWith('click', expect.any(Function));
    expect(fakeDocument.removeEventListener).toHaveBeenCalledWith('mousemove', expect.any(Function));
    expect(fakeDocument.removeEventListener).toHaveBeenCalledWith('keydown', expect.any(Function));
    expect(fakeDocument.removeEventListener).toHaveBeenCalledWith('keyup', expect.any(Function));
    expect(fakeDocument.exitPointerLock).toHaveBeenCalled();
  });
});
