import { Group, Box3, BoxGeometry, MeshBasicMaterial, Mesh, Vector3 } from 'three';

/**
 * Builds a simplified proxy representation of the ATAR geometry for use at
 * large camera distances. Instead of rendering the full detailed geometry,
 * shows a semi-transparent box.
 */
export function buildAtarProxy(box: Box3): Group {
  const proxy = new Group();
  proxy.name = 'AtarProxy';

  // Semi-transparent box matching the detailed geometry's bounding box
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());

  const geometry = new BoxGeometry(size.x, size.y, size.z);
  const material = new MeshBasicMaterial({
    transparent: true,
    opacity: 0.25,
    color: 0x888888,
    wireframe: false,
  });
  const mesh = new Mesh(geometry, material);
  mesh.position.copy(center);
  mesh.name = 'AtarProxyBox';
  proxy.add(mesh);

  return proxy;
}
