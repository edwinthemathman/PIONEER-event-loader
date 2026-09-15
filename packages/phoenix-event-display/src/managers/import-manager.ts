import {
  Group,
  Object3D,
  Mesh,
  CylinderGeometry,
  RingGeometry,
  MeshBasicMaterial,
  MeshLambertMaterial,
  BufferGeometry,
  Float32BufferAttribute,
  Color,
  DoubleSide,
  Box3,
} from 'three';
// Same reasoning as loaders/jsroot-event-loader.ts: import from jsroot's
// dedicated subpaths (not the 'jsroot' barrel, which pulls in a jsdom
// dependency that breaks browser bundling) and suppress the missing-types
// error jsroot's package.json doesn't publish for these subpaths.
// @ts-ignore - see comment above
import { openFile } from 'jsroot/io';
// @ts-ignore - see comment above
import { build as buildRootGeometry } from 'jsroot/geom';
import { buildAtarProxy } from '../loaders/objects/lod-proxy';
import { expandBoxExcludingFlagged } from '../helpers/bounding-box';

/**
 * Structural shape of the Object3D tree jsroot's `build()` returns -
 * instances of jsroot's own vendored three.js classes, not the npm 'three'
 * package (see ImportManager.cloneIntoOwnThree()). Only the fields we
 * actually read are declared.
 */
interface JsRootObject3D {
  name: string;
  isMesh?: boolean;
  children: JsRootObject3D[];
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
  scale: { x: number; y: number; z: number };
  geometry?: {
    attributes: Record<string, { array: ArrayLike<number>; itemSize: number }>;
    index?: { array: ArrayLike<number> };
  };
  material?: JsRootMaterial | JsRootMaterial[];
}

