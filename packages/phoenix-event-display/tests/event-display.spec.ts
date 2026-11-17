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

import { Group, Line, Mesh, BoxGeometry, CylinderGeometry, MeshBasicMaterial, MeshLambertMaterial, Object3D, Vector3 } from 'three';
import { EventDisplay, MAGNIFIED_VIEW_FOV, magnifiedViewScale } from '../src/event-display';
import { EXCLUDE_FROM_CAMERA_FIT } from '../src/helpers/bounding-box';
import { EventDataLoader } from '../src/loaders/event-data-loader';
import { ColorManager } from '../src/managers/color-manager';

/**
 * Minimal stand-in for a real EventDataLoader (PhoenixLoader and its
 * generic JSON demo schema have been removed) - just enough to exercise
 * EventDisplay.loadEvent()'s scene-assembly logic (StateManager
 * registration, camera refit, etc.) independent of any specific event
 * data format.
 */
class FakeEventLoader extends EventDataLoader {
  getEventList(): string[] {
    return ['1/1'];
  }
  buildEventData(_rawSource: unknown, eventKey: string, _colorManager: ColorManager): Group {
    const eventGroup = new Group();
    eventGroup.name = eventKey;
    const collectionGroup = new Group();
    collectionGroup.name = 'TestTracks';
    collectionGroup.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
    eventGroup.add(collectionGroup);
    return eventGroup;
  }
}

