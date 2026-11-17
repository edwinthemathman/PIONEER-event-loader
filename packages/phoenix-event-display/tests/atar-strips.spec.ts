import { InstancedMesh, Matrix4, Mesh, Object3D, BoxGeometry, MeshLambertMaterial, Vector3 } from 'three';
import {
  ATAR_STRIP_GEOMETRY,
  accumulateStripHits,
  buildAtarStripPlanes,
  decodePxlID,
  paintStripHits,
  stripCenter,
  stripEnergyFraction,
  stripShown,
} from '../src/loaders/objects/atar-strips';

jest.mock('jsroot/io', () => ({ openFile: jest.fn() }));
jest.mock('jsroot/geom', () => ({ build: jest.fn() }));
import { ImportManager } from '../src/managers/import-manager';

describe('decodePxlID', () => {
  it('decodes plane/layer/side/strip at the boundaries of the 48×100 layout', () => {
    expect(decodePxlID(100000)).toEqual({ plane: 0, layer: 0, side: 'front', strip: 0 });
    expect(decodePxlID(100199)).toEqual({ plane: 1, layer: 0, side: 'back', strip: 99 });
    expect(decodePxlID(100200)).toEqual({ plane: 2, layer: 1, side: 'front', strip: 0 });
    expect(decodePxlID(104799)).toEqual({ plane: 47, layer: 23, side: 'back', strip: 99 });
  });

  it('rejects IDs outside the ATAR strip range', () => {
    expect(decodePxlID(99999)).toBeNull();
    expect(decodePxlID(104800)).toBeNull();
    expect(decodePxlID(100000.5)).toBeNull();
  });
});

describe('stripCenter', () => {
  // Strip centres PIONEER's own reference notebook printed from the
  // simulation's GeoHeader (make-general-atar-event-display.ipynb).
  it.each([
    [100050, [0.1, 0.3, -0.0695]], // layer 0 front: strips along Y, +0.3 y stagger
    [100149, [-0.3, -0.1, 0.0695]], // layer 0 back: rotated −90°, strips along X, −0.3 x stagger
    [100251, [0.3, -0.3, 0.2185]], // layer 1 front: odd layer flips the stagger
  ])('places pxlID %i at the notebook-reported position', (pxlID, [x, y, z]) => {
    const { plane, strip } = decodePxlID(pxlID)!;
    const center = stripCenter(plane, strip);
    expect(center.x).toBeCloseTo(x, 6);
    expect(center.y).toBeCloseTo(y, 6);
    expect(center.z).toBeCloseTo(z, 6);
  });
});

describe('accumulateStripHits', () => {
  it('merges steps per strip (summed edep, earliest time, every track) and drops sub-threshold strips', () => {
    const strips = accumulateStripHits([
      { pxlID: 100050, edep: 0.2, time: 5, trackID: 1 },
      { pxlID: 100050, edep: 0.3, time: 2, trackID: 3 },
      { pxlID: 100149, edep: 0.0004, time: 1, trackID: 1 }, // below 1e-3 MeV total
      { pxlID: 42, edep: 1, time: 1, trackID: 1 }, // not an ATAR strip
    ]);

    expect([...strips.keys()]).toEqual([100050]);
    const strip = strips.get(100050)!;
    expect(strip.edep).toBeCloseTo(0.5);
    expect(strip.firstTime).toBe(2);
    expect(strip.trackIDs).toEqual(new Set([1, 3]));
  });

  it('keeps a strip while any of its species is shown, and drops it when every species is hidden', () => {
    const strips = accumulateStripHits([
      { pxlID: 100050, edep: 0.2, time: 5, trackID: 1, pdgid: 211 },
      { pxlID: 100050, edep: 0.3, time: 2, trackID: 3, pdgid: -13 },
    ]);
    const strip = strips.get(100050)!;
    expect(strip.pdgids).toEqual(new Set([211, -13]));
    expect(stripShown(strip, new Set([211]))).toBe(true);
    expect(stripShown(strip, new Set([211, -13]))).toBe(false);
    expect(stripShown({ pdgids: new Set() }, new Set([211]))).toBe(true);
  });

  it('maps energy on a log scale so faint strips still register', () => {
    expect(stripEnergyFraction(1, 1)).toBeCloseTo(1);
    expect(stripEnergyFraction(1e-3, 1)).toBeCloseTo(0);
    expect(stripEnergyFraction(0.03, 1)).toBeGreaterThan(0.4);
  });
});

