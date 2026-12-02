import { GdmlEvaluator } from './expression';
import { axisRotation, multiply3, tgeo, TGeoManagerLike, TGeoMaterialInfo, TGeoMatrix, TGeoShape, TGeoVolume } from './tgeo';

/**
 * Reads Geant4 text geometry (.tg), the format of G4tgbGeometryDumper and of
 * PIONEER's geometry/translate tool (GDML → .tg, used for the PIENU-era
 * geometries), into the same TGeo object tree as the GDML reader.
 *
 * Supported tags: :P/:PS (parameters), :ROTM, :SOLID, :VOLU, :PLACE, :ELEM,
 * :MATE, :MIXT* (for colours by material Z), :VIS. Lengths are mm and angles
 * degrees unless written with units ("2*cm"). Placements use the Geant4
 * frame-rotation convention, like GDML.
 */
export interface G4TextResult {
  geo: TGeoManagerLike;
  warnings: string[];
  stats: { solids: number; volumes: number; nodes: number };
}

const MM_TO_CM = 0.1;
const DEG = Math.PI / 180;

/** Splits a line into words, keeping "quoted names" whole and dropping // comments. */
function words(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  const body = line.replace(/\/\/.*$/, '');
  while ((m = re.exec(body))) {
    out.push(m[1] ?? m[2]);
  }
  return out;
}

