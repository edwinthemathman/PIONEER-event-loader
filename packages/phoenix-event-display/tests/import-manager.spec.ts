import { Object3D, Mesh, BoxGeometry, MeshLambertMaterial } from 'three';

const fakeGeoManagers: Record<string, unknown> = {
  Geo1: { _typename: 'TGeoManager', fName: 'Geo1' },
  Geo2: { _typename: 'TGeoManager', fName: 'Geo2' },
};

const readObject = jest.fn(async (nameAndCycle: string) => {
  const name = nameAndCycle.split(';')[0];
  if (!(name in fakeGeoManagers)) {
    throw new Error(`unexpected readObject call: ${nameAndCycle}`);
  }
  return fakeGeoManagers[name];
});

jest.mock('jsroot/io', () => ({
  openFile: jest.fn(async () => ({
    fKeys: [
      { fName: 'Geo1', fClassName: 'TGeoManager', fCycle: 1 },
      { fName: 'StreamerInfo', fClassName: 'TList', fCycle: 1 },
      { fName: 'Geo2', fClassName: 'TGeoManager', fCycle: 2 },
    ],
    readObject,
  })),
}));

const build = jest.fn((geoManager: { fName: string }) => {
  const object = new Object3D();
  object.name = `built:${geoManager.fName}`;
  return object;
});
jest.mock('jsroot/geom', () => ({ build }));

import { ImportManager } from '../src/managers/import-manager';