describe('buildAtarStripPlanes / paintStripHits', () => {
  it('builds 48 hidden planes of 100 strips with per-plane materials', () => {
    const planes = buildAtarStripPlanes();
    expect(planes).toHaveLength(ATAR_STRIP_GEOMETRY.planes);
    expect(planes.every((p) => !p.visible)).toBe(true);
    const outline0 = planes[0].getObjectByName('StripOutline') as InstancedMesh;
    const outline1 = planes[1].getObjectByName('StripOutline') as InstancedMesh;
    expect(outline0.count).toBe(100);
    expect(outline0.material).not.toBe(outline1.material); // so one layer can be dimmed alone
  });

  it('paints only strips fired by the cutoff time, at their true positions, and dims strips a followed track never touched', () => {
    const planes = buildAtarStripPlanes();
    const strips = accumulateStripHits([
      { pxlID: 100050, edep: 0.5, time: 2, trackID: 1 },
      { pxlID: 100251, edep: 0.1, time: 9, trackID: 3 },
    ]);
    const hits0 = planes[0].getObjectByName('StripHits') as InstancedMesh;
    const hits2 = planes[2].getObjectByName('StripHits') as InstancedMesh;

    paintStripHits(planes, strips, 5);
    expect(hits0.count).toBe(1);
    expect(hits2.count).toBe(0); // fires at 9 ns, after the cutoff
    const m = new Matrix4();
    hits0.getMatrixAt(0, m);
    const position = new Vector3().setFromMatrixPosition(m);
    expect(position.x).toBeCloseTo(0.1);
    expect(position.z).toBeCloseTo(-0.0695);
    expect(hits0.userData['strips'][0].pxlID).toBe(100050);

    paintStripHits(planes, strips, null);
    expect(hits2.count).toBe(1);

    const bright = new Vector3();
    paintStripHits(planes, strips, null, null);
    hits2.instanceColor!.array.slice(0, 3).forEach((v, i) => bright.setComponent(i, v));
    paintStripHits(planes, strips, null, 1); // follow track 1: strip 100251 was track 3's only
    const dim = new Vector3();
    hits2.instanceColor!.array.slice(0, 3).forEach((v, i) => dim.setComponent(i, v));
    expect(dim.length()).toBeLessThan(bright.length() * 0.5);
  });
});

describe('ImportManager strip attachment', () => {
  it('parents strip planes under the AtarLayer they belong to when the geometry matches the baseline layout', async () => {
    // Real GDML: container at z +3.312 mm, layer n at container z
    // −3.312 + 0.288·n, so layer n sits at global z 0.288·n.
    const { build } = jest.requireMock('jsroot/geom') as { build: jest.Mock };
    build.mockImplementationOnce(() => {
      const root = new Object3D();
      const container = new Object3D();
      container.name = 'atar_container_box_666';
      container.position.z = 0.3312; // cm - the ×10 cm→mm scale applies on import
      for (let i = 0; i < 24; i++) {
        const layer = new Mesh(new BoxGeometry(2.12, 2.12, 0.028), new MeshLambertMaterial());
        layer.name = `atar_sandwich_layer_${i}_16000${i}`;
        layer.position.z = -0.3312 + i * 0.0288;
        container.add(layer);
      }
      root.add(container);
      return root;
    });
    const { openFile } = jest.requireMock('jsroot/io') as { openFile: jest.Mock };
    openFile.mockResolvedValueOnce({
      fKeys: [{ fName: 'Geo', fClassName: 'TGeoManager', fCycle: 1 }],
      readObject: async () => ({ _typename: 'TGeoManager' }),
    });

    const group = await new ImportManager().loadGeometryFromRoot('fake.root');
    group.updateMatrixWorld(true);

    const layer7 = group.getObjectByName('AtarLayer7')!;
    const plane14 = layer7.getObjectByName('AtarStripPlane14')!;
    const plane15 = layer7.getObjectByName('AtarStripPlane15')!;
    expect(plane14).toBeDefined();
    expect(plane15).toBeDefined();
    // attach() kept the global placement: the plane's world matrix is identity,
    // so its global-frame instance matrices land exactly where the formula says.
    expect(plane14.matrixWorld.equals(new Matrix4())).toBe(true);
  });
});
