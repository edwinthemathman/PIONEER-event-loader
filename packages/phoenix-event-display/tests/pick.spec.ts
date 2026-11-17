import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { describePick } from '../src/helpers/pick';
import { describeVolumeId, volumeIdFromName } from '../src/helpers/volume-key';
import { PickManager } from '../src/managers/pick-manager';

function box(size = 2): Mesh {
  return new Mesh(new BoxGeometry(size, size, size), new MeshBasicMaterial());
}

/** A geometry mesh under Geometries > Detector > atar_container_box_666, like the real import. */
function geometryMesh(): Mesh {
  const root = new Group();
  root.name = 'Geometries';
  const detector = new Group();
  detector.name = 'PIONEER';
  const part = box(4);
  part.name = 'AtarDetailed';
  part.userData['tgeoName'] = 'atar_sandwich_layer_7_165007';
  root.add(detector);
  detector.add(part);
  root.updateMatrixWorld(true);
  return part;
}

describe('volume-key', () => {
  it('names the documented ID ranges and rejects the rest', () => {
    expect(describeVolumeId(100042)).toBe('ATAR strip (active)');
    expect(describeVolumeId(165007)).toBe('ATAR sandwich layer');
    expect(describeVolumeId(300123)).toBe('Calorimeter crystal');
    expect(describeVolumeId(200050)).toBe('Tracker active volume');
    expect(describeVolumeId(50)).toBeNull();
  });

  it('reads the trailing volume ID off a node name', () => {
    expect(volumeIdFromName('atar_container_box_666')).toBe(666);
    expect(volumeIdFromName('Cabling')).toBeNull();
  });
});

describe('describePick', () => {
  it('points an event hit at its raw record and reports its particle', () => {
    const hit = box();
    hit.userData = { pdgid: -11, time: 12.5, trackID: 4, edep: 0.25, raw: { field: 'atar', index: 312 } };
    const collection = new Group();
    collection.name = 'RNTupleAtar';
    collection.add(hit);

    const result = describePick(hit)!;
    expect(result.kind).toBe('event');
    expect(result.raw).toEqual({ field: 'atar', index: 312 });
    expect(result.title).toBe('e⁺ · ATAR');
    expect(result.trackID).toBe(4);
    expect(result.details).toEqual(
      expect.arrayContaining([
        ['Raw record', 'atar[312]'],
        ['Track ID', '4'],
        ['Time', '12.50 ns'],
      ]),
    );
  });

  it('opens the whole calo field for a lit crystal, which has no single record', () => {
    const crystal = box();
    crystal.userData = { lit: true, crystalId: 300123, litTime: 3, litEdep: 7.5 };
    const result = describePick(crystal)!;
    expect(result.kind).toBe('event');
    expect(result.raw).toEqual({ field: 'calo' });
  });

  it('describes a geometry part by its TGeo name, volume ID, kind and size', () => {
    const result = describePick(geometryMesh())!;
    expect(result.kind).toBe('geometry');
    expect(result.raw).toBeUndefined();
    expect(result.title).toBe('atar_sandwich_layer_7_165007');
    expect(result.details).toEqual(
      expect.arrayContaining([
        ['TGeo node', 'PIONEER / atar_sandwich_layer_7_165007'],
        ['Volume ID', '165007'],
        ['Volume kind', 'ATAR sandwich layer'],
        ['Size (mm)', '4 × 4 × 4'],
      ]),
    );
  });

  it('treats an overlay object with no raw index as an event pick without a record', () => {
    const arrow = box();
    arrow.userData = { pdgid: 11, time: 5, trackID: 3, truthKind: 'momentum' };
    const collection = new Group();
    collection.name = 'RNTupleMomentum';
    collection.add(arrow);
    const result = describePick(arrow)!;
    expect(result.kind).toBe('event');
    expect(result.raw).toBeUndefined();
    expect(result.trackID).toBe(3);
  });

  it('shows a volume and its same-named mesh once in the TGeo path', () => {
    const root = new Group();
    root.name = 'Geometries';
    const volume = new Group();
    volume.name = 'crystal_023_300023';
    const mesh = box();
    mesh.name = 'crystal_023_300023';
    root.add(volume);
    volume.add(mesh);
    const path = describePick(mesh)!.details.find(([key]) => key === 'TGeo node')![1];
    expect(path).toBe('crystal_023_300023');
  });

  it('returns null for an unnamed, untagged object', () => {
    expect(describePick(box())).toBeNull();
  });
});

describe('PickManager', () => {
  it('highlights a pick, reports it, and clears it again', () => {
    const scene = new Scene();
    const manager = new PickManager();
    const picks: Array<string | null> = [];
    manager.onPick((result) => picks.push(result?.title ?? null));

    const part = geometryMesh();
    manager.select(scene, part);
    expect(scene.children.some((c) => c.name === 'PickHighlight')).toBe(true);

    manager.clear(scene);
    expect(scene.children.some((c) => c.name === 'PickHighlight')).toBe(false);
    expect(picks).toEqual(['atar_sandwich_layer_7_165007', null]);
  });

  it('replaces the previous highlight instead of stacking them', () => {
    const scene = new Scene();
    const manager = new PickManager();
    manager.select(scene, geometryMesh());
    manager.select(scene, geometryMesh());
    expect(scene.children.filter((c) => c.name === 'PickHighlight')).toHaveLength(1);
  });

  it('treats a click on empty space as clearing the pick', () => {
    const scene = new Scene();
    const manager = new PickManager();
    manager.select(scene, geometryMesh());
    expect(manager.select(scene, null)).toBeNull();
    expect(scene.children.some((c) => c.name === 'PickHighlight')).toBe(false);
  });

  it('reports a label anchor above the picked object and hides it when cleared', () => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.set(0, 0, 20);
    camera.updateMatrixWorld(true);
    const manager = new PickManager();
    const anchors: Array<{ x: number; y: number } | null> = [];
    manager.onAnchor((point) => anchors.push(point));

    manager.select(scene, geometryMesh());
    manager.updateAnchor(camera, 800, 600);
    expect(anchors[anchors.length - 1]).toEqual({ x: 400, y: expect.any(Number) });
    expect(anchors[anchors.length - 1]!.y).toBeLessThan(300); // the box's top edge sits above screen centre

    manager.clear(scene);
    expect(anchors[anchors.length - 1]).toBeNull();
  });

  it('turning pick mode off clears the highlight', () => {
    const scene = new Scene();
    const manager = new PickManager();
    manager.setActive(true, scene);
    manager.select(scene, geometryMesh());
    manager.setActive(false, scene);
    expect(manager.active).toBe(false);
    expect(scene.children.some((c) => c.name === 'PickHighlight')).toBe(false);
  });
});
