import { Mesh, BoxGeometry, MeshLambertMaterial, Group } from 'three';
import { SceneManager } from '../src/managers/scene-manager';
import { heatColor } from '../src/helpers/heat-color';

function addCrystal(sceneManager: SceneManager): Mesh {
  const crystal = new Mesh(
    new BoxGeometry(10, 10, 10),
    new MeshLambertMaterial({ color: 0x4488cc, transparent: true, opacity: 0.3, depthWrite: false }),
  );
  crystal.name = 'CrystalShell';
  sceneManager.addGeometry(crystal, 'CrystalShell');
  return crystal;
}

describe('SceneManager calorimeter crystal lighting', () => {
  let sceneManager: SceneManager;

  beforeEach(() => {
    sceneManager = new SceneManager();
  });

  it('swaps a hit crystal to an opaque, heat-colored emissive material drawn after the shell', () => {
    const crystal = addCrystal(sceneManager);
    const unlit = crystal.material as MeshLambertMaterial;

    sceneManager.lightCrystal(crystal, { edep: 34.5, time: 205, fraction: 1 });

    const lit = crystal.material as MeshLambertMaterial;
    expect(lit).not.toBe(unlit);
    expect(lit.opacity).toBeGreaterThan(0.9);
    expect(lit.color.getHex()).toBe(heatColor(1).getHex());
    expect(lit.emissive.getHex()).not.toBe(0x000000);
    expect(crystal.renderOrder).toBe(2);
    expect(crystal.userData['litEdep']).toBe(34.5);
    expect(sceneManager.getLitCrystals()).toEqual([crystal]);
  });

  it('colors cooler crystals differently from the hottest', () => {
    const hot = addCrystal(sceneManager);
    const cool = addCrystal(sceneManager);
    sceneManager.lightCrystal(hot, { edep: 30, time: 0, fraction: 1 });
    sceneManager.lightCrystal(cool, { edep: 0.5, time: 0, fraction: 0.1 });

    expect((cool.material as MeshLambertMaterial).color.getHex()).not.toBe(
      (hot.material as MeshLambertMaterial).color.getHex(),
    );
  });

  it('restores the exact original material on reset, even after lighting a crystal twice', () => {
    // The old emissive-tint version cached "!originalColor", which treated a
    // black (0x000000) original as uncached and restored the glow instead.
    const crystal = addCrystal(sceneManager);
    const unlit = crystal.material;

    sceneManager.lightCrystal(crystal, { edep: 5, time: 0, fraction: 0.5 });
    sceneManager.lightCrystal(crystal, { edep: 9, time: 0, fraction: 0.8 });
    sceneManager.resetLitCrystals();

    expect(crystal.material).toBe(unlit);
    expect(crystal.renderOrder).toBe(0);
    expect(crystal.userData['litMaterial']).toBeUndefined();
    expect(sceneManager.getLitCrystals()).toEqual([]);
  });

  it('ignites each crystal only once the playback time cutoff reaches its shower', () => {
    const crystal = addCrystal(sceneManager);
    const unlit = crystal.material;
    sceneManager.lightCrystal(crystal, { edep: 20, time: 200, fraction: 1 });

    sceneManager.setEventDataTimeCutoff(150);
    expect(crystal.material).toBe(unlit);
    expect(crystal.userData['lit']).toBe(false);

    sceneManager.setEventDataTimeCutoff(250);
    expect(crystal.material).not.toBe(unlit);
    expect(crystal.userData['lit']).toBe(true);

    sceneManager.setEventDataTimeCutoff(null);
    expect(crystal.userData['lit']).toBe(true);
  });

  it('keeps a lit crystal bright when the calorimeter is dimmed, but dims its unlit state', () => {
    const crystal = addCrystal(sceneManager);
    const unlit = crystal.material as MeshLambertMaterial;
    sceneManager.lightCrystal(crystal, { edep: 20, time: 0, fraction: 1 });
    const litOpacity = (crystal.material as MeshLambertMaterial).opacity;

    sceneManager.setGeometryOpacityFactor('CrystalShell', 0.2);

    expect((crystal.material as MeshLambertMaterial).opacity).toBe(litOpacity);
    expect(unlit.opacity).toBeCloseTo(0.06);
  });

  it('leaves hit time series free of truth-overlay objects', () => {
    const hits = new Group();
    hits.name = 'RNTupleTracker';
    const hit = new Group();
    hit.userData['time'] = 5;
    hits.add(hit);
    const truth = new Group();
    truth.userData['excludeFromTimeSeries'] = true;
    const vertex = new Group();
    vertex.userData['time'] = 8;
    truth.add(vertex);
    const eventGroup = new Group();
    eventGroup.add(hits, truth);
    sceneManager.addEventDataGroup(eventGroup);

    expect(sceneManager.getEventDataTimeSeries()).toEqual([{ time: 5, pdgid: undefined }]);
  });
});