interface JsRootMaterial {
  color: { r: number; g: number; b: number };
  opacity: number;
  transparent: boolean;
}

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

  /**
   * Loads real detector geometry from a ROOT file's TGeoManager object,
   * via jsroot's `openFile`/`build()` - the same machinery ROOT's own web
   * geometry viewer uses, which converts the full TGeoNode/TGeoShape tree
   * (volumes, shapes, transforms) directly into a three.js Object3D. This
   * is a genuine ROOT geometry (e.g. a detector CAD-like description),
   * distinct from the small declarative JSON primitives
   * loadGeometryFromJSON() builds.
   *
   * @param source a URL, browser File, or in-memory ArrayBuffer for the .root file
   * @param objectName name of the TGeoManager key to read; defaults to the
   *   first TGeoManager object found in the file
   */
  async loadGeometryFromRoot(source: string | File | ArrayBuffer, objectName?: string): Promise<Group> {
    // Parse the ROOT binary format. We don't get real objects back yet -
    // just a directory listing (fKeys) of everything stored in the file,
    // each entry naming an object and its ROOT class.
    const file = await openFile(source as string);
    // Find the key for the geometry we want: either the exact name the
    // caller asked for, or - the common case - just the first TGeoManager
    // in the file, since files usually only have one.
    const key = objectName
      ? file.fKeys.find((k: { fName: string }) => k.fName === objectName)
      : file.fKeys.find((k: { fClassName: string }) => k.fClassName === 'TGeoManager');

    if (!key) {
      throw new Error(
        objectName
          ? `No TGeoManager object named "${objectName}" found in ROOT file`
          : 'No TGeoManager object found in ROOT file',
      );
    }

    // Now actually deserialize it. ROOT lets multiple versions ("cycles")
    // of an object share a name, so reads are addressed as "name;cycle",
    // not just the bare name.
    const geoManager = await file.readObject(`${key.fName};${key.fCycle}`);
    // Hand the TGeoManager to jsroot's own geometry builder, which walks
    // ROOT's volume/shape tree and produces a renderable 3D object graph.
    // numfaces caps how finely curved shapes get tessellated, so a large
    // detector doesn't produce more triangles than the browser can handle.
    const jsrootObject3d = buildRootGeometry(geoManager, { numfaces: 200000 });

    // jsroot's output can't be used as-is - see cloneIntoOwnThree() below
    // for why - so rebuild it using our own three.js classes before
    // handing it back.
    const group = new Group();
    const cloned = this.cloneIntoOwnThree(jsrootObject3d);
    group.add(cloned);

    // Wrap ATAR geometry for LOD rendering: find the detailed ATAR container,
    // rename it to 'AtarDetailed', compute its bounding box, and create a
    // sibling 'AtarProxy' for use at large camera distances.
    //
    // Real geometry names carry a Geant4 volume-ID suffix (confirmed
    // against default-lyso.root: "atar_container_box_666", not the bare
    // "atar_container_box" originally assumed - same suffixing convention
    // seen on crystal meshes, see crystal-matcher.ts), so this matches by
    // prefix rather than exact name.
    const atarDetailed = this.findObjectByNamePrefix(cloned, 'atar_container_box');
    if (atarDetailed) {
      const atarDetailedParent = atarDetailed.parent;
      atarDetailed.name = 'AtarDetailed';

      // Compute bounding box for the detailed geometry
      const box = new Box3();
      expandBoxExcludingFlagged(box, atarDetailed);

      // Create proxy sibling
      const atarProxy = buildAtarProxy(box);

      // Add proxy as a sibling to the detailed geometry (if there's a parent,
      // add to parent; otherwise add to the group)
      if (atarDetailedParent) {
        atarDetailedParent.add(atarProxy);
      } else {
        cloned.add(atarProxy);
      }

      // Cache the bounding box and center on the EventDisplay for LOD updates
      atarProxy.userData['atarBox'] = box;
    }

    // Expose PIONEER's large support/enclosure structures as their own
    // toggleable groups, separate from the single all-or-nothing top-level
    // geometry toggle. Confirmed live against real geometry: these sit
    // close around the ATAR and, being much larger (tens of units vs. the
    // ATAR's sub-unit scale), visually dominate and occlude it and the
    // calorimeter crystals from most camera angles - hiding just these
    // (rather than the entire detector) is what actually lets a user see
    // the ATAR/crystals/tracker sensors underneath.
    const trackerSupport = this.findObjectByNamePrefix(cloned, 'tracker_support');
    if (trackerSupport) {
      trackerSupport.name = 'TrackerSupport';
    }
    // The 9 halo-monitor installation rings ("Installation00_volume_600000"
    // .. "Installation08_volume_600008") share one toggleable identity -
    // SceneManager.setGeometryVisibility() toggles every object with a
    // given name, not just the first, so renaming all 9 to the same name
    // is enough to show/hide them together as one group.
    this.renameAllMatching(cloned, /^Installation\d+_volume_\d+$/, 'HaloInstallation');
    // Cable/conduit routing ("ins_out_14_459", "cond_out_14_559", etc. -
    // insulation/conductor, ~120 meshes total). The "_out" pair sits in a
    // dense shell around the whole inner detector (~19 units each, ~21
    // units from the origin) and was confirmed live to be what actually
    // renders as an undifferentiated gray "sphere" occluding the ATAR,
    // tracker, and calorimeter crystals - not tracker_support or the halo
    // installations, which turned out not to be the culprit despite being
    // similarly large. Unlike TrackerSupport/HaloInstallation, this starts
    // hidden by default (pure engineering clutter, no physics meaning,
    // always blocks every interesting component from outside) - set here,
    // not just in the app layer's checkbox state, so the two stay in sync
    // instead of the checkbox showing unchecked while cabling still renders.
    this.renameAllMatching(cloned, /^(ins_out|cond_out|ins|cond)_\d+_\d+$/, 'Cabling');
    cloned.traverse((node) => {
      if (node.name === 'Cabling') {
        node.visible = false;
      }
    });

    // Expose tracker sensor layers and the calorimeter crystal shell as
    // independent toggles, not clutter. Both are core physics components and
    // default visible. Apply a distinct visual treatment (slightly muted,
    // higher transparency, faint blue/cyan tint) so they read as detector
    // infrastructure distinct from event data particles (yellow/blue/red
    // spheres for physics tracks). Identified via geometry survey to be
    // "tracker_layer_sph/cyl" (82 spherical/cylindrical sensor layers at
    // ~4-20 units from the target) and "crystal" (311-element LYSO shell
    // at ~25 units radius) - confirmed live as the detector's structurally
    // necessary hermetic parts, not occluding "clutter" but core design.
    this.renameAllMatching(cloned, /^tracker_layer_(sph|cyl)_/, 'TrackerLayers');
    this.renameAllMatching(cloned, /^crystal_\d+_\d+$/, 'CrystalShell');
    // Apply distinct material treatment to both groups, so they visually
    // read as detector infrastructure rather than event data.
    cloned.traverse((node) => {
      if ((node.name === 'TrackerLayers' || node.name === 'CrystalShell') && node instanceof Mesh) {
        const m = node.material;
        if (m instanceof MeshLambertMaterial) {
          m.color.setHex(0x4488cc); // Faint blue-cyan tint
          m.opacity = 0.3;
          m.transparent = true;
        }
      }
    });

    return group;
  }

  /**
   * jsroot does not use the npm 'three' package - it vendors its own full
   * copy of three.js source as a file inside its own package (confirmed:
   * `node_modules/jsroot/modules/three.mjs`, a different revision than
   * ours). Mixing its Object3D/Mesh instances directly into our own
   * THREE.Scene crashes the renderer (`instanceof` and internal method
   * checks fail across the two separate class hierarchies - e.g.
   * `matrixWorld.determinantAffine is not a function`). This walks
   * jsroot's output tree and rebuilds an equivalent tree using our own
   * three.js classes, copying only plain data (geometry attribute arrays,
   * material color/opacity, local transform) across the boundary.
   */
  private cloneIntoOwnThree(node: JsRootObject3D): Object3D {
    let result: Object3D;

    // Leaf nodes that actually carry geometry/material become a real Mesh;
    // everything else is just a transform node grouping children together
    // (e.g. a detector "volume" with no shape of its own), so it becomes a
    // plain Group.
    if (node.isMesh && node.geometry && node.material) {
      // Copy only the raw numeric buffers (vertex positions, normals,
      // triangle index) across the boundary - never the BufferGeometry
      // object itself, since that's also a jsroot-flavored instance we
      // can't reuse.
      const geometry = new BufferGeometry();
      const position = node.geometry.attributes['position'];
      geometry.setAttribute('position', new Float32BufferAttribute(position.array, position.itemSize));
      const normal = node.geometry.attributes['normal'];
      if (normal) {
        geometry.setAttribute('normal', new Float32BufferAttribute(normal.array, normal.itemSize));
      }
      if (node.geometry.index) {
        geometry.setIndex(Array.from(node.geometry.index.array));
      }

      // jsroot allows an array of materials for multi-material meshes, but
      // detector shapes only ever use one, so just take the first.
      const sourceMaterial = Array.isArray(node.material) ? node.material[0] : node.material;
      const material = new MeshLambertMaterial({
        color: new Color(sourceMaterial.color.r, sourceMaterial.color.g, sourceMaterial.color.b),
        opacity: sourceMaterial.opacity,
        transparent: sourceMaterial.transparent,
        side: DoubleSide,
      });

      result = new Mesh(geometry, material);
    } else {
      result = new Group();
    }

    // Whether this became a Mesh or a bare Group, it still needs its own
    // local transform copied over so the shape ends up in the right place
    // relative to its parent.
    result.name = node.name;
    result.position.set(node.position.x, node.position.y, node.position.z);
    result.quaternion.set(node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w);
    result.scale.set(node.scale.x, node.scale.y, node.scale.z);

    // Recurse so the whole subtree gets rebuilt in our three.js, not just
    // this one node.
    for (const child of node.children) {
      result.add(this.cloneIntoOwnThree(child));
    }

    return result;
  }

  /** Renames every node whose name matches `pattern` to `newName`, so a group of sibling volumes can share one toggleable identity. */
  private renameAllMatching(node: Object3D, pattern: RegExp, newName: string): void {
    if (pattern.test(node.name)) {
      node.name = newName;
    }
    for (const child of node.children) {
      this.renameAllMatching(child, pattern, newName);
    }
  }

  private findObjectByName(node: Object3D, name: string): Object3D | undefined {
    if (node.name === name) {
      return node;
    }
    for (const child of node.children) {
      const found = this.findObjectByName(child, name);
      if (found) {
        return found;
      }
    }
    return undefined;
  }

  /**
   * Same as findObjectByName(), but matches PIONEER's real
   * "<name>_<volumeId>" node naming (e.g. "atar_container_box_666") as well
   * as a bare, unsuffixed name.
   */
  private findObjectByNamePrefix(node: Object3D, prefix: string): Object3D | undefined {
    if (node.name === prefix || node.name.startsWith(`${prefix}_`)) {
      return node;
    }
    for (const child of node.children) {
      const found = this.findObjectByNamePrefix(child, prefix);
      if (found) {
        return found;
      }
    }
    return undefined;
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
