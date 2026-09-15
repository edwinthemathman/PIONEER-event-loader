import { Group, Mesh, BoxGeometry, MeshBasicMaterial } from 'three';
import { ControlsManager } from '../src/managers/controls-manager';
import { EXCLUDE_FROM_CAMERA_FIT } from '../src/helpers/bounding-box';

describe('ControlsManager.fitToObject', () => {
  it('frames the scene at the small-scale objects\' distance, ignoring a flagged far-outlier group', () => {
    const manager = new ControlsManager(1);
    const scene = new Group();
    scene.add(new Mesh(new BoxGeometry(100, 100, 100), new MeshBasicMaterial()));

    const outlier = new Group();
    outlier.userData[EXCLUDE_FROM_CAMERA_FIT] = true;
    outlier.add(new Mesh(new BoxGeometry(10, 10, 10), new MeshBasicMaterial()).translateX(14600));
    scene.add(outlier);

    manager.fitToObject(scene);

    // 100-unit box -> radius 100 -> distance = 100 * 1.8 = 180; if the
    // outlier weren't excluded this would instead be ~14600 * 1.8.
    expect(manager.getCamera().position.length()).toBeLessThan(1000);
  });

  it('floors the fit distance to minDistance when the object is much smaller than its surroundings', () => {
    const manager = new ControlsManager(1);
    const tiny = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());

    // Without a floor: radius 1 -> distance = 1 * 1.8 = 1.8, which would put
    // the camera inside/against any real nearby geometry at normal detector
    // scale (e.g. a support structure spanning tens of units).
    manager.fitToObject(tiny, 1.8, 50);

    // Camera is positioned at (distance, distance*0.5, distance) around the
    // object's center (0,0,0 here) - the x/z components alone confirm the
    // floor won, not the object's own tiny size.
    expect(manager.getCamera().position.x).toBeCloseTo(50);
    expect(manager.getCamera().position.z).toBeCloseTo(50);
  });

  it('does not shrink the fit distance below the object\'s own size when minDistance is smaller', () => {
    const manager = new ControlsManager(1);
    const big = new Mesh(new BoxGeometry(100, 100, 100), new MeshBasicMaterial());

    manager.fitToObject(big, 1.8, 10);

    // 100-unit box -> radius 100 -> distance = 180, well above the 10-unit floor.
    expect(manager.getCamera().position.x).toBeCloseTo(180);
  });
});
