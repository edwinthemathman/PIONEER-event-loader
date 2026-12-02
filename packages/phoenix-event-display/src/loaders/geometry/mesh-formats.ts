import { BufferGeometry, DoubleSide, Group, Mesh, MeshLambertMaterial, Object3D } from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Plain mesh files - CAD exports and the polyhedron tilings PIONEER's
 * calorimeter builder starts from (geometry/examples/lyso_crystal_files/*.obj).
 * They carry no volume names or materials the display understands, so they
 * are added as one extra, toggleable group named after the file, without the
 * PIONEER renames applied to TGeo geometry.
 */
export type MeshFormat = 'obj' | 'stl' | 'ply' | 'gltf' | 'glb';

export const MESH_FORMATS: readonly MeshFormat[] = ['obj', 'stl', 'ply', 'gltf', 'glb'];

const MATERIAL = (): MeshLambertMaterial => new MeshLambertMaterial({ color: 0x9aa7b8, transparent: true, opacity: 0.6, side: DoubleSide });

function meshFrom(geometry: BufferGeometry, name: string): Mesh {
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const mesh = new Mesh(geometry, MATERIAL());
  mesh.name = name;
  return mesh;
}

/**
 * Parses a mesh file into a Group scaled to millimetres.
 *
 * @param data file contents (text for .obj/.gltf, bytes for the rest; either is accepted)
 * @param unitToMm size of one file unit in mm (CAD exports are usually mm; PIONEER's .obj tilings are unit-radius)
 */
export async function parseMeshFile(data: ArrayBuffer | string, format: MeshFormat, name: string, unitToMm = 1): Promise<Group> {
  const text = (): string => (typeof data === 'string' ? data : new TextDecoder().decode(data));
  const bytes = (): ArrayBuffer => (typeof data === 'string' ? (new TextEncoder().encode(data).buffer as ArrayBuffer) : data);
  let content: Object3D;
  switch (format) {
    case 'obj':
      content = new OBJLoader().parse(text());
      content.traverse((node) => {
        if (node instanceof Mesh) node.material = MATERIAL();
      });
      break;
    case 'stl':
      content = meshFrom(new STLLoader().parse(bytes()), name);
      break;
    case 'ply':
      content = meshFrom(new PLYLoader().parse(bytes()), name);
      break;
    case 'gltf':
    case 'glb': {
      const gltf = await new GLTFLoader().parseAsync(format === 'gltf' ? text() : bytes(), '');
      content = gltf.scene;
      break;
    }
  }
  const group = new Group();
  group.name = name;
  content.scale.multiplyScalar(unitToMm);
  group.add(content);
  return group;
}
