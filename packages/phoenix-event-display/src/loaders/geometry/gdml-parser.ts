import { childNamed, childrenNamed, parseXml, XmlElement } from './xml';
import { GdmlEvaluator, unitFactor } from './expression';
import { axisRotation, multiply3, tgeo, TGeoManagerLike, TGeoMaterialInfo, TGeoMatrix, TGeoShape, TGeoVolume } from './tgeo';

/**
 * Reads GDML - the geometry format Geant4 (and so G4Pioneer) consumes and
 * PIONEER's `geometry-build` writes - into a TGeo object tree, entirely in
 * the browser. The result goes through ImportManager.buildFromGeo() just
 * like a TGeoManager .root file, so every PIONEER convention (ATAR layers,
 * crystal IDs, LOD...) applies to it too.
 *
 * Conventions follow Geant4's own GDML reader (G4GDMLRead*):
 * - lengths default to mm, angles to rad; they are converted to ROOT's cm/deg.
 * - a <physvol> / boolean <rotation> (x, y, z) describes the frame rotation
 *   Rz(z)·Ry(y)·Rx(x); the object itself is rotated by its inverse.
 * - node names are the <physvol name="..."> (PIONEER writes "<volume>_<copy>"),
 *   falling back to "<volume>_<copynumber>" like ROOT's GDML import.
 */
export interface GdmlParseResult {
  /** TGeoManager-shaped object for ImportManager.buildFromGeo(). */
  geo: TGeoManagerLike;
  /** The `<!-- Geometry SHA1 -->` trailer PIONEER's geometry builder writes, if any. */
  sha1: string | null;
  /** The `<!-- ATAR BOX -->` trailer (cm), if any. */
  atarBox: { min: [number, number, number]; max: [number, number, number] } | null;
  /** Things that could not be represented exactly (unsupported solids, external files...). */
  warnings: string[];
  stats: { solids: number; volumes: number; nodes: number; materials: number };
}

const MM_TO_CM = 0.1;
const RAD_TO_DEG = 180 / Math.PI;
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function parseGdml(text: string, name = 'GDML'): GdmlParseResult {
  const doc = parseXml(text);
  if (doc.root.name !== 'gdml') {
    throw new Error(`not a GDML file (root element <${doc.root.name}>)`);
  }
  const parser = new GdmlReader(doc.root);
  const top = parser.read();
  return {
    geo: tgeo.manager(name, top),
    sha1: trailer(doc.comments, 'Geometry SHA1')?.match(/[0-9a-f]{40}/i)?.[0].toLowerCase() ?? null,
    atarBox: parseAtarBox(trailer(doc.comments, 'ATAR BOX')),
    warnings: parser.warnings,
    stats: parser.stats(),
  };
}

/** Returns the Geometry SHA1 trailer of a GDML text without parsing the whole file. */
export function gdmlSha1(text: string): string | null {
  const index = text.lastIndexOf('Geometry SHA1');
  return index < 0 ? null : text.slice(index, index + 200).match(/[0-9a-f]{40}/i)?.[0].toLowerCase() ?? null;
}

function trailer(comments: string[], title: string): string | undefined {
  const comment = comments.find((c) => c.trimStart().startsWith(title));
  return comment?.trimStart().slice(title.length);
}

function parseAtarBox(body: string | undefined): GdmlParseResult['atarBox'] {
  const numbers = body?.match(/-?\d+(\.\d+)?(e[-+]?\d+)?/gi)?.map(Number);
  if (!numbers || numbers.length !== 6) {
    return null;
  }
  return { min: [numbers[0], numbers[1], numbers[2]], max: [numbers[3], numbers[4], numbers[5]] };
}

class GdmlReader {
  readonly warnings: string[] = [];
  private readonly expr = new GdmlEvaluator();
  private readonly positions = new Map<string, Vec3>(); // mm
  private readonly rotations = new Map<string, Vec3>(); // rad
  private readonly scales = new Map<string, Vec3>();
  private readonly elements = new Map<string, { z: number; a: number }>();
  private readonly materials = new Map<string, TGeoMaterialInfo>();
  private readonly solids = new Map<string, TGeoShape>();
  private readonly volumes = new Map<string, TGeoVolume>();
  private nodeCount = 0;

  constructor(private readonly root: XmlElement) {}