export function parseG4TextGeometry(text: string, name = 'Geant4 text geometry'): G4TextResult {
  const expr = new GdmlEvaluator();
  // Text geometry evaluates bare numbers as mm / deg, and allows "*cm", "*deg"...
  const warnings: string[] = [];
  const warn = (message: string): void => {
    if (warnings.length < 200) warnings.push(message);
  };
  const params = new Map<string, string>();
  const value = (token: string): number => {
    const substituted = token.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, p: string) => {
      const v = params.get(p);
      if (v === undefined) throw new Error(`unknown parameter $${p}`);
      return `(${v})`;
    });
    return expr.evaluate(substituted);
  };
  const len = (token: string): number => value(token) * MM_TO_CM;
  const ang = (token: string): number => value(/\b(deg|degree|rad|radian|mrad|milliradian)\b/.test(token) ? token : `(${token})*deg`) / DEG;

  const rotations = new Map<string, number[]>();
  const solids = new Map<string, TGeoShape>();
  const elements = new Map<string, { z: number; a: number }>();
  const materials = new Map<string, TGeoMaterialInfo>();
  const volumes = new Map<string, TGeoVolume>();
  const children = new Set<string>();
  const placements: Array<{ volume: string; copy: number; parent: string; rot: string; pos: [string, string, string] }> = [];
  let nodeCount = 0;

  const solid = (solidName: string, type: string, p: string[]): TGeoShape => {
    switch (type.toUpperCase()) {
      case 'BOX':
        return tgeo.box(solidName, len(p[0]), len(p[1]), len(p[2]));
      case 'TUBE':
        return tgeo.tube(solidName, len(p[0]), len(p[1]), len(p[2]));
      case 'TUBS':
        return tgeo.tube(solidName, len(p[0]), len(p[1]), len(p[2]), ang(p[3]), ang(p[4]));
      case 'CONE':
        return tgeo.cone(solidName, len(p[4]), len(p[0]), len(p[1]), len(p[2]), len(p[3]));
      case 'CONS':
        return tgeo.cone(solidName, len(p[4]), len(p[0]), len(p[1]), len(p[2]), len(p[3]), ang(p[5]), ang(p[6]));
      case 'SPHERE':
        return tgeo.sphere(solidName, len(p[0]), len(p[1]), ang(p[4]), ang(p[4]) + ang(p[5]), ang(p[2]), ang(p[2]) + ang(p[3]));
      case 'ORB':
        return tgeo.sphere(solidName, 0, len(p[0]));
      case 'TRD':
        return tgeo.trd(solidName, len(p[0]), len(p[1]), len(p[2]), len(p[3]), len(p[4]));
      case 'PARA':
        return tgeo.para(solidName, len(p[0]), len(p[1]), len(p[2]), ang(p[3]), ang(p[4]), ang(p[5]));
      case 'ELLIPTICALTUBE':
        return tgeo.eltu(solidName, len(p[0]), len(p[1]), len(p[2]));
      case 'TORUS':
        return tgeo.torus(solidName, len(p[2]), len(p[0]), len(p[1]), ang(p[3]), ang(p[4]));
      case 'POLYCONE':
      case 'POLYHEDRA': {
        const polyhedra = type.toUpperCase() === 'POLYHEDRA';
        const phi1 = ang(p[0]);
        const dphi = ang(p[1]);
        const nedges = polyhedra ? value(p[2]) : undefined;
        const offset = polyhedra ? 3 : 2;
        const nz = value(p[offset]);
        const z: number[] = [];
        const rmin: number[] = [];
        const rmax: number[] = [];
        for (let k = 0; k < nz; k++) {
          z.push(len(p[offset + 1 + 3 * k]));
          rmin.push(len(p[offset + 2 + 3 * k]));
          rmax.push(len(p[offset + 3 + 3 * k]));
        }
        return tgeo.pcon(solidName, phi1, dphi, z, rmin, rmax, nedges);
      }
      case 'UNION':
      case 'SUBTRACTION':
      case 'INTERSECTION': {
        const left = solids.get(p[0]);
        const right = solids.get(p[1]);
        if (!left || !right) throw new Error(`unknown operand ${left ? p[1] : p[0]}`);
        const matrix = placementMatrix(p[2], [p[3], p[4], p[5]]);
        return tgeo.composite(solidName, type.toLowerCase() as 'union' | 'subtraction' | 'intersection', left, right, null, matrix);
      }
      default:
        throw new Error(`solid type ${type} is not supported; drawn as a 10 µm placeholder`);
    }
  };

  const placementMatrix = (rot: string, pos: [string, string, string]): TGeoMatrix => {
    const frame = rotations.get(rot);
    if (!frame && rot !== 'R0' && rot !== '0') warn(`unknown rotation "${rot}", using identity`);
    // Frame rotation (Geant4 G4PVPlacement convention); the object is rotated by its inverse (= transpose).
    const object = frame ? [frame[0], frame[3], frame[6], frame[1], frame[4], frame[7], frame[2], frame[5], frame[8]] : null;
    return tgeo.matrix([len(pos[0]), len(pos[1]), len(pos[2])], object);
  };

  const rotation = (p: string[]): number[] => {
    if (p.length === 3) {
      // rotateX, then rotateY, then rotateZ (CLHEP left-multiplies): R = Rz·Ry·Rx.
      return multiply3(multiply3(axisRotation('z', ang(p[2]) * DEG), axisRotation('y', ang(p[1]) * DEG)), axisRotation('x', ang(p[0]) * DEG));
    }
    if (p.length === 6) {
      // Polar angles (theta, phi) of the rotated x, y and z axes: they are the matrix columns.
      const axis = (theta: number, phi: number): number[] => [Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta)];
      const [x, y, z] = [0, 2, 4].map((k) => axis(ang(p[k]) * DEG, ang(p[k + 1]) * DEG));
      return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
    }
    if (p.length === 9) {
      return p.map(value);
    }
    throw new Error(`:ROTM needs 3, 6 or 9 values, got ${p.length}`);
  };

  const lines = text.split(/\r?\n/);
  lines.forEach((raw, lineIndex) => {
    const w = words(raw);
    if (w.length === 0 || !w[0].startsWith(':')) return;
    const tag = w[0].toUpperCase();
    try {
      switch (tag) {
        case ':P':
        case ':PS':
          params.set(w[1], w.slice(2).join(' '));
          break;
        case ':ROTM':
          rotations.set(w[1], rotation(w.slice(2)));
          break;
        case ':SOLID':
          try {
            solids.set(w[1], solid(w[1], w[2], w.slice(3)));
          } catch (error) {
            warn(`line ${lineIndex + 1} :SOLID ${w[1]}: ${(error as Error).message}`);
            solids.set(w[1], tgeo.box(w[1], 0.001, 0.001, 0.001));
          }
          break;
        case ':ELEM':
          // :ELEM name symbol Z A
          elements.set(w[1], { z: value(w[3]), a: value(w[4]) });
          break;
        case ':MATE':
          // :MATE name Z A density
          materials.set(w[1], { name: w[1], z: value(w[2]), a: value(w[3]), density: value(w[4]) });
          break;
        case ':MIXT':
        case ':MIXT_BY_WEIGHT':
        case ':MIXT_BY_NATOMS':
        case ':MIXT_BY_VOLUME': {
          // :MIXT name density ncomponents (component fraction)*
          const n = value(w[3]);
          let total = 0;
          let z = 0;
          let a = 0;
          for (let k = 0; k < n; k++) {
            const part = elements.get(w[4 + 2 * k]) ?? materials.get(w[4 + 2 * k]);
            const f = value(w[5 + 2 * k]) * (tag === ':MIXT_BY_NATOMS' ? part?.a ?? 1 : 1);
            if (!part) continue;
            total += f;
            z += f * part.z;
            a += f * part.a;
          }
          materials.set(w[1], { name: w[1], z: total ? z / total : 0, a: total ? a / total : 0, density: value(w[2]) });
          break;
        }
        case ':VOLU': {
          // :VOLU name solid material   or   :VOLU name TYPE params... material
          const material = materials.get(w[w.length - 1]) ?? null;
          let shape = solids.get(w[2]);
          if (!shape) {
            try {
              shape = solid(w[1], w[2], w.slice(3, -1));
            } catch (error) {
              warn(`line ${lineIndex + 1} :VOLU ${w[1]}: ${(error as Error).message}`);
              shape = tgeo.box(w[1], 0.001, 0.001, 0.001);
            }
          }
          volumes.set(w[1], tgeo.volume(w[1], shape, material));
          break;
        }
        case ':PLACE':
          // :PLACE volume copyNo parent rotm x y z
          placements.push({ volume: w[1], copy: value(w[2]), parent: w[3], rot: w[4], pos: [w[5] ?? '0', w[6] ?? '0', w[7] ?? '0'] });
          children.add(w[1]);
          break;
        case ':VIS':
          if (w[2]?.toUpperCase() === 'OFF') {
            const v = volumes.get(w[1]);
            if (v) v.fGeoAtt &= ~4; // kVisThis
          }
          break;
        default:
          break; // :COLOUR, :CHECK_OVERLAPS, :ISOT... don't change shapes or placements.
      }
    } catch (error) {
      warn(`line ${lineIndex + 1} ${tag}: ${(error as Error).message}`);
    }
  });

  for (const p of placements) {
    const volume = volumes.get(p.volume);
    const parent = volumes.get(p.parent);
    if (!volume || !parent) {
      warn(`:PLACE ${p.volume} in ${p.parent}: unknown ${volume ? 'parent' : 'volume'}`);
      continue;
    }
    try {
      tgeo.addNode(parent, volume, `${p.volume}_${p.copy}`, p.copy, placementMatrix(p.rot, p.pos));
      nodeCount++;
    } catch (error) {
      warn(`:PLACE ${p.volume}: ${(error as Error).message}`);
    }
  }

  // The world is the one volume never placed inside another.
  const roots = [...volumes.keys()].filter((v) => !children.has(v));
  const world = volumes.get(roots.find((r) => volumes.get(r)?.fNodes) ?? roots[0] ?? '');
  if (!world) {
    throw new Error('no :VOLU found - is this a Geant4 text geometry file?');
  }
  if (roots.length > 1) {
    warn(`${roots.length} unplaced volumes; drawing "${world.fName}" as the world`);
  }
  return { geo: tgeo.manager(name, world), warnings, stats: { solids: solids.size, volumes: volumes.size, nodes: nodeCount } };
}
