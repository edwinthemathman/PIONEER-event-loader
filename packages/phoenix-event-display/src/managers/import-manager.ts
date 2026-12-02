import {
  Group,
  Object3D,
  Mesh,
  MeshLambertMaterial,
  BufferGeometry,
  Float32BufferAttribute,
  Color,
  DoubleSide,
  Box3,
} from 'three';
// Same reasoning as loaders/rntuple-event-loader.ts: import from jsroot's
// dedicated subpaths (not the 'jsroot' barrel, which pulls in a jsdom
// dependency that breaks browser bundling) and suppress the missing-types
// error jsroot's package.json doesn't publish for these subpaths.
// @ts-ignore - see comment above
import { openFile } from 'jsroot/io';
// @ts-ignore - see comment above
import { build as buildRootGeometry } from 'jsroot/geom';
import { buildAtarProxy } from '../loaders/objects/lod-proxy';
import { ATAR_STRIP_GEOMETRY, buildAtarStripPlanes, stripCenter } from '../loaders/objects/atar-strips';
import { expandBoxExcludingFlagged } from '../helpers/bounding-box';
import { parseGdml } from '../loaders/geometry/gdml-parser';
import { parseG4TextGeometry } from '../loaders/geometry/g4-text-geometry';
import { MeshFormat, parseMeshFile } from '../loaders/geometry/mesh-formats';
import { GeometryFormat, readSource } from '../loaders/geometry/detect';

/** What a geometry file turned into, besides the scene group. */
export interface GeometryLoadResult {
  group: Group;
  format: GeometryFormat;
  /** Geometry SHA1 recorded in the file (GDML trailer), for pairing with simulations. */
  sha1: string | null;
  /** Parts that could not be represented exactly. */
  warnings: string[];
  /** False for plain meshes, which are extra parts rather than the detector. */
  isDetector: boolean;
}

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

/**
 * Builds three.js geometry from a ROOT TGeoManager file (real PIONEER
 * detector geometry) or from an already-built Object3D handed to it
 * directly by the app.
 *
 * NOTE: a real Phoenix import-manager also loads .gltf/.obj detector models
 * via three's GLTFLoader/OBJLoader. That's not implemented here since this
 * app only ever consumes real ROOT geometry.
 */
export class ImportManager {
  importObject(object: Object3D): Group {
    const group = new Group();
    group.add(object);
    return group;
  }

  /**
   * Loads detector geometry in any supported format: a TGeoManager .root
   * file, GDML, Geant4 text geometry (.tg), or a plain mesh (.obj, .stl,
   * .ply, .gltf, .glb). TGeo-based formats get every PIONEER convention via
   * buildFromGeo(); meshes are added as-is.
   *
   * @param unitToMm for meshes only: size of one file unit in mm
   */
  async loadGeometryFile(source: string | File | ArrayBuffer, format: GeometryFormat, name: string, unitToMm = 1): Promise<GeometryLoadResult> {
    switch (format) {
      case 'root':
        return { group: await this.loadGeometryFromRoot(source), format, sha1: null, warnings: [], isDetector: true };
      case 'gdml': {
        const parsed = parseGdml(await readSource(source, 'text'), name);
        return { group: this.buildFromGeo(parsed.geo, { defaultColors: true }), format, sha1: parsed.sha1, warnings: parsed.warnings, isDetector: true };
      }
      case 'tg': {
        const parsed = parseG4TextGeometry(await readSource(source, 'text'), name);
        return { group: this.buildFromGeo(parsed.geo, { defaultColors: true }), format, sha1: null, warnings: parsed.warnings, isDetector: true };
      }
      default:
        return { group: await parseMeshFile(await readSource(source, 'bytes'), format as MeshFormat, name, unitToMm), format, sha1: null, warnings: [], isDetector: false };
    }
  }

