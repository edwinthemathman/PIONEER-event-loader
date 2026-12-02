import { Box3, BoxGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, Object3D, Vector3 } from 'three';
import { AtarViewController, AtarViewHost } from '../src/views/atar-view-controller';
import type { CrystalInfo } from '../src/helpers/crystal-matcher';
import type { AtarHitRecord } from '../src/helpers/direction-match';
import type { EventTruthDecay } from '../src/loaders/truth';

function setUp() {
  const geometry = new Group();
  const atar = new Group();
  atar.name = 'AtarDetailed';
  const layers: Object3D[] = [];
  for (let i = 0; i < 4; i++) {
    const layer = new Group();
    layer.name = `AtarLayer${i}`;
    layer.userData['worldZRange'] = { min: i, max: i + 0.5 };
    const slab = new Mesh(new BoxGeometry(10, 10, 0.5), new MeshBasicMaterial());
    layer.add(slab);
    atar.add(layer);
    layers.push(layer);
  }
  geometry.add(atar);

  const event = new Group();
  event.name = '1/1';
  const collection = new Group();
  collection.name = 'RNTupleAtar';
  const hits: AtarHitRecord[] = [
    { index: 0, trackID: 7, pdgid: -11, time: 210, edep: 0.2, x: 1, y: 0, z: 1 },
    { index: 1, trackID: 7, pdgid: -11, time: 211, edep: 0.2, x: 2, y: 0, z: 2 },
    { index: 2, trackID: 3, pdgid: -13, time: 5, edep: 1, x: 0, y: 0, z: 0.2 },
  ];
  for (const hit of hits) {
    const mesh = new Mesh(new CylinderGeometry(0.3, 0.3, 0.1), new MeshBasicMaterial({ color: 0xff0000 }));
    mesh.position.set(hit.x, hit.y, hit.z);
    Object.assign(mesh.userData, { raw: { field: 'atar', index: hit.index }, trackID: hit.trackID, edep: hit.edep, time: hit.time });
    collection.add(mesh);
  }
  event.add(collection);
  event.userData['atarHits'] = hits;

  const decays: EventTruthDecay[] = [
    { time: 1, motherPdgid: 211, motherTID: 1, position: { x: 0, y: 0, z: 0 }, daughters: [] },
    { time: 200, motherPdgid: -13, motherTID: 3, position: { x: 0, y: 0, z: 0 }, daughters: [] },
  ];
  const crystal = (volumeId: number, centroid: Vector3): CrystalInfo => ({ volumeId, centroid, mesh: new Mesh() });
  // +x of the stop point, and the opposite side.
  const crystals = [crystal(300001, new Vector3(300, 0, 300)), crystal(300002, new Vector3(-300, 0, 0))];
  const coneMatches: Array<Map<Mesh, Color>> = [];

  const host: AtarViewHost = {
    geometryGroup: () => geometry,
    eventGroup: () => event,
    atarBox: () => new Box3(new Vector3(-5, -5, 0), new Vector3(5, 5, 4)),
    layerNodes: () => layers,
    crystalIndex: () => crystals,
    truthDecays: () => decays,
    crystalDeposits: () => [
      { caloID: 300001, edep: 30, time: 214 },
      { caloID: 300002, edep: 10, time: 220 },
    ],
    setConeMatches: (matches) => coneMatches.push(matches),
    atarRenderMode: () => 'raw',
  };
  return { view: new AtarViewController(host), geometry, event, collection, coneMatches };
}

describe('AtarViewController', () => {
  it('hides the solid ATAR, draws outlines, and puts everything back on exit', () => {
    const { view, geometry, collection } = setUp();
    const hit = collection.children[0] as Mesh;
    const slab = geometry.getObjectByName('AtarLayer0')!.children[0];

    view.enter();
    expect(slab.visible).toBe(false);
    expect(geometry.getObjectByName('AtarViewOverlay')).toBeDefined();
    expect((hit.material as MeshBasicMaterial).depthTest).toBe(false);
    expect(hit.scale.x).toBe(2);

    view.exit();
    expect(slab.visible).toBe(true);
    expect(geometry.getObjectByName('AtarViewOverlay')).toBeUndefined();
    expect((hit.material as MeshBasicMaterial).depthTest).toBe(true);
    expect(hit.scale.x).toBe(1);
    expect((hit.material as MeshBasicMaterial).color.getHex()).toBe(0xff0000);
  });

  it('selects hits by click (shift adds) and whole particles from the list', () => {
    const { view, collection } = setUp();
    view.enter();
    expect(view.handleClick(collection.children[0], false)).toBe(false); // not in select mode
    view.setSelectMode(true);
    view.handleClick(collection.children[0], false);
    view.handleClick(collection.children[1], true);
    expect(view.getState().selectedHits).toBe(2);
    expect(collection.children[0].getObjectByName('AtarSelectHalo')).toBeDefined();
    view.handleClick(null, false);
    expect(view.getState().selectedHits).toBe(0);
    view.selectParticle(7);
    expect(view.getState().selectedTrackIDs).toEqual([7]);
  });

  it('builds a hit vector from the μ⁺ stop and matches the crystals in its cone', () => {
    const { view, coneMatches } = setUp();
    view.enter();
    view.selectParticle(7);
    const id = view.addHitVector()!;
    const vector = view.getState().vectors.find((v) => v.id === id)!;
    expect(vector.originKey).toBe('decay:1');
    expect(vector.summary!.crystals).toBe(1);
    expect(vector.summary!.edep).toBe(30);
    expect(vector.summary!.fraction).toBeCloseTo(0.75);
    expect(vector.summary!.beforeHits).toBe(false);
    expect(coneMatches[coneMatches.length - 1].size).toBe(1);

    view.setVectorSelected(id, false);
    expect(coneMatches[coneMatches.length - 1].size).toBe(0);
    view.removeVector(id);
    expect(view.getState().vectors).toHaveLength(0);
  });

  it('keeps hit vectors when the same event reloads, drops them on a new event', () => {
    const { view } = setUp();
    view.onEventLoaded('1/1');
    view.enter();
    view.selectParticle(7);
    view.addHitVector();
    view.onEventLoaded('1/1');
    expect(view.getState().vectors).toHaveLength(1);
    view.onEventLoaded('1/2');
    expect(view.getState().vectors).toHaveLength(0);
  });
});
