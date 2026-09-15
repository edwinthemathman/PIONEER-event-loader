// Mock jsroot's ROOT-geometry-reading path so this test doesn't need a real
// .root file or need jsroot's real ESM (which uses import.meta and can't be
// transpiled to CommonJS for Jest) - see ImportManager.loadGeometryFromRoot().
const fakeGeoManager = { _typename: 'TGeoManager', fName: 'MyGeo' };
jest.mock('jsroot/io', () => ({
  openFile: jest.fn(async () => ({
    fKeys: [{ fName: 'MyGeo', fClassName: 'TGeoManager', fCycle: 1 }],
    readObject: jest.fn(async () => fakeGeoManager),
  })),
}));
jest.mock('jsroot/geom', () => ({
  build: jest.fn(() => {
    const { Object3D } = require('three');
    const object = new Object3D();
    object.add(new Object3D());
    return object;
  }),
}));

import { Group, Mesh, BoxGeometry, MeshBasicMaterial } from 'three';
import { EventDisplay } from '../src/event-display';
import { PhoenixLoader } from '../src/loaders/phoenix-loader';

// EventDisplay.init() requires a real WebGL canvas, so these tests exercise
// everything that doesn't need a browser: geometry/event loading against
// the SceneManager, which is enough to validate the facade's wiring.
describe('EventDisplay', () => {
  it('adds procedurally described geometry to the scene', () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    eventDisplay.loadGeometry(
      { name: 'Test Detector', elements: [{ type: 'cylinder', name: 'Barrel', radiusTop: 100, radiusBottom: 100, height: 200 }] },
      'Test Detector',
    );

    const scene = eventDisplay.getScene();
    const geometryGroup = scene.children.find((child) => child.name === 'Geometries')!;
    expect(geometryGroup.children).toHaveLength(1);
    expect(geometryGroup.children[0].name).toBe('Test Detector');
  });

  it('loads event data and registers its collections in StateManager', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new PhoenixLoader();
    const data = {
      '1/1': {
        Tracks: { GenericTracks: [{ pos: [[0, 0, 0], [1, 1, 1]] as [number, number, number][] }] },
      },
    };

    await eventDisplay.loadEvent(data, '1/1', loader);

    expect(eventDisplay.getStateManager().getEventData()).toBe('1/1');
    expect(eventDisplay.getStateManager().getCollections().map((c) => c.name)).toEqual(['GenericTracks']);
  });

  it('loads real ROOT geometry and replaces prior geometry by default', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    eventDisplay.loadGeometry({ name: 'Old', elements: [] }, 'Old');

    await eventDisplay.loadGeometryFromRoot('fake.root', 'PIONEER');

    const scene = eventDisplay.getScene();
    const geometryGroup = scene.children.find((child) => child.name === 'Geometries')!;
    expect(geometryGroup.children).toHaveLength(1);
    expect(geometryGroup.children[0].name).toBe('PIONEER');
  });

  it('setEventDataTimeCutoff() hides only time-tagged objects past the cutoff', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new PhoenixLoader();
    const data = {
      '1/1': {
        Tracks: { GenericTracks: [{ pos: [[0, 0, 0], [1, 1, 1]] as [number, number, number][] }] },
      },
    };
    const group = await eventDisplay.loadEvent(data, '1/1', loader);
    const [track] = group.children[0].children;
    track.userData['time'] = 5;

    eventDisplay.setEventDataTimeCutoff(3);
    expect(track.visible).toBe(false);

    eventDisplay.setEventDataTimeCutoff(10);
    expect(track.visible).toBe(true);

    eventDisplay.setEventDataTimeCutoff(null);
    expect(track.visible).toBe(true);
  });

  it('getEventDataTimeSeries() collects time/pdgid from every tagged object', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new PhoenixLoader();
    const data = {
      '1/1': {
        Tracks: { GenericTracks: [{ pos: [[0, 0, 0], [1, 1, 1]] as [number, number, number][] }] },
      },
    };
    const group = await eventDisplay.loadEvent(data, '1/1', loader);
    const [track] = group.children[0].children;
    track.userData['time'] = 7;
    track.userData['pdgid'] = 11;

    expect(eventDisplay.getEventDataTimeSeries()).toEqual([{ time: 7, pdgid: 11 }]);
  });

  it('clearEvent() empties the event data group and state', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new PhoenixLoader();
    const data = {
      '1/1': { Hits: { GenericHits: [{ pos: [0, 0, 0] as [number, number, number] }] } },
    };
    await eventDisplay.loadEvent(data, '1/1', loader);

    eventDisplay.clearEvent();

    expect(eventDisplay.getStateManager().getEventData()).toBeNull();
    const scene = eventDisplay.getScene();
    const eventDataGroup = scene.children.find((child) => child.name === 'EventData')!;
    expect(eventDataGroup.children).toHaveLength(0);
  });

  it('setGeometryVisibility() actually hides a nested object like AtarDetailed, not just direct children of the geometry group', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    await eventDisplay.loadGeometryFromRoot('fake.root', 'PIONEER');

    // The mocked jsroot/geom build() (top of this file) returns an Object3D
    // with one nested child - rename it the way real ATAR geometry would be
    // found and renamed by ImportManager, to exercise the nested-lookup path.
    const geometryGroup = eventDisplay.getScene().children.find((child) => child.name === 'Geometries')!;
    const nested = geometryGroup.children[0].children[0].children[0];
    nested.name = 'AtarDetailed';

    eventDisplay.setGeometryVisibility('AtarDetailed', false);

    expect(nested.visible).toBe(false);
  });

  it('getHaloTrackIds() reads the current event group\'s haloTrackIds userData', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new PhoenixLoader();
    const data = {
      '1/1': {
        Tracks: { GenericTracks: [{ pos: [[0, 0, 0], [1, 1, 1]] as [number, number, number][] }] },
      },
    };
    const group = await eventDisplay.loadEvent(data, '1/1', loader);
    // PhoenixLoader doesn't populate haloTrackIds (only RntupleEventLoader
    // does) - simulate it here to test EventDisplay's read side independently.
    group.userData['haloTrackIds'] = new Set([7, 9]);

    expect(eventDisplay.getHaloTrackIds()).toEqual(new Set([7, 9]));
  });

  it('getHaloTrackIds() returns an empty set when no event is loaded', () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    expect(eventDisplay.getHaloTrackIds()).toEqual(new Set());
  });

  it('focusOnCollection() floors the camera distance to a fraction of the whole scene, not just the target\'s own tiny size', () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    // A 100-unit-radius detector, e.g. real ROOT geometry at normal scale.
    eventDisplay.loadGeometry(
      { name: 'Detector', elements: [{ type: 'cylinder', name: 'Barrel', radiusTop: 100, radiusBottom: 100, height: 200 }] },
      'Detector',
    );

    // A sub-mm-scale object sitting at the origin, like one event's sparse
    // ATAR hit data - fitting to this alone (radius ~0.001) would put the
    // camera well inside the 100-unit detector.
    const tinyHit = new Mesh(new BoxGeometry(0.001, 0.001, 0.001), new MeshBasicMaterial());
    tinyHit.name = 'RNTupleAtar';
    const eventGroup = new Group();
    eventGroup.add(tinyHit);
    eventDisplay.sceneManager.addEventDataGroup(eventGroup);

    eventDisplay.focusOnCollection('RNTupleAtar');

    // The floor is FOCUS_MIN_DISTANCE_FRACTION (0.25) of the whole scene's
    // own ~200-unit span, i.e. at least ~50 units away - nowhere near the
    // ~0.0018 distance fitting to the tiny object alone would produce.
    expect(eventDisplay.controlsManager.getCamera().position.length()).toBeGreaterThan(10);
  });
});
