const fakeFiles: Record<string, { fKeys: Array<{ fName: string; fClassName: string; fCycle: number }>; objects?: Record<string, unknown> }> = {};

jest.mock('jsroot/io', () => ({
  openFile: jest.fn(async (source: string) => {
    const file = fakeFiles[source];
    if (!file) throw new Error(`no fake file ${source}`);
    return { fKeys: file.fKeys, readObject: async (key: string) => file.objects?.[key] };
  }),
}));

import { Mesh } from 'three';
import {
  classifyByName,
  classifyFile,
  classifyJson,
  classifyRootKeys,
  GeometryCandidate,
  geometryFormatOf,
  pickGeometry,
  readSimGeometryInfo,
  runStem,
} from '../src/loaders/geometry/detect';
import { parseG4TextGeometry } from '../src/loaders/geometry/g4-text-geometry';
import { parseMeshFile } from '../src/loaders/geometry/mesh-formats';

const SHA = '2bcda87c290b7cb5b8e2a6a5472a5f9e023e7ff3';

describe('file classification', () => {
  it('recognises PIONEER outputs by name', () => {
    expect(classifyByName('runs/michel_sim.root').kind).toBe('sim');
    expect(classifyByName('michel_rec.root').kind).toBe('reco');
    expect(classifyByName('test_hst_true.root').kind).toBe('histograms');
    expect(classifyByName('baseline_geometry.gdml')).toEqual({ kind: 'geometry', format: 'gdml' });
    expect(classifyByName('pienux.tg')).toEqual({ kind: 'geometry', format: 'tg' });
    expect(classifyByName('polyhedronisme-C500du6I.OBJ')).toEqual({ kind: 'geometry', format: 'obj' });
    expect(classifyByName('baseline_geometry.root').kind).toBe('unknown'); // needs a look inside
    expect(classifyByName('notes.txt').note).toMatch(/Not a file type/);
  });

  it('looks inside .root files whose name does not say', async () => {
    expect(classifyRootKeys([{ fName: 'PIONEER', fClassName: 'TGeoManager' }])).toEqual({ kind: 'geometry', format: 'root' });
    expect(classifyRootKeys([{ fName: 'sim', fClassName: 'ROOT::RNTuple' }]).kind).toBe('sim');
    expect(classifyRootKeys([{ fName: 'rec', fClassName: 'ROOT::RNTuple' }]).kind).toBe('reco');
    expect(classifyRootKeys([{ fName: 'h1', fClassName: 'TH1D' }, { fName: 'StreamerInfo', fClassName: 'TList' }]).kind).toBe('histograms');
    expect(classifyRootKeys([{ fName: 'T', fClassName: 'TTree' }]).note).toMatch(/TTree/);

    fakeFiles['geo.root'] = { fKeys: [{ fName: 'PIONEER', fClassName: 'TGeoManager', fCycle: 1 }] };
    await expect(classifyFile('geo.root', 'baseline_geometry.root')).resolves.toEqual({ kind: 'geometry', format: 'root' });
  });

  it('explains that a geometry-build JSON config must be built first', () => {
    const config = JSON.stringify({ mother: {}, target: {}, calorimeter: {} });
    expect(classifyJson(config)).toMatchObject({ kind: 'geometry-config', note: expect.stringMatching(/geometry-build/) });
    expect(classifyJson('{"a":1}').kind).toBe('unknown');
    expect(classifyJson('not json').kind).toBe('unknown');
  });

  it('strips directories, extensions and PIONEER suffixes from run names', () => {
    expect(runStem('a/b/michel_sim.root')).toBe('michel');
    expect(runStem('baseline_geometry_raw.gdml')).toBe('baseline_geometry');
    expect(geometryFormatOf('x/y.glb')).toBe('glb');
    expect(geometryFormatOf('michel_sim.root')).toBe('root');
    expect(geometryFormatOf('notes.txt')).toBeNull();
  });
});

describe('pairing a simulation with its geometry', () => {
  const bundled: GeometryCandidate = { id: 'bundled', label: 'PIONEER Default LYSO', sha1: SHA, fileName: 'default-lyso.root', isDefault: true };
  const userGdml: GeometryCandidate = { id: 'gdml', label: 'my geometry', sha1: 'f'.repeat(40), fileName: 'baseline_geometry.gdml' };
  const userRoot: GeometryCandidate = { id: 'root', label: 'my root geometry', fileName: 'baseline_geometry.root' };

  it('prefers the geometry with the same SHA1', () => {
    expect(pickGeometry({ geometrySha1: 'f'.repeat(40), gdmlSha1: null, gdmlPath: 'other.gdml' }, [bundled, userGdml])).toEqual({ candidate: userGdml, reason: 'sha1', uncertain: false });
    expect(pickGeometry({ geometrySha1: SHA, gdmlSha1: null, gdmlPath: 'baseline_geometry.gdml' }, [bundled, userGdml, userRoot]).candidate).toBe(bundled);
    // The same build opened by the user wins over the bundled copy.
    const sameBuild = { ...userGdml, sha1: SHA };
    expect(pickGeometry({ geometrySha1: SHA, gdmlSha1: null, gdmlPath: null }, [bundled, sameBuild]).candidate).toBe(sameBuild);
  });

  it('falls back to the recorded GDML file name, then to the bundled default', () => {
    const sim = { geometrySha1: 'a'.repeat(40), gdmlSha1: null, gdmlPath: '/work/baseline_geometry.gdml' };
    expect(pickGeometry(sim, [bundled, userRoot])).toEqual({ candidate: userRoot, reason: 'file-name', uncertain: false });
    expect(pickGeometry(sim, [bundled, { ...userGdml, fileName: 'other.gdml' }])).toEqual({ candidate: bundled, reason: 'default', uncertain: true });
    expect(pickGeometry(null, [userRoot])).toEqual({ candidate: userRoot, reason: 'only', uncertain: false });
    expect(pickGeometry(null, []).reason).toBe('none');
  });

  it('reads the geometry a simulation recorded from its PIGeoHeader', async () => {
    fakeFiles['sim.root'] = {
      fKeys: [
        { fName: 'sim', fClassName: 'ROOT::RNTuple', fCycle: 1 },
        { fName: 'GeoHeader', fClassName: 'PIGeoHeader', fCycle: 1 },
      ],
      objects: { 'GeoHeader;1': { fGeometrySHA1: SHA.toUpperCase(), fGDMLSHA1: '85B5', fGDMLPath: 'baseline_geometry.gdml' } },
    };
    await expect(readSimGeometryInfo('sim.root')).resolves.toEqual({ geometrySha1: SHA, gdmlSha1: '85b5', gdmlPath: 'baseline_geometry.gdml' });
    fakeFiles['old.root'] = { fKeys: [{ fName: 'sim', fClassName: 'ROOT::RNTuple', fCycle: 1 }] };
    await expect(readSimGeometryInfo('old.root')).resolves.toEqual({ geometrySha1: null, gdmlSha1: null, gdmlPath: null });
  });
});

