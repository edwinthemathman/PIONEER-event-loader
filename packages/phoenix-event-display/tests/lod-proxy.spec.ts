import { Box3, Vector3, Group } from 'three';
import { buildAtarProxy } from '../src/loaders/objects/lod-proxy';

describe('lod-proxy', () => {
  describe('buildAtarProxy', () => {
    it('creates a proxy group with correct name', () => {
      const box = new Box3(new Vector3(-100, -100, -100), new Vector3(100, 100, 100));
      const proxy = buildAtarProxy(box);

      expect(proxy.name).toBe('AtarProxy');
      expect(proxy instanceof Group).toBe(true);
    });

    it('creates a box mesh with dimensions matching the input bounding box', () => {
      const box = new Box3(new Vector3(-50, -75, -100), new Vector3(50, 75, 100));
      const proxy = buildAtarProxy(box);

      const mesh = proxy.children[0];
      expect(mesh.name).toBe('AtarProxyBox');

      // Check that the mesh is positioned at the box center
      const boxCenter = box.getCenter(new Vector3());
      expect(mesh.position.distanceTo(boxCenter)).toBeLessThan(0.01);

      // Verify bounding box dimensions match
      const size = box.getSize(new Vector3());
      const meshBox = new Box3().setFromObject(mesh);
      const meshSize = meshBox.getSize(new Vector3());

      expect(Math.abs(meshSize.x - size.x)).toBeLessThan(0.01);
      expect(Math.abs(meshSize.y - size.y)).toBeLessThan(0.01);
      expect(Math.abs(meshSize.z - size.z)).toBeLessThan(0.01);
    });

    it('creates a semi-transparent material', () => {
      const box = new Box3(new Vector3(-100, -100, -100), new Vector3(100, 100, 100));
      const proxy = buildAtarProxy(box);

      const mesh = proxy.children[0];
      expect((mesh as any).material.transparent).toBe(true);
      expect((mesh as any).material.opacity).toBe(0.25);
    });
  });
});
