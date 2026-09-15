import { Group, Object3D, Mesh, BoxGeometry, MeshLambertMaterial, MeshBasicMaterial } from 'three';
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
