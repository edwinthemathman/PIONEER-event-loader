import {
  Group,
  Object3D,
  Mesh,
  CylinderGeometry,
  RingGeometry,
  MeshBasicMaterial,
  Color,
  DoubleSide,
} from 'three';

/** A single primitive shape in a declarative detector geometry description. */
export interface GeometryElement {
  type: 'cylinder' | 'ring';
  name: string;
  color?: string;
  opacity?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  /** cylinder */
  radiusTop?: number;
  radiusBottom?: number;
  height?: number;
  radialSegments?: number;
  openEnded?: boolean;
  /** ring */
  innerRadius?: number;
  outerRadius?: number;
}

/** Top-level declarative detector geometry description. */
export interface DetectorGeometryDescription {
  name: string;
  elements: GeometryElement[];
}

/**
 * Builds three.js geometry either from a small declarative JSON description
 * (primitives only — no GDML/GLTF/OBJ pipeline in this first pass, see
 * README "Simplifications") or from an already-built Object3D handed to it
 * directly by the app.
 *
 * NOTE: a real Phoenix import-manager also loads .gltf/.obj detector models
 * via three's GLTFLoader/OBJLoader. That's deliberately deferred here since
 * it requires bundling real detector CAD assets - this loader only builds
 * primitives from JSON so the demo has zero external model dependencies.
 */
export class ImportManager {
  loadGeometryFromJSON(description: DetectorGeometryDescription): Group {
    const group = new Group();
    group.name = description.name;

    for (const element of description.elements) {
      const mesh = this.buildElement(element);
      if (mesh) {
        group.add(mesh);
      }
    }

    return group;
  }

  importObject(object: Object3D): Group {
    const group = new Group();
    group.add(object);
    return group;
  }

  private buildElement(element: GeometryElement): Mesh | null {
    const material = new MeshBasicMaterial({
      color: new Color(element.color ?? '#ffffff'),
      opacity: element.opacity ?? 1,
      transparent: (element.opacity ?? 1) < 1,
      wireframe: false,
      side: DoubleSide,
    });

    let mesh: Mesh;

    if (element.type === 'cylinder') {
      const geometry = new CylinderGeometry(
        element.radiusTop ?? 100,
        element.radiusBottom ?? 100,
        element.height ?? 200,
        element.radialSegments ?? 32,
        1,
        element.openEnded ?? false,
      );
      mesh = new Mesh(geometry, material);
      // three.js cylinders default to the y-axis; rotate so the axis runs
      // along z (the beam axis) unless the description overrides rotation.
      mesh.rotation.x = Math.PI / 2;
    } else if (element.type === 'ring') {
      const geometry = new RingGeometry(
        element.innerRadius ?? 10,
        element.outerRadius ?? 100,
        element.radialSegments ?? 32,
      );
      mesh = new Mesh(geometry, material);
    } else {
      return null;
    }

    mesh.name = element.name;

    if (element.position) {
      mesh.position.set(...element.position);
    }
    if (element.rotation) {
      mesh.rotation.set(...element.rotation);
    }

    return mesh;
  }
}
