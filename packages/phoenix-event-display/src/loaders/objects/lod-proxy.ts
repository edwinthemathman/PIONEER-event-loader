import { Group, Box3, BoxGeometry, MeshBasicMaterial, Mesh, Vector3, ArrowHelper, Color } from 'three';

/**
 * Builds a simplified proxy representation of the ATAR geometry for use at
 * large camera distances. Instead of rendering the full detailed geometry,
 * shows a semi-transparent box with arrows indicating particle flow direction.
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

/**
 * Represents an incoming or outgoing particle direction in the proxy view.
 */
export interface ParticleDirection {
  position: Vector3;
  direction: Vector3;
  color: Color;
  label: string;
}

/**
 * Adds directional arrow helpers to the proxy group to show incoming/outgoing
 * particle paths. Arrows are added as children and replace any previous arrows.
 */
export function updateProxyArrows(proxy: Group, directions: ParticleDirection[]): void {
  // Remove old arrows
  proxy.children = proxy.children.filter((child) => child.name !== 'AtarProxyArrow');

  // Add new arrows
  for (const dir of directions) {
    const arrowLength = 50;
    const arrowHelper = new ArrowHelper(
      dir.direction.clone().normalize(),
      dir.position,
      arrowLength,
      dir.color,
      arrowLength * 0.3,
      arrowLength * 0.2,
    );
    arrowHelper.name = 'AtarProxyArrow';
    arrowHelper.userData['label'] = dir.label;
    proxy.add(arrowHelper);
  }
}