describe('Geant4 text geometry', () => {
  const tg = `
// PIENU-style dump
:P HALF 5
:ELEM Hydrogen H 1 1.008
:ELEM Carbon C 6 12.011
:MIXT Scint 1.032 2 Hydrogen 0.085 Carbon 0.915
:MATE Galactic 1 1.008 1e-25
:ROTM R0 0 0 0
:ROTM RZ90 0 0 90
:SOLID world BOX 1000 1000 1000
:SOLID slab BOX $HALF*2 5 1*cm
:SOLID pipe TUBS 0 20 50 0 180
:SOLID cut SUBTRACTION slab pipe R0 0 0 0
:VOLU world world Galactic
:VOLU "slab" cut Scint
:VOLU pipe pipe Scint
:VOLU counter BOX 1 2 3 Scint
:PLACE slab 1 world RZ90 10 0 0
:PLACE pipe 3 world R0 0 0 -100
:PLACE counter 7 slab R0 0 0 0
:VIS counter OFF
`;

  it('reads parameters, units, solids, booleans and placements', () => {
    const { geo, warnings, stats } = parseG4TextGeometry(tg);
    expect(warnings).toEqual([]);
    expect(stats).toEqual({ solids: 4, volumes: 4, nodes: 3 });
    const top = geo.fMasterVolume;
    expect(top.fName).toBe('world');
    const [slab, pipe] = top.fNodes!.arr;
    expect(slab.fName).toBe('slab_1');
    expect(slab.fVolume.fShape._typename).toBe('TGeoCompositeShape');
    const left = (slab.fVolume.fShape['fNode'] as { fLeft: { fDX: number; fDZ: number } }).fLeft;
    expect(left.fDX).toBeCloseTo(1); // $HALF*2 = 10 mm half length
    expect(left.fDZ).toBeCloseTo(1); // 1*cm
    expect(slab.fMatrix!.fTranslation).toEqual([1, 0, 0]);
    // Frame rotated +90° about z: the object is rotated by -90°.
    const r = slab.fMatrix!.fRotationMatrix.map((v) => Math.round(v));
    expect([r[0], r[1], r[3], r[4]]).toEqual([0, 1, -1, 0]);
    expect(pipe.fVolume.fShape).toMatchObject({ _typename: 'TGeoTubeSeg', fRmax: 2, fDz: 5, fPhi1: 0, fPhi2: 180 });
    const counter = slab.fVolume.fNodes!.arr[0];
    expect(counter.fName).toBe('counter_7');
    expect(counter.fVolume.fGeoAtt & 4).toBe(0);
    const scint = (pipe.fVolume.fMedium as { fMaterial: { fZ: number; fDensity: number } }).fMaterial;
    expect(scint.fZ).toBeCloseTo(0.085 * 1 + 0.915 * 6);
    expect(scint.fDensity).toBeCloseTo(1.032);
  });

  it('warns about unknown solids and placements without failing', () => {
    const { warnings, stats } = parseG4TextGeometry(`:SOLID w BOX 10 10 10\n:VOLU w w X\n:SOLID odd HYPE 1 2 3\n:VOLU odd odd X\n:PLACE odd 1 w R0 0 0 0\n:PLACE ghost 1 w R0 0 0 0`);
    expect(stats.nodes).toBe(1);
    expect(warnings.join('\n')).toMatch(/HYPE is not supported/);
    expect(warnings.join('\n')).toMatch(/ghost in w: unknown volume/);
  });

  it('rejects text that has no volumes', () => {
    expect(() => parseG4TextGeometry('hello')).toThrow(/no :VOLU/);
  });
});

describe('mesh files', () => {
  it('reads an OBJ tiling and scales it to mm', async () => {
    const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 2 4\n';
    const group = await parseMeshFile(obj, 'obj', 'tiling', 150);
    const meshes: Mesh[] = [];
    group.traverse((n) => n instanceof Mesh && meshes.push(n));
    expect(group.name).toBe('tiling');
    expect(meshes).toHaveLength(1);
    expect(group.children[0].scale.x).toBe(150);
  });

  it('reads an ASCII STL', async () => {
    const stl = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n';
    const group = await parseMeshFile(stl, 'stl', 'part');
    const mesh = group.children[0] as Mesh;
    expect(mesh.geometry.getAttribute('position').count).toBe(3);
  });
});
