import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { gdmlSha1, parseGdml } from '../src/loaders/geometry/gdml-parser';
import { GdmlEvaluator } from '../src/loaders/geometry/expression';
import { parseXml } from '../src/loaders/geometry/xml';
import { TGeoNode, TGeoVolume } from '../src/loaders/geometry/tgeo';

const wrap = (body: { define?: string; materials?: string; solids?: string; structure: string; world?: string }, trailer = ''): string => `<?xml version="1.0"?>
<gdml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <define>${body.define ?? ''}</define>
  <materials>${body.materials ?? ''}</materials>
  <solids>${body.solids ?? ''}</solids>
  <structure>${body.structure}</structure>
  <setup name="default" version="1.0"><world ref="${body.world ?? 'world'}"/></setup>
</gdml>
${trailer}`;

const WORLD_SOLID = '<box name="world_box" x="1000" y="1000" z="1000"/>';
const world = (daughters: string): string => `<volume name="world"><solidref ref="world_box"/>${daughters}</volume>`;

/** Matches numbers (and arrays of numbers) to 9 decimals. */
function near(expected: Record<string, unknown>): Record<string, unknown> {
  const approx = (v: unknown): unknown => (typeof v === 'number' ? expect.closeTo(v, 9) : Array.isArray(v) ? v.map(approx) : v);
  return Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, approx(v)]));
}

function nodes(volume: TGeoVolume): TGeoNode[] {
  return volume.fNodes?.arr ?? [];
}

describe('XML reader', () => {
  it('reads elements, attributes, entities and comments', () => {
    const doc = parseXml('<?xml version="1.0"?><a x="1 &amp; 2"><b/><!-- note --><c y=\'q\'>text</c></a>');
    expect(doc.root.name).toBe('a');
    expect(doc.root.attrs['x']).toBe('1 & 2');
    expect(doc.root.children.map((c) => c.name)).toEqual(['b', 'c']);
    expect(doc.root.children[1].text).toBe('text');
    expect(doc.comments).toEqual([' note ']);
  });

  it('rejects unbalanced tags', () => {
    expect(() => parseXml('<a><b></a>')).toThrow(/does not close/);
  });
});

describe('GDML expressions', () => {
  it('evaluates arithmetic, functions, units and defined names', () => {
    const e = new GdmlEvaluator();
    e.define('half', 2.5);
    expect(e.evaluate('2*pi')).toBeCloseTo(2 * Math.PI);
    expect(e.evaluate('-half^2 + (1+1)*3')).toBeCloseTo(-6.25 + 6);
    expect(e.evaluate('10*cm')).toBe(100);
    expect(e.evaluate('sin(30*deg)')).toBeCloseTo(0.5);
    expect(e.evaluate('1e-3')).toBe(0.001);
    expect(() => e.evaluate('nope*2')).toThrow(/unknown name/);
  });
});

