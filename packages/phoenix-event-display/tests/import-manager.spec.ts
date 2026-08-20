import { Object3D } from 'three';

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
});
