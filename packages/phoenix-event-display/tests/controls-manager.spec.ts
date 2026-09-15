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
});