  read(): TGeoVolume {
    for (const section of this.root.children) {
      if (section.name === 'define') this.readDefine(section);
      else if (section.name === 'materials') this.readMaterials(section);
      else if (section.name === 'solids') this.readSolids(section);
      else if (section.name === 'structure') this.readStructure(section);
    }
    const setup = childNamed(this.root, 'setup');
    const worldRef = setup && childNamed(setup, 'world')?.attrs['ref'];
    const world = worldRef ? this.volumes.get(worldRef) : undefined;
    if (!world) {
      throw new Error(worldRef ? `GDML world volume "${worldRef}" is not defined` : 'GDML has no <setup><world ref=...>');
    }
    return world;
  }

  stats(): GdmlParseResult['stats'] {
    return { solids: this.solids.size, volumes: this.volumes.size, nodes: this.nodeCount, materials: this.materials.size };
  }

  private warn(message: string): void {
    if (this.warnings.length < 200) {
      this.warnings.push(message);
    }
  }

  // ---- values -------------------------------------------------------------

  private num(element: XmlElement, attr: string, fallback?: number): number {
    const raw = element.attrs[attr];
    if (raw === undefined) {
      if (fallback === undefined) {
        throw new Error(`<${element.name} name="${element.attrs['name'] ?? ''}"> needs ${attr}`);
      }
      return fallback;
    }
    return this.expr.evaluate(raw);
  }

  /** Length attribute in cm (GDML default unit mm). */
  private len(element: XmlElement, attr: string, fallback?: number, unit = element.attrs['lunit']): number {
    return this.num(element, attr, fallback) * unitFactor(unit, 'mm') * MM_TO_CM;
  }

  /** Angle attribute in degrees (GDML default unit rad); `fallbackDeg` is used as-is when the attribute is absent. */
  private ang(element: XmlElement, attr: string, fallbackDeg?: number): number {
    if (element.attrs[attr] === undefined && fallbackDeg !== undefined) {
      return fallbackDeg;
    }
    return this.num(element, attr) * unitFactor(element.attrs['aunit'], 'rad') * RAD_TO_DEG;
  }

  private vec(element: XmlElement, defaultUnit: string): Vec3 {
    const factor = unitFactor(element.attrs['unit'], defaultUnit);
    return { x: this.num(element, 'x', 0) * factor, y: this.num(element, 'y', 0) * factor, z: this.num(element, 'z', 0) * factor };
  }

  // ---- <define> -----------------------------------------------------------

  private readDefine(section: XmlElement): void {
    for (const item of section.children) {
      const name = item.attrs['name'];
      try {
        switch (item.name) {
          case 'constant':
          case 'variable':
            this.expr.define(name, this.num(item, 'value'));
            break;
          case 'quantity':
            this.expr.define(name, this.num(item, 'value') * unitFactor(item.attrs['unit'], 'mm'));
            break;
          case 'expression':
            this.expr.define(name, this.expr.evaluate(item.text));
            break;
          case 'position':
            this.positions.set(name, this.vec(item, 'mm'));
            break;
          case 'rotation':
            this.rotations.set(name, this.vec(item, 'rad'));
            break;
          case 'scale':
            this.scales.set(name, { x: this.num(item, 'x', 1), y: this.num(item, 'y', 1), z: this.num(item, 'z', 1) });
            break;
          default:
            break; // <matrix> (optical properties) and others don't affect the shapes.
        }
      } catch (error) {
        this.warn(`define ${item.name} "${name}": ${(error as Error).message}`);
      }
    }
  }

  // ---- <materials> --------------------------------------------------------

  private readMaterials(section: XmlElement): void {
    for (const item of section.children) {
      const name = item.attrs['name'];
      const atom = childNamed(item, 'atom');
      const a = atom ? this.num(atom, 'value', 0) : 0;
      if (item.name === 'isotope') {
        this.elements.set(name, { z: this.num(item, 'Z', 0), a });
      } else if (item.name === 'element') {
        if (item.attrs['Z'] !== undefined) {
          this.elements.set(name, { z: this.num(item, 'Z'), a });
        } else {
          this.elements.set(name, this.mix(item, (ref) => this.elements.get(ref)));
        }
      } else if (item.name === 'material') {
        const d = childNamed(item, 'D');
        const density = d ? this.num(d, 'value', 0) * unitFactor(d.attrs['unit'], 'g/cm3') : 1;
        const mixed =
          item.attrs['Z'] !== undefined ? { z: this.num(item, 'Z'), a } : this.mix(item, (ref) => this.elements.get(ref) ?? this.materials.get(ref));
        this.materials.set(name, { name, z: mixed.z, a: mixed.a, density });
      }
    }
  }

