import { Box3, Group, Mesh, BoxGeometry, MeshBasicMaterial, Vector3 } from 'three';
import { EXCLUDE_FROM_CAMERA_FIT, expandBoxExcludingFlagged } from '../src/helpers/bounding-box';

function makeCube(size: number, position: [number, number, number]): Mesh {
  const mesh = new Mesh(new BoxGeometry(size, size, size), new MeshBasicMaterial());
  mesh.position.set(...position);
  return mesh;
}

describe('expandBoxExcludingFlagged', () => {
  it('includes an ordinary (unflagged) subtree', () => {
    const root = new Group();
    root.add(makeCube(10, [0, 0, 0]));
    const box = new Box3();
    expandBoxExcludingFlagged(box, root);
    expect(box.isEmpty()).toBe(false);
    expect(box.getSize(new Vector3()).length()).toBeGreaterThan(0);
  });

  it('excludes a subtree flagged with EXCLUDE_FROM_CAMERA_FIT, even when it is far outside the rest of the scene', () => {
    const root = new Group();
    root.add(makeCube(10, [0, 0, 0])); // small, near-origin "tracker-like" object

    const outlier = new Group();
    outlier.userData[EXCLUDE_FROM_CAMERA_FIT] = true;
    outlier.add(makeCube(10, [14600, 0, 0])); // "calo-like" far outlier
    root.add(outlier);

    const box = new Box3();
    expandBoxExcludingFlagged(box, root);

    expect(box.max.x).toBeLessThan(100); // would be ~14605 if the outlier weren't excluded
  });

  it('returns an empty box when every subtree is flagged', () => {
    const root = new Group();
    const outlier = new Group();
    outlier.userData[EXCLUDE_FROM_CAMERA_FIT] = true;
    outlier.add(makeCube(10, [5, 5, 5]));
    root.add(outlier);

    const box = new Box3();
    expandBoxExcludingFlagged(box, root);
    expect(box.isEmpty()).toBe(true);
  });

  it('honors the flag at an arbitrary depth, not just at the traversal root or its direct children', () => {
    const root = new Group();
    const level1 = new Group();
    const level2 = new Group();
    level2.userData[EXCLUDE_FROM_CAMERA_FIT] = true;
    level2.add(makeCube(10, [9999, 0, 0]));
    level1.add(level2);
    root.add(level1);
    root.add(makeCube(10, [0, 0, 0]));

    const box = new Box3();
    expandBoxExcludingFlagged(box, root);
    expect(box.max.x).toBeLessThan(100);
  });
});
