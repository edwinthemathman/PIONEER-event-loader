import { Group, Object3D, Mesh, BoxGeometry, MeshLambertMaterial, MeshBasicMaterial, Line, BufferGeometry, LineDashedMaterial } from 'three';
import { SceneManager } from '../src/managers/scene-manager';

describe('SceneManager.setGeometryVisibility', () => {
  it('toggles a direct child of the geometry group by name', () => {
    const sceneManager = new SceneManager();
    const top = new Group();
    top.name = 'PIONEER Default LYSO';
    sceneManager.addGeometry(top, top.name);

    sceneManager.setGeometryVisibility('PIONEER Default LYSO', false);

    expect(top.visible).toBe(false);
  });

  it('toggles a deeply nested named object, not just direct children - real ROOT geometry nests parts several levels down (e.g. "AtarDetailed" inside "PIONEER Default LYSO" -> "mother" -> "atar_container_box")', () => {
    const sceneManager = new SceneManager();
    const top = new Group();
    top.name = 'PIONEER Default LYSO';
    const mother = new Object3D();
    mother.name = 'mother';
    const atarDetailed = new Object3D();
    atarDetailed.name = 'AtarDetailed';
    mother.add(atarDetailed);
    top.add(mother);
    sceneManager.addGeometry(top, top.name);

    sceneManager.setGeometryVisibility('AtarDetailed', false);

    expect(atarDetailed.visible).toBe(false);
    // Toggling the nested object must not affect unrelated ancestors.
    expect(top.visible).toBe(true);
    expect(mother.visible).toBe(true);
  });

  it('toggles every object sharing a name, not just the first match - lets sibling volumes share one toggleable identity', () => {
    const sceneManager = new SceneManager();
    const top = new Group();
    top.name = 'PIONEER Default LYSO';
    const ring1 = new Object3D();
    ring1.name = 'HaloInstallation';
    const ring2 = new Object3D();
    ring2.name = 'HaloInstallation';
    const unrelated = new Object3D();
    unrelated.name = 'TrackerSupport';
    top.add(ring1, ring2, unrelated);
    sceneManager.addGeometry(top, top.name);

    sceneManager.setGeometryVisibility('HaloInstallation', false);

    expect(ring1.visible).toBe(false);
    expect(ring2.visible).toBe(false);
    expect(unrelated.visible).toBe(true);
  });

  it('does nothing if no object with that name exists', () => {
    const sceneManager = new SceneManager();
    expect(() => sceneManager.setGeometryVisibility('DoesNotExist', false)).not.toThrow();
  });

  it('does not match objects in the event-data group', () => {
    const sceneManager = new SceneManager();
    const eventObject = new Object3D();
    eventObject.name = 'SharedName';
    const eventGroup = new Group();
    eventGroup.add(eventObject);
    sceneManager.addEventDataGroup(eventGroup);

    sceneManager.setGeometryVisibility('SharedName', false);

    expect(eventObject.visible).toBe(true);
  });
});

describe('SceneManager.setGeometryOpacityFactor', () => {
  function lambertMesh(name: string, opacity: number): Mesh {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial({ opacity }));
    mesh.name = name;
    return mesh;
  }

  it('dims a directly-matched Mesh by scaling its opacity relative to baseline', () => {
    const sceneManager = new SceneManager();
    const mesh = lambertMesh('TrackerLayers', 0.3);
    sceneManager.addGeometry(mesh, mesh.name);

    sceneManager.setGeometryOpacityFactor('TrackerLayers', 0.2);

    expect((mesh.material as MeshLambertMaterial).opacity).toBeCloseTo(0.06);
    expect((mesh.material as MeshLambertMaterial).transparent).toBe(true);
  });

  it('dims every mesh nested inside a matched Group', () => {
    const sceneManager = new SceneManager();
    const group = new Group();
    group.name = 'AtarDetailed';
    const child1 = lambertMesh('child1', 0.15);
    const child2 = lambertMesh('child2', 0.15);
    group.add(child1, child2);
    sceneManager.addGeometry(group, group.name);

    sceneManager.setGeometryOpacityFactor('AtarDetailed', 0.2);

    expect((child1.material as MeshLambertMaterial).opacity).toBeCloseTo(0.03);
    expect((child2.material as MeshLambertMaterial).opacity).toBeCloseTo(0.03);
  });

  it('dims every mesh sharing a name together, like setGeometryVisibility does', () => {
    const sceneManager = new SceneManager();
    const top = new Group();
    top.name = 'PIONEER Default LYSO';
    const ring1 = lambertMesh('HaloInstallation', 1);
    const ring2 = lambertMesh('HaloInstallation', 1);
    top.add(ring1, ring2);
    sceneManager.addGeometry(top, top.name);

    sceneManager.setGeometryOpacityFactor('HaloInstallation', 0.2);

    expect((ring1.material as MeshLambertMaterial).opacity).toBeCloseTo(0.2);
    expect((ring2.material as MeshLambertMaterial).opacity).toBeCloseTo(0.2);
  });

  it('does nothing if no object with that name exists', () => {
    const sceneManager = new SceneManager();
    expect(() => sceneManager.setGeometryOpacityFactor('DoesNotExist', 0.2)).not.toThrow();
  });

  it('caches the baseline opacity on first call and does not compound on repeated calls', () => {
    const sceneManager = new SceneManager();
    const mesh = lambertMesh('CrystalShell', 0.3);
    sceneManager.addGeometry(mesh, mesh.name);

    sceneManager.setGeometryOpacityFactor('CrystalShell', 0.2);
    sceneManager.setGeometryOpacityFactor('CrystalShell', 1);

    // Restoring to factor 1 must return to the true original baseline
    // (0.3), not the already-dimmed value the second call would otherwise
    // compound from if it re-read `material.opacity` as the baseline.
    expect((mesh.material as MeshLambertMaterial).opacity).toBeCloseTo(0.3);
  });

  it('handles MeshBasicMaterial as well as MeshLambertMaterial', () => {
    const sceneManager = new SceneManager();
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ opacity: 0.25 }));
    mesh.name = 'AtarProxy';
    sceneManager.addGeometry(mesh, mesh.name);

    sceneManager.setGeometryOpacityFactor('AtarProxy', 0.2);

    expect((mesh.material as MeshBasicMaterial).opacity).toBeCloseTo(0.05);
  });
});