// EventDisplay.init() requires a real WebGL canvas, so these tests exercise
// everything that doesn't need a browser: geometry/event loading against
// the SceneManager, which is enough to validate the facade's wiring.
describe('EventDisplay', () => {
  it('loads event data and registers its collections in StateManager', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new FakeEventLoader();

    await eventDisplay.loadEvent({}, '1/1', loader);

    expect(eventDisplay.getStateManager().getEventData()).toBe('1/1');
    expect(eventDisplay.getStateManager().getCollections().map((c) => c.name)).toEqual(['TestTracks']);
  });

  it('loads real ROOT geometry and replaces prior geometry by default', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    eventDisplay.loadGeometry(new Object3D(), 'Old');

    await eventDisplay.loadGeometryFromRoot('fake.root', 'PIONEER');

    const scene = eventDisplay.getScene();
    const geometryGroup = scene.children.find((child) => child.name === 'Geometries')!;
    expect(geometryGroup.children).toHaveLength(1);
    expect(geometryGroup.children[0].name).toBe('PIONEER');
  });

  it('hides one particle species and keeps it hidden while the time cutoff moves', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new FakeEventLoader();
    const group = await eventDisplay.loadEvent({}, '1/1', loader);
    const [pion] = group.children[0].children;
    pion.userData['time'] = 5;
    pion.userData['pdgid'] = 211;
    const positron = pion.clone();
    positron.userData = { time: 5, pdgid: -11 };
    pion.parent!.add(positron);

    eventDisplay.setHiddenPdgids([211]);
    expect(pion.visible).toBe(false);
    expect(positron.visible).toBe(true);

    eventDisplay.setEventDataTimeCutoff(10);
    expect(pion.visible).toBe(false);
    expect(positron.visible).toBe(true);

    eventDisplay.setHiddenPdgids([]);
    expect(pion.visible).toBe(true);

    eventDisplay.setEventDataTimeCutoff(3);
    expect(pion.visible).toBe(false);
    expect(positron.visible).toBe(false);
  });

  it('setEventDataTimeCutoff() hides only time-tagged objects past the cutoff', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new FakeEventLoader();
    const group = await eventDisplay.loadEvent({}, '1/1', loader);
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
    const loader = new FakeEventLoader();
    const group = await eventDisplay.loadEvent({}, '1/1', loader);
    const [track] = group.children[0].children;
    track.userData['time'] = 7;
    track.userData['pdgid'] = 11;

    expect(eventDisplay.getEventDataTimeSeries()).toEqual([{ time: 7, pdgid: 11 }]);
  });

  it('clearEvent() empties the event data group and state', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new FakeEventLoader();
    await eventDisplay.loadEvent({}, '1/1', loader);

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

  it('ATAR center line is one beam-axis segment, toggles via setGeometryVisibility(), and rebuilds visible without leaving a duplicate', () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    // The mocked ROOT geometry has no real AtarDetailed to measure, so seed
    // the cached ATAR center/radius directly and call the private builder.
    const internals = eventDisplay as unknown as { atarCenter: Vector3; atarRadius: number; addAtarCenterLine(): void };
    internals.atarCenter = new Vector3(1, 2, 3.3);
    internals.atarRadius = 10.6;
    internals.addAtarCenterLine();

    const line = eventDisplay.sceneManager.findObjectByName('AtarCenterLine') as Line;
    const position = line.geometry.getAttribute('position');
    expect(position.count).toBe(2);
    expect([position.getX(0), position.getY(0)]).toEqual([1, 2]);
    expect([position.getX(1), position.getY(1)]).toEqual([1, 2]);
    expect(position.getZ(1)).toBeGreaterThan(position.getZ(0));
    expect(line.userData[EXCLUDE_FROM_CAMERA_FIT]).toBe(true);

    eventDisplay.setGeometryVisibility('AtarCenterLine', false);
    expect(line.visible).toBe(false);

    // A geometry reload rebuilds the line; the app's checkboxes reset to
    // checked at the same moment, so the line must come back visible.
    internals.addAtarCenterLine();
    const rebuilt = eventDisplay.sceneManager.findObjectByName('AtarCenterLine')!;
    expect(rebuilt).not.toBe(line);
    expect(rebuilt.visible).toBe(true);
    expect(line.parent).toBeNull();
    let count = 0;
    eventDisplay.sceneManager.getGeometryGroup().traverse((node) => {
      if (node.name === 'AtarCenterLine') count++;
    });
    expect(count).toBe(1);
  });

  it('getHaloTrackIds() reads the current event group\'s haloTrackIds userData', async () => {
    const eventDisplay = new EventDisplay({ elementId: 'unused' });
    const loader = new FakeEventLoader();
    const group = await eventDisplay.loadEvent({}, '1/1', loader);
    // Only RntupleEventLoader populates haloTrackIds - simulate it here to
    // test EventDisplay's read side independently.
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
    const detectorMesh = new Mesh(new CylinderGeometry(100, 100, 200), new MeshBasicMaterial());
    detectorMesh.name = 'Barrel';
    eventDisplay.loadGeometry(detectorMesh, 'Detector');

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

  describe('focusOnPart() / clearPartFocus()', () => {
    function setUpDetectorParts(eventDisplay: EventDisplay): Record<string, Mesh> {
      const names: Record<string, number> = {
        AtarDetailed: 0.15,
        AtarProxy: 0.25,
        TrackerLayers: 0.3,
        CrystalShell: 0.3,
        HaloInstallation: 1,
      };
      const wrapper = new Group();
      const meshes: Record<string, Mesh> = {};
      for (const [name, opacity] of Object.entries(names)) {
        const mesh = new Mesh(new BoxGeometry(10, 10, 10), new MeshLambertMaterial({ opacity }));
        mesh.name = name;
        wrapper.add(mesh);
        meshes[name] = mesh;
      }
      eventDisplay.sceneManager.addGeometry(wrapper, 'PIONEER');
      return meshes;
    }

    const ALL_GROUPS = ['AtarDetailed', 'AtarProxy', 'TrackerLayers', 'CrystalShell', 'HaloInstallation'];

    it('hides every other detector and magnifies the tracker to the shared view span', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const meshes = setUpDetectorParts(eventDisplay);
      const calo = new Group();
      calo.name = 'RNTupleCalo';
      const trackerHits = new Group();
      trackerHits.name = 'RNTupleTracker';
      const truth = new Group();
      truth.name = 'RNTupleTruth';
      const eventGroup = new Group();
      eventGroup.add(calo, trackerHits, truth);
      eventDisplay.sceneManager.addEventDataGroup(eventGroup);

      eventDisplay.focusOnPart('Tracker', ALL_GROUPS);

      expect(meshes['TrackerLayers'].visible).toBe(true);
      expect(meshes['CrystalShell'].visible).toBe(false);
      expect(meshes['AtarDetailed'].visible).toBe(false);
      expect(meshes['HaloInstallation'].visible).toBe(false);
      expect(calo.visible).toBe(false);
      expect(trackerHits.visible).toBe(true);
      expect(truth.visible).toBe(true);
      expect((meshes['TrackerLayers'].material as MeshLambertMaterial).opacity).toBeCloseTo(0.3);
      expect(eventDisplay.sceneManager.getGeometryGroup().scale.x).toBeCloseTo(magnifiedViewScale(10));
      expect(eventDisplay.controlsManager.getCamera().fov).toBe(MAGNIFIED_VIEW_FOV);
      expect(eventDisplay.controlsManager.getCamera().position.length()).toBeGreaterThan(100);
    });

    it('shows the detailed ATAR and hides the proxy and the other detectors', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const meshes = setUpDetectorParts(eventDisplay);

      eventDisplay.focusOnPart('Atar', ALL_GROUPS);

      expect(meshes['AtarDetailed'].visible).toBe(true);
      expect(meshes['AtarProxy'].visible).toBe(false);
      expect(meshes['TrackerLayers'].visible).toBe(false);
      expect((meshes['AtarDetailed'].material as MeshLambertMaterial).opacity).toBeCloseTo(0.15);
    });

    it('dims the halo monitor\'s surroundings instead of magnifying them', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const meshes = setUpDetectorParts(eventDisplay);

      eventDisplay.focusOnPart('HaloMonitor', ALL_GROUPS);

      expect(eventDisplay.sceneManager.getGeometryGroup().scale.x).toBe(1);
      expect((meshes['HaloInstallation'].material as MeshLambertMaterial).opacity).toBeCloseTo(1);
      expect((meshes['TrackerLayers'].material as MeshLambertMaterial).opacity).toBeCloseTo(0.3 * 0.2);
      expect(meshes['TrackerLayers'].visible).toBe(true);
    });

    it('is a no-op for an unknown part name', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const meshes = setUpDetectorParts(eventDisplay);

      expect(() => eventDisplay.focusOnPart('NotAPart', ALL_GROUPS)).not.toThrow();
      expect((meshes['TrackerLayers'].material as MeshLambertMaterial).opacity).toBeCloseTo(0.3);
    });

    it('clearPartFocus() restores scale, field of view, visibility, and each group\'s baseline opacity', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const meshes = setUpDetectorParts(eventDisplay);
      meshes['HaloInstallation'].visible = false;

      eventDisplay.focusOnPart('Calorimeter', ALL_GROUPS);
      eventDisplay.clearPartFocus(ALL_GROUPS);

      expect(eventDisplay.sceneManager.getGeometryGroup().scale.x).toBe(1);
      expect(eventDisplay.sceneManager.getEventDataGroup().scale.x).toBe(1);
      expect(eventDisplay.controlsManager.getCamera().fov).toBe(60);
      expect(meshes['AtarDetailed'].visible).toBe(true);
      expect(meshes['TrackerLayers'].visible).toBe(true);
      expect(meshes['CrystalShell'].visible).toBe(true);
      expect(meshes['HaloInstallation'].visible).toBe(false);
      expect((meshes['AtarDetailed'].material as MeshLambertMaterial).opacity).toBeCloseTo(0.15);
      expect((meshes['AtarProxy'].material as MeshLambertMaterial).opacity).toBeCloseTo(0.25);
      expect((meshes['TrackerLayers'].material as MeshLambertMaterial).opacity).toBeCloseTo(0.3);
      expect((meshes['CrystalShell'].material as MeshLambertMaterial).opacity).toBeCloseTo(0.3);
      expect((meshes['HaloInstallation'].material as MeshLambertMaterial).opacity).toBeCloseTo(1);
    });
  });

  describe('playback speed', () => {
    it('accepts 0.01× and rejects 0', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });

      eventDisplay.setPlaybackSpeedMultiplier(0.01);
      expect(eventDisplay.getPlaybackSpeedMultiplier()).toBeCloseTo(0.01);

      eventDisplay.setPlaybackSpeedMultiplier(0);
      expect(eventDisplay.getPlaybackSpeedMultiplier()).toBeCloseTo(0.01);

      eventDisplay.setPlaybackSpeedMultiplier(9);
      expect(eventDisplay.getPlaybackSpeedMultiplier()).toBe(5);
    });
  });

  describe('setAtarExploded()', () => {
    const LAYER_COUNT = 24;
    const REAL_PITCH = 0.288;

    function setUpAtarLayers(eventDisplay: EventDisplay): Object3D[] {
      const wrapper = new Group();
      const layers: Object3D[] = [];
      for (let i = 0; i < LAYER_COUNT; i++) {
        const layer = new Object3D();
        layer.name = `AtarLayer${i}`;
        const baseZ = -3.312 + i * REAL_PITCH;
        layer.position.z = baseZ;
        layer.userData['baseLocalZ'] = baseZ;
        wrapper.add(layer);
        layers.push(layer);
      }
      eventDisplay.loadGeometry(wrapper, 'Detector');
      return layers;
    }

    it('spreads layers apart along z while preserving their real relative order', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const layers = setUpAtarLayers(eventDisplay);

      eventDisplay.setAtarExploded(true);

      for (let i = 0; i < layers.length - 1; i++) {
        expect(layers[i].position.z).toBeLessThan(layers[i + 1].position.z);
      }
      // Exploded spacing must be dramatically larger than the real ~0.288mm pitch.
      const spread = layers[layers.length - 1].position.z - layers[0].position.z;
      expect(spread).toBeGreaterThan((LAYER_COUNT - 1) * REAL_PITCH * 1.5);
      expect(eventDisplay.getAtarExploded()).toBe(true);
    });

    it('restores every layer to exactly its cached baseline z on round-trip', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const layers = setUpAtarLayers(eventDisplay);
      const originalZs = layers.map((l) => l.position.z);

      eventDisplay.setAtarExploded(true);
      eventDisplay.setAtarExploded(false);

      layers.forEach((layer, i) => {
        expect(layer.position.z).toBeCloseTo(originalZs[i]);
      });
      expect(eventDisplay.getAtarExploded()).toBe(false);
    });

    it('is a no-op when no AtarLayer nodes exist', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      expect(() => eventDisplay.setAtarExploded(true)).not.toThrow();
      expect(eventDisplay.getAtarExploded()).toBe(true);
    });
  });

  describe('setCollectionVisible() / setShowAllTrajectories()', () => {
    class TruthLoader extends FakeEventLoader {
      buildEventData(rawSource: unknown, eventKey: string, colorManager: ColorManager): Group {
        const group = super.buildEventData(rawSource, eventKey, colorManager);
        const truth = new Group();
        truth.name = 'RNTupleTruth';
        const trajectories = new Group();
        trajectories.name = 'RNTupleTrajectories';
        const soft = new Group();
        soft.name = 'SoftSecondaries';
        soft.visible = false;
        trajectories.add(soft);
        group.add(truth, trajectories);
        return group;
      }
    }

    it('remembers overlay visibility across events, since each event builds fresh groups', async () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      await eventDisplay.loadEvent({}, '1/1', new TruthLoader());
      eventDisplay.setCollectionVisible('RNTupleTruth', false);
      eventDisplay.setShowAllTrajectories(true);

      eventDisplay.clearEvent();
      const next = await eventDisplay.loadEvent({}, '1/1', new TruthLoader());

      expect(next.getObjectByName('RNTupleTruth')!.visible).toBe(false);
      expect(next.getObjectByName('SoftSecondaries')!.visible).toBe(true);
      expect(eventDisplay.hasCollection('RNTupleTrajectories')).toBe(true);
      expect(eventDisplay.hasCollection('NoSuchCollection')).toBe(false);
    });
  });

  describe('setFollowedTrack() (particle linking)', () => {
    function setUpEvent(eventDisplay: EventDisplay) {
      const layer = new Mesh(new BoxGeometry(21.2, 21.2, 0.28), new MeshLambertMaterial({ opacity: 0.15 }));
      layer.name = 'AtarLayer5';
      layer.userData['worldZRange'] = { min: 1.3, max: 1.6 };
      eventDisplay.loadGeometry(layer, 'Detector');

      const hit = (trackID: number, z: number) => {
        const mesh = new Mesh(new BoxGeometry(0.3, 0.3, 0.3), new MeshBasicMaterial({ opacity: 1 }));
        mesh.userData['trackID'] = trackID;
        mesh.userData['z'] = z;
        return mesh;
      };
      const atar = new Group();
      atar.name = 'RNTupleAtar';
      const positronInLayer = hit(6, 1.45);
      const positronOutside = hit(6, 4);
      const muonInLayer = hit(3, 1.45);
      atar.add(positronInLayer, positronOutside, muonInLayer);
      const tracker = new Group();
      tracker.name = 'RNTupleTracker';
      const positronTracker = hit(6, 100);
      const muonTracker = hit(3, 100);
      tracker.add(positronTracker, muonTracker);
      const eventGroup = new Group();
      eventGroup.add(atar, tracker);
      eventDisplay.sceneManager.addEventDataGroup(eventGroup);
      return { positronInLayer, positronOutside, muonInLayer, positronTracker, muonTracker };
    }
    const opacity = (m: Mesh) => (m.material as MeshBasicMaterial).opacity;

    it("keeps one particle's hits bright across every detector and dims the rest", () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const hits = setUpEvent(eventDisplay);

      eventDisplay.setFollowedTrack(6);

      expect(opacity(hits.positronInLayer)).toBeCloseTo(1);
      expect(opacity(hits.positronTracker)).toBeCloseTo(1);
      expect(opacity(hits.muonInLayer)).toBeLessThan(0.2);
      expect(opacity(hits.muonTracker)).toBeLessThan(0.2);
      expect(eventDisplay.getFollowedTrack()).toBe(6);

      eventDisplay.setFollowedTrack(null);
      expect(opacity(hits.muonTracker)).toBeCloseTo(1);
    });

    it('composes with the ATAR layer highlight instead of undoing it', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const hits = setUpEvent(eventDisplay);

      eventDisplay.setAtarHighlightedLayer(5);
      eventDisplay.setFollowedTrack(6);

      // Bright only if in layer 5 AND on track 6.
      expect(opacity(hits.positronInLayer)).toBeCloseTo(1);
      expect(opacity(hits.positronOutside)).toBeLessThan(0.2);
      expect(opacity(hits.muonInLayer)).toBeLessThan(0.2);
      // The layer filter only applies to ATAR hits.
      expect(opacity(hits.positronTracker)).toBeCloseTo(1);

      // Dropping the follow keeps the layer filter.
      eventDisplay.setFollowedTrack(null);
      expect(opacity(hits.muonInLayer)).toBeCloseTo(1);
      expect(opacity(hits.positronOutside)).toBeLessThan(0.3);
    });
  });

  describe('setAtarHighlightedLayer()', () => {
    function setUpAtarLayersAndHits(eventDisplay: EventDisplay): {
      layers: Mesh[];
      hitInLayer5: Mesh;
      hitOutsideLayer5: Mesh;
    } {
      const wrapper = new Group();
      const layers: Mesh[] = [];
      for (let i = 0; i < 24; i++) {
        const layer = new Mesh(new BoxGeometry(21.2, 21.2, 0.28), new MeshLambertMaterial({ opacity: 0.15 }));
        layer.name = `AtarLayer${i}`;
        layer.position.z = -3.312 + i * 0.288;
        wrapper.add(layer);
        layers.push(layer);
      }
      eventDisplay.loadGeometry(wrapper, 'Detector');
      // Cache the real world-space z-range the way ImportManager does, on
      // the layer we'll target (index 5), so the hit-correlation logic has
      // something real to compare against.
      const layer5 = layers[5];
      layer5.userData['worldZRange'] = { min: layer5.position.z - 0.144, max: layer5.position.z + 0.144 };

      const collection = new Group();
      collection.name = 'RNTupleAtar';
      const hitInLayer5 = new Mesh(new BoxGeometry(0.3, 0.3, 0.3), new MeshBasicMaterial({ opacity: 1 }));
      hitInLayer5.userData['z'] = layer5.position.z;
      const hitOutsideLayer5 = new Mesh(new BoxGeometry(0.3, 0.3, 0.3), new MeshBasicMaterial({ opacity: 1 }));
      hitOutsideLayer5.userData['z'] = layer5.position.z + 5;
      collection.add(hitInLayer5, hitOutsideLayer5);
      eventDisplay.sceneManager.addEventDataGroup(collection);

      return { layers, hitInLayer5, hitOutsideLayer5 };
    }

    it('leaves the selected layer and in-range hits at baseline, dims everything else', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const { layers, hitInLayer5, hitOutsideLayer5 } = setUpAtarLayersAndHits(eventDisplay);

      eventDisplay.setAtarHighlightedLayer(5);

      expect((layers[5].material as MeshLambertMaterial).opacity).toBeCloseTo(0.15);
      expect((layers[0].material as MeshLambertMaterial).opacity).toBeCloseTo(0.15 * 0.2);
      expect((layers[23].material as MeshLambertMaterial).opacity).toBeCloseTo(0.15 * 0.2);
      expect((hitInLayer5.material as MeshBasicMaterial).opacity).toBeCloseTo(1);
      expect((hitOutsideLayer5.material as MeshBasicMaterial).opacity).toBeCloseTo(0.2);
    });

    it('restores every layer and every hit to baseline when index is null', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const { layers, hitInLayer5, hitOutsideLayer5 } = setUpAtarLayersAndHits(eventDisplay);

      eventDisplay.setAtarHighlightedLayer(5);
      eventDisplay.setAtarHighlightedLayer(null);

      expect((layers[0].material as MeshLambertMaterial).opacity).toBeCloseTo(0.15);
      expect((layers[23].material as MeshLambertMaterial).opacity).toBeCloseTo(0.15);
      expect((hitInLayer5.material as MeshBasicMaterial).opacity).toBeCloseTo(1);
      expect((hitOutsideLayer5.material as MeshBasicMaterial).opacity).toBeCloseTo(1);
    });

    it('is a no-op for an out-of-range layer index', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      const { layers } = setUpAtarLayersAndHits(eventDisplay);

      expect(() => eventDisplay.setAtarHighlightedLayer(99)).not.toThrow();
      // No layer matches "AtarLayer99", so every real layer just gets dimmed
      // (none is the selected index) - not left at baseline, since 99 isn't null.
      expect((layers[5].material as MeshLambertMaterial).opacity).toBeCloseTo(0.15 * 0.2);
    });

    it('getAtarLayerCount() reports the fixed real sandwich-layer count', () => {
      const eventDisplay = new EventDisplay({ elementId: 'unused' });
      expect(eventDisplay.getAtarLayerCount()).toBe(24);
    });
  });
});
