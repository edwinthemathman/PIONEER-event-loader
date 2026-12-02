/**
 * Builds TGeo objects in the plain-object layout jsroot reads from a ROOT
 * file (`_typename` plus ROOT's field names), so geometry parsed from GDML,
 * Geant4 text geometry or a simulation's GeoHeader goes through exactly the
 * same jsroot build as a TGeoManager .root file (ImportManager.buildFromGeo).
 *
 * All lengths here are centimetres and all angles degrees, ROOT's own units.
 */

/** ROOT's TGeoAtt bits as found on every volume and node of real PIONEER .root geometry. */
export const GEO_ATT_VISIBLE = 3084;

export interface TGeoShape {
  _typename: string;
  fName: string;
  fShapeId: number;
  fShapeBits: number;
  fDX: number;
  fDY: number;
  fDZ: number;
  fOrigin: number[];
  [field: string]: unknown;
}

export interface TGeoMatrix {
  _typename: 'TGeoHMatrix';
  fName: string;
  fTranslation: number[];
  fRotationMatrix: number[];
  fScale: number[];
}

export interface TGeoMaterialInfo {
  name: string;
  /** Effective atomic number (mass-weighted for mixtures). */
  z: number;
  /** Effective atomic mass, g/mole. */
  a: number;
  /** g/cm3. */
  density: number;
}

export interface TGeoVolume {
  _typename: 'TGeoVolume' | 'TGeoVolumeAssembly';
  fName: string;
  fGeoAtt: number;
  fLineColor: number;
  fLineStyle: number;
  fLineWidth: number;
  fFillColor: number;
  fFillStyle: number;
  fNodes: { _typename: 'TObjArray'; arr: TGeoNode[] } | null;
  fShape: TGeoShape;
  fMedium: unknown;
  fNumber: number;
  fTransparency: number;
}

export interface TGeoNode {
  _typename: 'TGeoNodeMatrix';
  fName: string;
  fGeoAtt: number;
  fVolume: TGeoVolume;
  fMother: TGeoVolume;
  fNumber: number;
  fMatrix: TGeoMatrix | null;
}

export interface TGeoManagerLike {
  _typename: 'TGeoManager';
  fName: string;
  fTitle: string;
  fMasterVolume: TGeoVolume;
}

function shape(typename: string, name: string, half: [number, number, number], fields: Record<string, unknown>, origin: number[] = [0, 0, 0]): TGeoShape {
  return { _typename: typename, fName: name, fShapeId: 256, fShapeBits: 1024, fDX: half[0], fDY: half[1], fDZ: half[2], fOrigin: origin, ...fields };
}

const fullCircle = (dphi: number): boolean => Math.abs(dphi) >= 360 - 1e-9;