describe('SceneManager.setEventDataOpacityByPredicate', () => {
  function basicMeshHit(z: number, opacity = 1): Mesh {
    const mesh = new Mesh(new BoxGeometry(0.3, 0.3, 0.3), new MeshBasicMaterial({ opacity }));
    mesh.userData['z'] = z;
    return mesh;
  }

  function dashedLineHit(z: number, opacity = 1): Line {
    const line = new Line(new BufferGeometry(), new LineDashedMaterial({ opacity }));
    line.userData['z'] = z;
    return line;
  }

  it('dims non-matching children and leaves matching ones at baseline (MeshBasicMaterial)', () => {
    const sceneManager = new SceneManager();
    const collection = new Group();
    collection.name = 'RNTupleAtar';
    const inLayer = basicMeshHit(0, 1);
    const outOfLayer = basicMeshHit(5, 1);
    collection.add(inLayer, outOfLayer);
    sceneManager.addEventDataGroup(collection);

    sceneManager.setEventDataOpacityByPredicate('RNTupleAtar', (userData) => userData['z'] === 0, 0.2);

    expect((inLayer.material as MeshBasicMaterial).opacity).toBeCloseTo(1);
    expect((outOfLayer.material as MeshBasicMaterial).opacity).toBeCloseTo(0.2);
  });

  it('handles LineDashedMaterial hits (ATAR track-mode dashed lines), not just Mesh', () => {
    const sceneManager = new SceneManager();
    const collection = new Group();
    collection.name = 'RNTupleAtar';
    const inLayer = dashedLineHit(0, 1);
    const outOfLayer = dashedLineHit(5, 1);
    collection.add(inLayer, outOfLayer);
    sceneManager.addEventDataGroup(collection);

    sceneManager.setEventDataOpacityByPredicate('RNTupleAtar', (userData) => userData['z'] === 0, 0.2);

    expect((inLayer.material as LineDashedMaterial).opacity).toBeCloseTo(1);
    expect((outOfLayer.material as LineDashedMaterial).opacity).toBeCloseTo(0.2);
  });

  it('caches baseline opacity on first call and does not compound on repeated calls', () => {
    const sceneManager = new SceneManager();
    const collection = new Group();
    collection.name = 'RNTupleAtar';
    const hit = basicMeshHit(5, 0.8);
    collection.add(hit);
    sceneManager.addEventDataGroup(collection);

    sceneManager.setEventDataOpacityByPredicate('RNTupleAtar', () => false, 0.2);
    sceneManager.setEventDataOpacityByPredicate('RNTupleAtar', () => true, 1);

    // Restoring to "keep full opacity" must return to the true original
    // baseline (0.8), not 1.0 and not compounded from the dimmed value.
    expect((hit.material as MeshBasicMaterial).opacity).toBeCloseTo(0.8);
  });

  it('does nothing if no collection with that name exists', () => {
    const sceneManager = new SceneManager();
    expect(() =>
      sceneManager.setEventDataOpacityByPredicate('DoesNotExist', () => true, 0.2),
    ).not.toThrow();
  });

  it('does not match geometry-group objects, only event-data', () => {
    const sceneManager = new SceneManager();
    const geometryMesh = basicMeshHit(0, 1);
    sceneManager.addGeometry(geometryMesh, 'RNTupleAtar');

    sceneManager.setEventDataOpacityByPredicate('RNTupleAtar', () => false, 0.2);

    expect((geometryMesh.material as MeshBasicMaterial).opacity).toBeCloseTo(1);
  });
});

describe('SceneManager trajectory time clipping', () => {
  it('grows a trajectory step by step with the time cutoff instead of popping it in whole', () => {
    const sceneManager = new SceneManager();
    const geometry = new BufferGeometry();
    const line = new Line(geometry, new LineDashedMaterial());
    line.userData['time'] = 1;
    line.userData['stepTimes'] = new Float32Array([1, 2, 3, 4]);
    const group = new Group();
    group.add(line);
    sceneManager.addEventDataGroup(group);

    sceneManager.setEventDataTimeCutoff(2.5);
    expect(geometry.drawRange.count).toBe(2);
    expect(line.visible).toBe(true);

    sceneManager.setEventDataTimeCutoff(1.5);
    expect(line.visible).toBe(false); // a single point isn't a line yet

    sceneManager.setEventDataTimeCutoff(null);
    expect(geometry.drawRange.count).toBe(4);
    expect(line.visible).toBe(true);
  });
});