describe('parseGdml', () => {
  it('converts every length to cm and every angle to degrees', () => {
    const gdml = wrap({
      define: '<constant name="L" value="20"/><quantity name="R" value="3" unit="cm"/>',
      solids:
        WORLD_SOLID +
        '<box name="b" x="L" y="4" z="6" lunit="cm"/>' +
        '<tube name="t" rmin="1" rmax="R" z="10" deltaphi="90" aunit="deg"/>' +
        '<cone name="c" rmin1="0" rmax1="5" rmin2="0" rmax2="2" z="8" startphi="0" deltaphi="2*pi"/>' +
        '<sphere name="s" rmin="0" rmax="10" deltatheta="90" aunit="deg"/>' +
        '<polycone name="p" startphi="0" deltaphi="360" aunit="deg" lunit="cm"><zplane z="-1" rmin="0" rmax="2"/><zplane z="3" rmin="0" rmax="4"/></polycone>' +
        '<polyhedra name="h" startphi="0" deltaphi="360" numsides="6" aunit="deg"><zplane z="0" rmin="0" rmax="10"/><zplane z="10" rmin="0" rmax="10"/></polyhedra>' +
        '<xtru name="x" lunit="cm"><twoDimVertex x="0" y="0"/><twoDimVertex x="1" y="0"/><twoDimVertex x="0" y="1"/>' +
        '<section zOrder="1" zPosition="5" xOffset="0" yOffset="0" scalingFactor="2"/><section zOrder="0" zPosition="1" xOffset="0" yOffset="0" scalingFactor="1"/></xtru>' +
        '<trd name="d" x1="2" x2="4" y1="6" y2="8" z="10"/>' +
        '<eltube name="e" dx="1" dy="2" dz="3"/>' +
        '<torus name="o" rmin="0" rmax="1" rtor="10" startphi="0" deltaphi="360" aunit="deg"/>',
      structure:
        ['b', 't', 'c', 's', 'p', 'h', 'x', 'd', 'e', 'o'].map((n) => `<volume name="v${n}"><solidref ref="${n}"/></volume>`).join('') +
        world(['b', 't', 'c', 's', 'p', 'h', 'x', 'd', 'e', 'o'].map((n, i) => `<physvol copynumber="${i}"><volumeref ref="v${n}"/></physvol>`).join('')),
    });
    const { geo, warnings } = parseGdml(gdml);
    expect(warnings).toEqual([]);
    const shapes = Object.fromEntries(nodes(geo.fMasterVolume).map((n) => [n.fVolume.fName.slice(1), n.fVolume.fShape]));
    expect(shapes['b']).toMatchObject(near({ _typename: 'TGeoBBox', fDX: 10, fDY: 2, fDZ: 3 }));
    expect(shapes['t']).toMatchObject(near({ _typename: 'TGeoTubeSeg', fRmin: 0.1, fRmax: 3, fDz: 0.5, fPhi1: 0, fPhi2: 90 }));
    expect(shapes['c']).toMatchObject(near({ _typename: 'TGeoCone', fDz: 0.4, fRmax1: 0.5, fRmax2: 0.2 }));
    expect(shapes['s']).toMatchObject(near({ _typename: 'TGeoSphere', fRmax: 1, fTheta1: 0, fTheta2: 90, fPhi2: 360 }));
    expect(shapes['p']).toMatchObject(near({ _typename: 'TGeoPcon', fNz: 2, fZ: [-1, 3], fRmax: [2, 4], fDphi: 360 }));
    expect(shapes['h']).toMatchObject(near({ _typename: 'TGeoPgon', fNedges: 6, fZ: [0, 1] }));
    expect(shapes['x']).toMatchObject(near({ _typename: 'TGeoXtru', fNvert: 3, fZ: [1, 5], fScale: [1, 2], fX: [0, 1, 0] }));
    expect(shapes['d']).toMatchObject(near({ _typename: 'TGeoTrd2', fDx1: 0.1, fDx2: 0.2, fDy1: 0.3, fDy2: 0.4, fDz: 0.5 }));
    expect(shapes['e']).toMatchObject(near({ _typename: 'TGeoEltu', fRmin: 0.1, fRmax: 0.2, fDz: 0.3 }));
    expect(shapes['o']).toMatchObject(near({ _typename: 'TGeoTorus', fR: 1, fRmax: 0.1 }));
  });

  it('places daughters with the Geant4 rotation convention and keeps physvol names', () => {
    const gdml = wrap({
      define: '<position name="p1" x="1" y="2" z="3" unit="cm"/><rotation name="r1" z="90" unit="deg"/>',
      solids: WORLD_SOLID + '<box name="b" x="1" y="1" z="1"/>',
      structure:
        '<volume name="crystal"><solidref ref="b"/></volume>' +
        world(
          '<physvol name="crystal_7" copynumber="7"><volumeref ref="crystal"/><positionref ref="p1"/><rotationref ref="r1"/></physvol>' +
            '<physvol copynumber="8"><volumeref ref="crystal"/><position name="inline" x="10"/></physvol>',
        ),
    });
    const [first, second] = nodes(parseGdml(gdml).geo.fMasterVolume);
    expect(first.fName).toBe('crystal_7');
    expect(first.fNumber).toBe(7);
    expect(first.fMatrix?.fTranslation).toEqual([1, 2, 3]);
    // Frame rotated by +90° about z means the object is rotated by -90°: x → -y.
    const r = first.fMatrix!.fRotationMatrix;
    expect([r[0], r[1], r[3], r[4]].map((v) => Math.round(v))).toEqual([0, 1, -1, 0]);
    expect(second.fName).toBe('crystal_8');
    expect(second.fMatrix?.fTranslation).toEqual([1, 0, 0]);
    // Both nodes share one volume object, like ROOT.
    expect(first.fVolume).toBe(second.fVolume);
  });

  it('builds boolean solids with both operand placements', () => {
    const gdml = wrap({
      solids:
        WORLD_SOLID +
        '<box name="a" x="10" y="10" z="10"/><tube name="h" rmax="1" z="20"/>' +
        '<subtraction name="cut"><first ref="a"/><second ref="h"/><position name="cp" x="2" unit="mm"/><firstposition name="fp" y="1"/></subtraction>',
      structure: '<volume name="v"><solidref ref="cut"/></volume>' + world('<physvol><volumeref ref="v"/></physvol>'),
    });
    const shape = nodes(parseGdml(gdml).geo.fMasterVolume)[0].fVolume.fShape;
    expect(shape._typename).toBe('TGeoCompositeShape');
    const node = shape['fNode'] as { _typename: string; fLeft: { _typename: string }; fRight: { _typename: string }; fRightMat: { fTranslation: number[] }; fLeftMat: { fTranslation: number[] } };
    expect(node._typename).toBe('TGeoSubtraction');
    expect(node.fLeft._typename).toBe('TGeoBBox');
    expect(node.fRight._typename).toBe('TGeoTube');
    expect(node.fRightMat.fTranslation).toEqual([0.2, 0, 0]);
    expect(node.fLeftMat.fTranslation).toEqual([0, 0.1, 0]);
  });

  it('gives materials an effective Z and density for ROOT default colours', () => {
    const gdml = wrap({
      materials:
        '<element name="H" Z="1"><atom value="1.008"/></element><element name="O" Z="8"><atom value="16"/></element>' +
        '<material name="Water"><D value="1"/><composite n="2" ref="H"/><composite n="1" ref="O"/></material>' +
        '<material name="Al" Z="13"><D value="2.7" unit="g/cm3"/><atom value="26.98"/></material>' +
        '<material name="Air"><D value="0.0012"/><fraction n="1" ref="O"/></material>',
      solids: WORLD_SOLID + '<box name="b" x="1" y="1" z="1"/>',
      structure:
        '<volume name="w"><materialref ref="Water"/><solidref ref="b"/></volume><volume name="a"><materialref ref="Air"/><solidref ref="b"/></volume>' +
        `<volume name="world"><materialref ref="Al"/><solidref ref="world_box"/><physvol><volumeref ref="w"/></physvol><physvol><volumeref ref="a"/></physvol></volume>`,
    });
    const { geo, stats } = parseGdml(gdml);
    expect(stats.materials).toBe(3);
    const material = (v: TGeoVolume): { fZ: number; fDensity: number; fFillStyle: number } => (v.fMedium as { fMaterial: { fZ: number; fDensity: number; fFillStyle: number } }).fMaterial;
    expect(material(geo.fMasterVolume)).toMatchObject({ fZ: 13, fDensity: 2.7, fFillStyle: 1001 });
    const [water, air] = nodes(geo.fMasterVolume).map((n) => material(n.fVolume));
    expect(water.fZ).toBeCloseTo((2 * 1.008 * 1 + 16 * 8) / (2 * 1.008 + 16));
    expect(air.fFillStyle).toBe(3060);
  });

  it('reads the geometry SHA1 and ATAR box trailers PIONEER writes', () => {
    const sha = '2bcda87c290b7cb5b8e2a6a5472a5f9e023e7ff3';
    const gdml = wrap(
      { solids: WORLD_SOLID, structure: world('') },
      `<!-- ATAR BOX\n[-10.6, -10.6, -0.13] : [10.6, 10.6, 6.75]\n-->\n\n<!-- Geometry SHA1\n${sha}\n-->\n`,
    );
    const result = parseGdml(gdml);
    expect(result.sha1).toBe(sha);
    expect(result.atarBox).toEqual({ min: [-10.6, -10.6, -0.13], max: [10.6, 10.6, 6.75] });
    expect(gdmlSha1(gdml)).toBe(sha);
  });

  it('warns instead of failing on unsupported solids and external files', () => {
    const gdml = wrap({
      solids: WORLD_SOLID + '<hype name="weird" rmin="1" rmax="2" inst="0" outst="0" z="5"/>',
      structure: '<volume name="v"><solidref ref="weird"/></volume>' + world('<physvol><volumeref ref="v"/></physvol><physvol><file name="other.gdml"/></physvol>'),
    });
    const { geo, warnings } = parseGdml(gdml);
    expect(nodes(geo.fMasterVolume)).toHaveLength(1);
    expect(warnings.join('\n')).toMatch(/hype name="weird"/);
    expect(warnings.join('\n')).toMatch(/other\.gdml/);
  });

  it('rejects files that are not GDML or have no world', () => {
    expect(() => parseGdml('<html></html>')).toThrow(/not a GDML file/);
    expect(() => parseGdml(wrap({ solids: WORLD_SOLID, structure: world(''), world: 'missing' }))).toThrow(/"missing" is not defined/);
  });

  // The real baseline geometry is not committed (g4run/ is gitignored); check it when it's there.
  const baseline = resolve(__dirname, '../../../g4run/baseline_geometry.gdml');
  (existsSync(baseline) ? it : it.skip)('reads the real PIONEER baseline geometry with the names the display relies on', () => {
    const result = parseGdml(readFileSync(baseline, 'utf8'));
    expect(result.warnings).toEqual([]);
    expect(result.stats.nodes).toBe(11065);
    expect(result.sha1).toMatch(/^[0-9a-f]{40}$/);
    const names: string[] = [];
    const walk = (v: TGeoVolume): void => nodes(v).forEach((n) => (names.push(n.fName), walk(n.fVolume)));
    walk(result.geo.fMasterVolume);
    expect(names.filter((n) => /^atar_sandwich_layer_\d+_\d+$/.test(n))).toHaveLength(24);
    expect(names.some((n) => n.startsWith('atar_container_box'))).toBe(true);
    expect(names.filter((n) => /^crystal_\d+_\d+$/.test(n)).length).toBeGreaterThan(300);
  });
});