  /** Mass-weighted Z and A of a mixture given by <fraction n ref> or <composite n ref> (atom counts). */
  private mix(item: XmlElement, lookup: (ref: string) => { z: number; a: number } | undefined): { z: number; a: number } {
    let weight = 0;
    let z = 0;
    let a = 0;
    for (const part of item.children) {
      if (part.name !== 'fraction' && part.name !== 'composite') continue;
      const component = lookup(part.attrs['ref']);
      if (!component) continue;
      const n = this.num(part, 'n', 0);
      const w = part.name === 'fraction' ? n : n * (component.a || 1);
      weight += w;
      z += w * component.z;
      a += w * component.a;
    }
    return weight > 0 ? { z: z / weight, a: a / weight } : { z: 0, a: 0 };
  }

  // ---- <solids> -----------------------------------------------------------

  private readSolids(section: XmlElement): void {
    for (const item of section.children) {
      const name = item.attrs['name'];
      try {
        const solid = this.readSolid(item);
        if (solid) {
          this.solids.set(name, solid);
        }
      } catch (error) {
        this.warn(`solid <${item.name} name="${name}">: ${(error as Error).message}`);
        this.solids.set(name, tgeo.box(name, 0.001, 0.001, 0.001));
      }
    }
  }

  private readSolid(e: XmlElement): TGeoShape | null {
    const name = e.attrs['name'];
    switch (e.name) {
      case 'box':
        return tgeo.box(name, this.len(e, 'x') / 2, this.len(e, 'y') / 2, this.len(e, 'z') / 2);
      case 'tube':
        return tgeo.tube(name, this.len(e, 'rmin', 0), this.len(e, 'rmax'), this.len(e, 'z') / 2, this.ang(e, 'startphi', 0), this.ang(e, 'deltaphi', 360));
      case 'cone':
        return tgeo.cone(
          name,
          this.len(e, 'z') / 2,
          this.len(e, 'rmin1', 0),
          this.len(e, 'rmax1'),
          this.len(e, 'rmin2', 0),
          this.len(e, 'rmax2'),
          this.ang(e, 'startphi', 0),
          this.ang(e, 'deltaphi', 360),
        );
      case 'sphere': {
        const theta1 = this.ang(e, 'starttheta', 0);
        const phi1 = this.ang(e, 'startphi', 0);
        return tgeo.sphere(name, this.len(e, 'rmin', 0), this.len(e, 'rmax'), theta1, theta1 + this.ang(e, 'deltatheta', 180), phi1, phi1 + this.ang(e, 'deltaphi', 360));
      }
      case 'orb':
        return tgeo.sphere(name, 0, this.len(e, 'r'));
      case 'polycone':
      case 'polyhedra': {
        const planes = childrenNamed(e, 'zplane');
        const z = planes.map((p) => this.len(p, 'z', undefined, e.attrs['lunit']));
        const rmin = planes.map((p) => this.len(p, 'rmin', 0, e.attrs['lunit']));
        const rmax = planes.map((p) => this.len(p, 'rmax', undefined, e.attrs['lunit']));
        const nedges = e.name === 'polyhedra' ? this.num(e, 'numsides') : undefined;
        return tgeo.pcon(name, this.ang(e, 'startphi', 0), this.ang(e, 'deltaphi', 360), z, rmin, rmax, nedges);
      }
      case 'xtru': {
        const lunit = e.attrs['lunit'];
        const vertices = childrenNamed(e, 'twoDimVertex');
        const sections = childrenNamed(e, 'section').sort((s1, s2) => this.num(s1, 'zOrder', 0) - this.num(s2, 'zOrder', 0));
        return tgeo.xtru(
          name,
          vertices.map((v) => this.len(v, 'x', undefined, lunit)),
          vertices.map((v) => this.len(v, 'y', undefined, lunit)),
          sections.map((s) => this.len(s, 'zPosition', undefined, lunit)),
          sections.map((s) => this.num(s, 'scalingFactor', 1)),
          sections.map((s) => this.len(s, 'xOffset', 0, lunit)),
          sections.map((s) => this.len(s, 'yOffset', 0, lunit)),
        );
      }
      case 'trd':
        return tgeo.trd(name, this.len(e, 'x1') / 2, this.len(e, 'x2') / 2, this.len(e, 'y1') / 2, this.len(e, 'y2') / 2, this.len(e, 'z') / 2);
      case 'eltube':
        return tgeo.eltu(name, this.len(e, 'dx'), this.len(e, 'dy'), this.len(e, 'dz'));
      case 'torus':
        return tgeo.torus(name, this.len(e, 'rtor'), this.len(e, 'rmin', 0), this.len(e, 'rmax'), this.ang(e, 'startphi', 0), this.ang(e, 'deltaphi', 360));
      case 'para':
        return tgeo.para(name, this.len(e, 'x') / 2, this.len(e, 'y') / 2, this.len(e, 'z') / 2, this.ang(e, 'alpha', 0), this.ang(e, 'theta', 0), this.ang(e, 'phi', 0));
      case 'trap':
        return this.trap(e);
      case 'arb8': {
        const xy: Array<[number, number]> = [];
        for (let k = 1; k <= 8; k++) {
          xy.push([this.len(e, `v${k}x`), this.len(e, `v${k}y`)]);
        }
        return tgeo.arb8(name, this.len(e, 'dz'), xy);
      }
      case 'tessellated':
        return this.tessellated(e);
      case 'union':
      case 'subtraction':
      case 'intersection':
        return this.boolean(e);
      case 'scaledSolid': {
        const ref = childNamed(e, 'solidref')?.attrs['ref'];
        const base = ref ? this.solids.get(ref) : undefined;
        const s = childNamed(e, 'scale');
        if (!base || !s) throw new Error('needs a known solidref and a scale');
        return { ...base, fName: name, _typename: 'TGeoScaledShape', fShape: base, fScale: { fScale: [this.num(s, 'x', 1), this.num(s, 'y', 1), this.num(s, 'z', 1)] } };
      }
      case 'opticalsurface':
      case 'skinsurface':
      case 'bordersurface':
        return null;
      default:
        throw new Error('this solid type is not supported; drawn as a 10 µm placeholder');
    }
  }

