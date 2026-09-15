import { Group, Object3D } from 'three';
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