export const tgeo = {
  box(name: string, dx: number, dy: number, dz: number): TGeoShape {
    return shape('TGeoBBox', name, [dx, dy, dz], {});
  },

  /** Tube (or tube segment when dphi < 360), half-length dz. */
  tube(name: string, rmin: number, rmax: number, dz: number, phi1 = 0, dphi = 360): TGeoShape {
    if (fullCircle(dphi)) {
      return shape('TGeoTube', name, [rmax, rmax, dz], { fRmin: rmin, fRmax: rmax, fDz: dz });
    }
    return shape('TGeoTubeSeg', name, [rmax, rmax, dz], { fRmin: rmin, fRmax: rmax, fDz: dz, fPhi1: phi1, fPhi2: phi1 + dphi });
  },

  cone(name: string, dz: number, rmin1: number, rmax1: number, rmin2: number, rmax2: number, phi1 = 0, dphi = 360): TGeoShape {
    const r = Math.max(rmax1, rmax2);
    const fields: Record<string, unknown> = { fDz: dz, fRmin1: rmin1, fRmax1: rmax1, fRmin2: rmin2, fRmax2: rmax2 };
    if (fullCircle(dphi)) {
      return shape('TGeoCone', name, [r, r, dz], fields);
    }
    return shape('TGeoConeSeg', name, [r, r, dz], { ...fields, fPhi1: phi1, fPhi2: phi1 + dphi });
  },

  sphere(name: string, rmin: number, rmax: number, theta1 = 0, theta2 = 180, phi1 = 0, phi2 = 360): TGeoShape {
    return shape('TGeoSphere', name, [rmax, rmax, rmax], {
      fRmin: rmin,
      fRmax: rmax,
      fTheta1: theta1,
      fTheta2: theta2,
      fPhi1: phi1,
      fPhi2: phi2,
      fNz: Math.max(1, Math.round((12 * (theta2 - theta1)) / 180)),
      fNseg: Math.max(1, Math.round((20 * (phi2 - phi1)) / 360)),
    });
  },

  /** Polycone; with `nedges` a polygonal TGeoPgon. */
  pcon(name: string, phi1: number, dphi: number, z: number[], rmin: number[], rmax: number[], nedges?: number): TGeoShape {
    const r = Math.max(0, ...rmax);
    const zmin = Math.min(...z);
    const zmax = Math.max(...z);
    const fields: Record<string, unknown> = { fNz: z.length, fPhi1: phi1, fDphi: dphi, fRmin: rmin, fRmax: rmax, fZ: z };
    if (nedges !== undefined) {
      fields['fNedges'] = nedges;
    }
    return shape(nedges !== undefined ? 'TGeoPgon' : 'TGeoPcon', name, [r, r, (zmax - zmin) / 2], fields, [0, 0, (zmax + zmin) / 2]);
  },

  xtru(name: string, x: number[], y: number[], z: number[], scale: number[], x0: number[], y0: number[]): TGeoShape {
    let maxX = 0;
    let maxY = 0;
    z.forEach((_, i) => {
      for (let v = 0; v < x.length; v++) {
        maxX = Math.max(maxX, Math.abs(x[v] * scale[i] + x0[i]));
        maxY = Math.max(maxY, Math.abs(y[v] * scale[i] + y0[i]));
      }
    });
    const zmin = Math.min(...z);
    const zmax = Math.max(...z);
    return shape('TGeoXtru', name, [maxX, maxY, (zmax - zmin) / 2], { fNvert: x.length, fNz: z.length, fZcurrent: 0, fX: x, fY: y, fZ: z, fScale: scale, fX0: x0, fY0: y0 }, [0, 0, (zmax + zmin) / 2]);
  },

  trd(name: string, dx1: number, dx2: number, dy1: number, dy2: number, dz: number): TGeoShape {
    return shape('TGeoTrd2', name, [Math.max(dx1, dx2), Math.max(dy1, dy2), dz], { fDx1: dx1, fDx2: dx2, fDy1: dy1, fDy2: dy2, fDz: dz });
  },

  eltu(name: string, a: number, b: number, dz: number): TGeoShape {
    return shape('TGeoEltu', name, [a, b, dz], { fRmin: a, fRmax: b, fDz: dz });
  },

  torus(name: string, r: number, rmin: number, rmax: number, phi1 = 0, dphi = 360): TGeoShape {
    return shape('TGeoTorus', name, [r + rmax, r + rmax, rmax], { fR: r, fRmin: rmin, fRmax: rmax, fPhi1: phi1, fDphi: dphi });
  },

  /** Parallelepiped; alpha/theta/phi in degrees. */
  para(name: string, dx: number, dy: number, dz: number, alpha: number, theta: number, phi: number): TGeoShape {
    const d = Math.PI / 180;
    const txy = Math.tan(alpha * d);
    const txz = Math.tan(theta * d) * Math.cos(phi * d);
    const tyz = Math.tan(theta * d) * Math.sin(phi * d);
    return shape('TGeoPara', name, [dx + Math.abs(txy * dy) + Math.abs(txz * dz), dy + Math.abs(tyz * dz), dz], { fX: dx, fY: dy, fZ: dz, fAlpha: alpha, fTheta: theta, fPhi: phi, fTxy: txy, fTxz: txz, fTyz: tyz });
  },

  /** Eight (x, y) corners, the first four at -dz and the last four at +dz. */
  arb8(name: string, dz: number, xy: Array<[number, number]>): TGeoShape {
    const mx = Math.max(...xy.map((p) => Math.abs(p[0])));
    const my = Math.max(...xy.map((p) => Math.abs(p[1])));
    return shape('TGeoArb8', name, [mx, my, dz], { fDz: dz, fXY: xy });
  },

  tessellated(name: string, vertices: Array<[number, number, number]>, facets: number[][]): TGeoShape {
    const m = [0, 1, 2].map((k) => Math.max(1e-9, ...vertices.map((v) => Math.abs(v[k]))));
    return shape('TGeoTessellated', name, [m[0], m[1], m[2]], {
      fVertices: vertices.map((v) => ({ fVec: v })),
      fFacets: facets.map((f) => ({ fNvert: f.length, fIvert: f })),
    });
  },

  composite(name: string, op: 'union' | 'subtraction' | 'intersection', left: TGeoShape, right: TGeoShape, leftMat: TGeoMatrix | null, rightMat: TGeoMatrix | null): TGeoShape {
    const typename = op === 'union' ? 'TGeoUnion' : op === 'subtraction' ? 'TGeoSubtraction' : 'TGeoIntersection';
    const half: [number, number, number] =
      op === 'union' ? [Math.max(left.fDX, right.fDX), Math.max(left.fDY, right.fDY), Math.max(left.fDZ, right.fDZ)] : [left.fDX, left.fDY, left.fDZ];
    return shape('TGeoCompositeShape', name, half, { fNode: { _typename: typename, fLeft: left, fRight: right, fLeftMat: leftMat, fRightMat: rightMat } });
  },

  /** A transform: `rotation` is a row-major 3x3 (global = R * local + t), or null for none. */
  matrix(translation: [number, number, number], rotation: number[] | null): TGeoMatrix {
    return { _typename: 'TGeoHMatrix', fName: '', fTranslation: translation, fRotationMatrix: rotation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1], fScale: [1, 1, 1] };
  },

  volume(name: string, geoShape: TGeoShape, material: TGeoMaterialInfo | null, assembly = false): TGeoVolume {
    return {
      _typename: assembly ? 'TGeoVolumeAssembly' : 'TGeoVolume',
      fName: name,
      fGeoAtt: GEO_ATT_VISIBLE,
      fLineColor: 1,
      fLineStyle: 1,
      fLineWidth: 1,
      fFillColor: 19,
      fFillStyle: 1001,
      fNodes: null,
      fShape: geoShape,
      fMedium: material
        ? {
            _typename: 'TGeoMedium',
            fName: material.name,
            fMaterial: {
              _typename: 'TGeoMaterial',
              fName: material.name,
              fZ: material.z,
              fA: material.a,
              fDensity: material.density,
              // ROOT draws thin media (air, gas, honeycomb) 60% transparent.
              fFillStyle: material.density < 0.1 ? 3060 : 1001,
              fFillColor: 19,
            },
          }
        : null,
      fNumber: 0,
      fTransparency: -1,
    };
  },

  addNode(mother: TGeoVolume, child: TGeoVolume, name: string, copy: number, matrix: TGeoMatrix | null): TGeoNode {
    const node: TGeoNode = { _typename: 'TGeoNodeMatrix', fName: name, fGeoAtt: GEO_ATT_VISIBLE, fVolume: child, fMother: mother, fNumber: copy, fMatrix: matrix };
    if (!mother.fNodes) {
      mother.fNodes = { _typename: 'TObjArray', arr: [] };
    }
    mother.fNodes.arr.push(node);
    return node;
  },

  manager(name: string, top: TGeoVolume): TGeoManagerLike {
    return { _typename: 'TGeoManager', fName: name, fTitle: name, fMasterVolume: top };
  },
};

/** Row-major 3x3 product a * b. */
export function multiply3(a: number[], b: number[]): number[] {
  const r = new Array<number>(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
  }
  return r;
}

/** Active rotation about x, y or z by `angle` radians (row-major). */
export function axisRotation(axis: 'x' | 'y' | 'z', angle: number): number[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