  /** G4Trap: half-lengths, polar angles of the line joining face centres, two trapezoid faces. */
  private trap(e: XmlElement): TGeoShape {
    const dz = this.len(e, 'z') / 2;
    const rad = Math.PI / 180;
    const theta = this.ang(e, 'theta', 0) * rad;
    const phi = this.ang(e, 'phi', 0) * rad;
    const tx = Math.tan(theta) * Math.cos(phi);
    const ty = Math.tan(theta) * Math.sin(phi);
    const face = (h: number, bl: number, tl: number, alpha: number, sign: number): Array<[number, number]> => {
      const ta = Math.tan(alpha * rad);
      const cx = sign * dz * tx;
      const cy = sign * dz * ty;
      return [
        [cx - h * ta - bl, cy - h],
        [cx + h * ta - tl, cy + h],
        [cx + h * ta + tl, cy + h],
        [cx - h * ta + bl, cy - h],
      ];
    };
    const low = face(this.len(e, 'y1') / 2, this.len(e, 'x1') / 2, this.len(e, 'x2') / 2, this.ang(e, 'alpha1', 0), -1);
    const high = face(this.len(e, 'y2') / 2, this.len(e, 'x3') / 2, this.len(e, 'x4') / 2, this.ang(e, 'alpha2', 0), 1);
    return tgeo.arb8(e.attrs['name'], dz, [...low, ...high]);
  }

  private tessellated(e: XmlElement): TGeoShape {
    const vertices: Array<[number, number, number]> = [];
    const index = new Map<string, number>();
    const vertex = (ref: string): number => {
      let i = index.get(ref);
      if (i === undefined) {
        const p = this.positions.get(ref);
        if (!p) throw new Error(`unknown vertex position "${ref}"`);
        i = vertices.push([p.x * MM_TO_CM, p.y * MM_TO_CM, p.z * MM_TO_CM]) - 1;
        index.set(ref, i);
      }
      return i;
    };
    const facets: number[][] = [];
    for (const facet of e.children) {
      const refs = ['vertex1', 'vertex2', 'vertex3', 'vertex4'].map((k) => facet.attrs[k]).filter((r): r is string => !!r);
      const ids = refs.map(vertex);
      if (facet.name === 'triangular' || facet.name === 'quadrangular') {
        // RELATIVE facets give vertex 2.. as offsets from vertex 1.
        if (facet.attrs['type'] === 'RELATIVE') {
          const base = vertices[ids[0]];
          for (let k = 1; k < ids.length; k++) {
            const v = vertices[ids[k]];
            ids[k] = vertices.push([base[0] + v[0], base[1] + v[1], base[2] + v[2]]) - 1;
          }
        }
        facets.push(ids);
      }
    }
    return tgeo.tessellated(e.attrs['name'], vertices, facets);
  }