  /**
   * Loads real detector geometry from a ROOT file's TGeoManager object,
   * via jsroot's `openFile`/`build()` - the same machinery ROOT's own web
   * geometry viewer uses, which converts the full TGeoNode/TGeoShape tree
   * (volumes, shapes, transforms) directly into a three.js Object3D.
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
    return this.buildFromGeo(geoManager);
  }

  /**
   * Turns a TGeo object tree (a TGeoManager read from a .root file, or one
   * assembled in memory by the GDML / Geant4-text parsers) into the display's
   * geometry group, with every PIONEER convention applied: cm→mm, ATAR
   * LOD/layers/strip planes, crystal IDs, cabling, tracker groups.
   *
   * @param geo a TGeoManager (or TGeoVolume) in jsroot's object layout, in cm
   * @param options.defaultColors colour volumes by material Z the way ROOT's
   *   TGeoManager::DefaultColors() does - used for parsed GDML, whose volumes
   *   carry no ROOT colour indices of their own
   */
  buildFromGeo(geo: unknown, options: { defaultColors?: boolean } = {}): Group {
    // Hand the TGeoManager to jsroot's own geometry builder, which walks
    // ROOT's volume/shape tree and produces a renderable 3D object graph.
    // numfaces caps how finely curved shapes get tessellated, so a large
    // detector doesn't produce more triangles than the browser can handle.
    const jsrootObject3d = buildRootGeometry(geo, { numfaces: 200000, dflt_colors: options.defaultColors === true });

    // jsroot's output can't be used as-is - see cloneIntoOwnThree() below
    // for why - so rebuild it using our own three.js classes before
    // handing it back.
    const group = new Group();
    const cloned = this.cloneIntoOwnThree(jsrootObject3d);

    // ROOT's TGeoManager format uses centimeters as its native unit
    // convention, but PIONEER's MC hit/track data (PIMCTracker/PIMCAtar/
    // PIMCCalo - see their doc comments in rntuple-event-loader.ts) is
    // documented and empirically verified as millimeters. jsroot's build()
    // passes raw TGeoManager shape/matrix values straight through with no
    // unit conversion (confirmed against jsroot's geobase.mjs shape/matrix
    // builders), and g4run/baseline_geometry.gdml explicitly declares
    // lunit="cm" (e.g. the ATAR container box: `x="2.12" y="2.12"
    // z="0.6887" lunit="cm"`, i.e. real dimensions 21.2mm x 21.2mm x
    // 6.887mm) - confirmed empirically live, where the loaded (unscaled)
    // ATAR geometry bounding box measured exactly 2.12 x 2.12 x 0.69,
    // matching the raw cm values verbatim. Without this scale, all
    // geometry renders 10x smaller (and 10x closer to the origin, since
    // scale multiplies descendant transforms too) than the mm-scale hit
    // data it's overlaid with - also independently confirmed by PIONEER's
    // own display notebook, which manually divides raw hit positions by 10
    // before plotting them against ROOT geometry for exactly this reason. Scaling the whole
    // tree here once, before any bounding-box computation runs on it
    // below, corrects every descendant's position AND size in one step.
    const ROOT_CM_TO_MM = 10;
    cloned.scale.setScalar(ROOT_CM_TO_MM);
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

      // Make ATAR semi-transparent so internal structure and layers are visible,
      // and particles/tracks inside are not occluded by the solid container.
      // Traverse all meshes in the ATAR and apply transparency.
      atarDetailed.traverse((node) => {
        if (node instanceof Mesh && node.material instanceof MeshLambertMaterial) {
          node.material.transparent = true;
          node.material.opacity = 0.15; // Very transparent, just an outline
        }
      });

      // Expose the ATAR's 24 real sandwich layers ("atar_sandwich_layer_N_<id>",
      // same volume-ID-suffix convention as atar_container_box above) as a
      // stable AtarLayer{N} naming convention, so EventDisplay can address
      // them individually for the per-layer highlight slider. Cache each
      // layer's world-space z-range (for correlating ATAR hits to a layer).
      cloned.updateMatrixWorld(true);
      const ATAR_LAYER_NAME_PATTERN = /^atar_sandwich_layer_(\d+)_\d+$/;
      atarDetailed.traverse((node) => {
        const match = node.name.match(ATAR_LAYER_NAME_PATTERN);
        if (!match) {
          return;
        }
        node.name = `AtarLayer${match[1]}`;
        const layerBox = new Box3();
        expandBoxExcludingFlagged(layerBox, node);
        if (!layerBox.isEmpty()) {
          node.userData['worldZRange'] = { min: layerBox.min.z, max: layerBox.max.z };
        }
      });

      this.attachAtarStripPlanes(atarDetailed);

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
    // The four long bent support tubes that run past the ATAR are cable/service routing too.
    this.renameAllMatching(cloned, /^support_bended_tube_vol/, 'Cabling');
    // The degrader target (DTAR) sits right against the ATAR; give it a group so the ATAR-only view can hide it.
    this.renameAllMatching(cloned, /^DTAR(_\d+)?$/, 'Dtar');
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
    // Keep each crystal's Geant4 copy number (= PIMCCalo.caloID) before the
    // shared rename erases it from the name - buildCrystalIndex() needs it
    // to light up the crystal a shower actually hit.
    cloned.traverse((node) => {
      const match = /^crystal_\d+_(\d+)$/.exec(node.name);
      if (match && node instanceof Mesh) {
        node.userData['crystalId'] = Number(match[1]);
      }
    });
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
          // 311 overlapping translucent crystals sorted only by object centre
          // otherwise occlude each other at random - including the ones lit
          // up by calo showers (SceneManager.lightCrystal()).
          if (node.name === 'CrystalShell') {
            m.depthWrite = false;
          }
        }
      }
    });

    // SiPM squares sit on the back of every crystal (GDML volumes sipm_000,
    // sipm_001, ...). They carry no hit information and hide the crystal
    // faces, so they stay out of the display. No toolbar toggle.
    cloned.traverse((node) => {
      if (/^sipm_/i.test(node.name)) {
        node.visible = false;
      }
    });

    return group;
  }

  /**
   * Parents the 48 real strip planes (see buildAtarStripPlanes()) under
   * their sandwich layers: planes 2n (front) and 2n+1 (back) belong to
   * AtarLayer{n}. `attach()` keeps their global-frame placement while making
   * them move/dim with the layer. If a layer's real z-extent doesn't
   * contain the formula's sensor positions, this geometry's ATAR isn't the
   * baseline layout the formula describes - strips are skipped rather than
   * drawn in the wrong place.
   */
  private attachAtarStripPlanes(atarDetailed: Object3D): void {
    const layers = new Map<number, Object3D>();
    atarDetailed.traverse((node) => {
      const match = /^AtarLayer(\d+)$/.exec(node.name);
      if (match) {
        layers.set(Number(match[1]), node);
      }
    });
    if (layers.size !== ATAR_STRIP_GEOMETRY.planes / 2) {
      return;
    }
    const tolerance = 0.05;
    for (const [n, layer] of layers) {
      const range = layer.userData['worldZRange'] as { min: number; max: number } | undefined;
      const front = stripCenter(2 * n, 0).z;
      const back = stripCenter(2 * n + 1, 0).z;
      if (!range || front < range.min - tolerance || back > range.max + tolerance) {
        console.warn(`ImportManager: AtarLayer${n} z-range doesn't match the baseline strip layout - skipping strip view`);
        return;
      }
    }
    for (const plane of buildAtarStripPlanes()) {
      layers.get(plane.userData['plane'] >> 1)!.attach(plane);
    }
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
    // renameAllMatching() later folds sibling volumes under shared group names
    // (Cabling, TrackerLayers...); keep the real TGeo name for the Inspect tab.
    result.userData['tgeoName'] = node.name;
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
}