describe('ImportManager.loadGeometryFromRoot', () => {
  beforeEach(() => {
    readObject.mockClear();
    build.mockClear();
  });

  it('defaults to the first TGeoManager key in the file', async () => {
    const importManager = new ImportManager();
    const group = await importManager.loadGeometryFromRoot('fake.root');

    expect(readObject).toHaveBeenCalledWith('Geo1;1');
    expect(group.children).toHaveLength(1);
    expect(group.children[0].name).toBe('built:Geo1');
  });

  it('reads a specific TGeoManager key when objectName is given', async () => {
    const importManager = new ImportManager();
    const group = await importManager.loadGeometryFromRoot('fake.root', 'Geo2');

    expect(readObject).toHaveBeenCalledWith('Geo2;2');
    expect(group.children[0].name).toBe('built:Geo2');
  });

  it('throws when no TGeoManager object is found', async () => {
    const importManager = new ImportManager();
    await expect(importManager.loadGeometryFromRoot('fake.root', 'DoesNotExist')).rejects.toThrow(
      'No TGeoManager object named "DoesNotExist" found in ROOT file',
    );
  });

  it('finds the ATAR container by name prefix, matching real geometry\'s volume-ID-suffixed naming', async () => {
    // Real default-lyso.root names this node "atar_container_box_666"
    // (the trailing number is a Geant4 volume ID, same suffixing
    // convention jsroot's builder gives calorimeter crystal meshes) -
    // not the bare "atar_container_box" this used to require exactly.
    build.mockImplementationOnce(() => {
      const root = new Object3D();
      const atarContainer = new Object3D();
      atarContainer.name = 'atar_container_box_666';
      root.add(atarContainer);
      return root;
    });

    const importManager = new ImportManager();
    const group = await importManager.loadGeometryFromRoot('fake.root');

    let detailed: Object3D | undefined;
    let proxy: Object3D | undefined;
    group.traverse((node) => {
      if (node.name === 'AtarDetailed') detailed = node;
      if (node.name === 'AtarProxy') proxy = node;
    });

    expect(detailed).toBeDefined();
    expect(proxy).toBeDefined();
  });

  it('renames the tracker support structure and all halo-installation rings to shared, toggleable names', async () => {
    // Real default-lyso.root names these "tracker_support_250000" and
    // "Installation00_volume_600000".."Installation08_volume_600008" - both
    // large structures that sit close around the ATAR and visually occlude
    // it and the calorimeter crystals (confirmed live). Renaming them lets
    // a user hide just these via SceneManager.setGeometryVisibility()
    // rather than the single all-or-nothing top-level geometry toggle.
    build.mockImplementationOnce(() => {
      const root = new Object3D();
      const trackerSupport = new Object3D();
      trackerSupport.name = 'tracker_support_250000';
      root.add(trackerSupport);
      for (const id of ['00_volume_600000', '01_volume_600001', '08_volume_600008']) {
        const ring = new Object3D();
        ring.name = `Installation${id}`;
        root.add(ring);
      }
      return root;
    });

    const importManager = new ImportManager();
    const group = await importManager.loadGeometryFromRoot('fake.root');

    let trackerSupportCount = 0;
    let haloInstallationCount = 0;
    group.traverse((node) => {
      if (node.name === 'TrackerSupport') trackerSupportCount++;
      if (node.name === 'HaloInstallation') haloInstallationCount++;
    });

    expect(trackerSupportCount).toBe(1);
    expect(haloInstallationCount).toBe(3);
  });

  it('renames tracker and calorimeter geometry with distinct material treatment', async () => {
    // Real default-lyso.root names these "tracker_layer_sph_21_21" and
    // "crystal_000_300000", etc. Both are core physics components
    // (hermetic detector parts), so they default visible. Apply a distinct
    // visual treatment (blue-cyan tint, opacity 0.3) so they read as
    // detector infrastructure distinct from event-data particles.
    build.mockImplementationOnce(() => {
      const root = new Object3D();
      const tracker = new Mesh(
        new BoxGeometry(10, 10, 10),
        new MeshLambertMaterial({ color: 0xffffff }),
      );
      tracker.name = 'tracker_layer_sph_21_21';
      root.add(tracker);
      const crystal = new Mesh(
        new BoxGeometry(10, 10, 10),
        new MeshLambertMaterial({ color: 0xffffff }),
      );
      crystal.name = 'crystal_000_300000';
      root.add(crystal);
      return root;
    });

    const importManager = new ImportManager();
    const group = await importManager.loadGeometryFromRoot('fake.root');

    let trackerCount = 0,
      crystalCount = 0,
      trackerTransparent = 0,
      crystalTransparent = 0;
    group.traverse((node) => {
      if (node.name === 'TrackerLayers' && node instanceof Mesh) {
        trackerCount++;
        if (node.material instanceof MeshLambertMaterial && node.material.transparent) {
          trackerTransparent++;
        }
      }
      if (node.name === 'CrystalShell' && node instanceof Mesh) {
        crystalCount++;
        if (node.material instanceof MeshLambertMaterial && node.material.transparent) {
          crystalTransparent++;
        }
      }
    });

    expect(trackerCount).toBe(1);
    expect(crystalCount).toBe(1);
    expect(trackerTransparent).toBe(1);
    expect(crystalTransparent).toBe(1);
  });

  it('renames cable/conduit meshes to a shared "Cabling" name and hides them by default', async () => {
    // Real default-lyso.root names these "ins_out_14_459",
    // "cond_out_14_559", "ins_4_100" etc - confirmed live to be what
    // actually renders as an undifferentiated gray shell occluding the
    // whole detector (not tracker_support or the halo installations,
    // despite those being similarly large). Unlike TrackerSupport and
    // HaloInstallation, these start hidden - pure engineering clutter with
    // no physics meaning.
    build.mockImplementationOnce(() => {
      const root = new Object3D();
      for (const name of ['ins_out_14_459', 'cond_out_14_559', 'ins_4_100', 'cond_4_100']) {
        const cable = new Object3D();
        cable.name = name;
        root.add(cable);
      }
      // A name that merely starts with "ins"/"cond" but isn't the cabling
      // pattern must not be swept up by the rename.
      const unrelated = new Object3D();
      unrelated.name = 'Installation00_volume_600000';
      root.add(unrelated);
      return root;
    });

    const importManager = new ImportManager();
    const group = await importManager.loadGeometryFromRoot('fake.root');

    let cablingCount = 0;
    let cablingVisibleCount = 0;
    group.traverse((node) => {
      if (node.name === 'Cabling') {
        cablingCount++;
        if (node.visible) cablingVisibleCount++;
      }
    });

    expect(cablingCount).toBe(4);
    expect(cablingVisibleCount).toBe(0);
  });
});