  private boolean(e: XmlElement): TGeoShape {
    const firstRef = childNamed(e, 'first')?.attrs['ref'];
    const secondRef = childNamed(e, 'second')?.attrs['ref'];
    const left = firstRef ? this.solids.get(firstRef) : undefined;
    const right = secondRef ? this.solids.get(secondRef) : undefined;
    if (!left || !right) {
      throw new Error(`unknown operand ${left ? secondRef : firstRef}`);
    }
    const rightMat = this.placement(e, 'position', 'rotation');
    const leftMat = this.placement(e, 'firstposition', 'firstrotation');
    return tgeo.composite(e.attrs['name'], e.name as 'union' | 'subtraction' | 'intersection', left, right, leftMat, rightMat);
  }

  // ---- placements ---------------------------------------------------------

  /** Position (mm) from an inline element or a *ref. */
  private lookupVec(parent: XmlElement, tag: string, table: Map<string, Vec3>, defaultUnit: string): Vec3 | null {
    const inline = childNamed(parent, tag);
    if (inline) {
      return this.vec(inline, defaultUnit);
    }
    const ref = childNamed(parent, `${tag}ref`)?.attrs['ref'];
    if (ref === undefined) {
      return null;
    }
    const value = table.get(ref);
    if (!value) {
      throw new Error(`unknown ${tag} "${ref}"`);
    }
    return value;
  }

  /** The TGeo matrix for a placement, or null when it is the identity. */
  private placement(parent: XmlElement, positionTag: string, rotationTag: string): TGeoMatrix | null {
    const position = this.lookupVec(parent, positionTag, this.positions, 'mm');
    const rotation = this.lookupVec(parent, rotationTag, this.rotations, 'rad');
    if (!position && !rotation) {
      return null;
    }
    let matrix: number[] | null = null;
    if (rotation && (rotation.x || rotation.y || rotation.z)) {
      // Geant4: frame rotation R = Rz(z)·Ry(y)·Rx(x); the object is placed with R⁻¹ = Rx(-x)·Ry(-y)·Rz(-z).
      matrix = multiply3(multiply3(axisRotation('x', -rotation.x), axisRotation('y', -rotation.y)), axisRotation('z', -rotation.z));
    }
    const t: [number, number, number] = position ? [position.x * MM_TO_CM, position.y * MM_TO_CM, position.z * MM_TO_CM] : [0, 0, 0];
    return tgeo.matrix(t, matrix ?? IDENTITY);
  }

  // ---- <structure> --------------------------------------------------------

  private readStructure(section: XmlElement): void {
    for (const item of section.children) {
      if (item.name !== 'volume' && item.name !== 'assembly') {
        continue;
      }
      const name = item.attrs['name'];
      const assembly = item.name === 'assembly';
      const solidRef = childNamed(item, 'solidref')?.attrs['ref'];
      const materialRef = childNamed(item, 'materialref')?.attrs['ref'];
      let solid = solidRef ? this.solids.get(solidRef) : undefined;
      if (!solid) {
        if (!assembly) this.warn(`volume "${name}": unknown solid "${solidRef}"`);
        solid = { ...tgeo.box(`${name}_assembly`, 0, 0, 0), _typename: 'TGeoShapeAssembly' };
      }
      const material = materialRef ? this.materials.get(materialRef) ?? null : null;
      const volume = tgeo.volume(name, solid, material, assembly);
      this.volumes.set(name, volume);

      let index = 0;
      for (const physvol of childrenNamed(item, 'physvol')) {
        try {
          this.place(volume, physvol, index++);
        } catch (error) {
          this.warn(`volume "${name}" physvol ${physvol.attrs['name'] ?? index}: ${(error as Error).message}`);
        }
      }
      for (const kind of ['replicavol', 'paramvol', 'divisionvol']) {
        if (childNamed(item, kind)) this.warn(`volume "${name}": <${kind}> is not supported; its daughters are not drawn`);
      }
    }
  }

  private place(mother: TGeoVolume, physvol: XmlElement, index: number): void {
    const file = childNamed(physvol, 'file');
    if (file) {
      throw new Error(`refers to another file "${file.attrs['name']}"; open that GDML separately`);
    }
    const ref = childNamed(physvol, 'volumeref')?.attrs['ref'];
    const child = ref ? this.volumes.get(ref) : undefined;
    if (!child) {
      throw new Error(`unknown volume "${ref}"`);
    }
    if (childNamed(physvol, 'scale') || childNamed(physvol, 'scaleref')) {
      this.warn(`physvol in "${mother.fName}": reflections/scales are ignored`);
    }
    const copy = physvol.attrs['copynumber'] !== undefined ? this.num(physvol, 'copynumber') : index;
    const name = physvol.attrs['name'] ?? `${child.fName}_${copy}`;
    tgeo.addNode(mother, child, name, copy, this.placement(physvol, 'position', 'rotation'));
    this.nodeCount++;
  }
}
