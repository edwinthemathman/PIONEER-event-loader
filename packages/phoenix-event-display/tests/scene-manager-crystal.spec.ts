import { Mesh, BoxGeometry, MeshLambertMaterial, Color } from 'three';
import { SceneManager } from '../src/managers/scene-manager';

describe('SceneManager crystal highlighting', () => {
  let sceneManager: SceneManager;

  beforeEach(() => {
    sceneManager = new SceneManager();
  });

  it('highlights a crystal by name with an emissive glow', () => {
    // Create a test crystal mesh
    const crystal = new Mesh(
      new BoxGeometry(10, 10, 10),
      new MeshLambertMaterial({ color: 0xffffff, emissive: 0x000000 }),
    );
    crystal.name = 'crystal_000';
    sceneManager.getGeometryGroup().add(crystal);

    const glowColor = new Color(0xff0000);
    sceneManager.highlightCrystal('crystal_000', glowColor);

    const material = crystal.material as MeshLambertMaterial;
    expect(material.emissive.getHex()).toBe(0xff0000);
    // Original color should be cached
    expect(crystal.userData['originalColor']).toBe(0x000000);
  });

  it('caches original color on first highlight', () => {
    const crystal = new Mesh(
      new BoxGeometry(10, 10, 10),
      new MeshLambertMaterial({ color: 0xffffff, emissive: 0x112233 }),
    );
    crystal.name = 'test_crystal';
    sceneManager.getGeometryGroup().add(crystal);

    sceneManager.highlightCrystal('test_crystal', new Color(0xff0000));
    const firstCached = crystal.userData['originalColor'];

    // Highlight again with different color
    sceneManager.highlightCrystal('test_crystal', new Color(0x00ff00));
    const secondCached = crystal.userData['originalColor'];

    // Original color should remain cached from first call
    expect(firstCached).toBe(secondCached);
    expect(firstCached).toBe(0x112233);
  });

  it('resets all highlighted crystals to original emissive colors', () => {
    // Create two crystals
    const crystal1 = new Mesh(
      new BoxGeometry(10, 10, 10),
      new MeshLambertMaterial({ color: 0xffffff, emissive: 0x111111 }),
    );
    crystal1.name = 'crystal_000';
    sceneManager.getGeometryGroup().add(crystal1);

    const crystal2 = new Mesh(
      new BoxGeometry(10, 10, 10),
      new MeshLambertMaterial({ color: 0xffffff, emissive: 0x222222 }),
    );
    crystal2.name = 'crystal_001';
    sceneManager.getGeometryGroup().add(crystal2);

    // Highlight both
    sceneManager.highlightCrystal('crystal_000', new Color(0xff0000));
    sceneManager.highlightCrystal('crystal_001', new Color(0x00ff00));

    // Verify they are highlighted
    expect((crystal1.material as MeshLambertMaterial).emissive.getHex()).toBe(0xff0000);
    expect((crystal2.material as MeshLambertMaterial).emissive.getHex()).toBe(0x00ff00);

    // Reset
    sceneManager.resetHighlightedCrystals();

    // Verify they are restored
    expect((crystal1.material as MeshLambertMaterial).emissive.getHex()).toBe(0x111111);
    expect((crystal2.material as MeshLambertMaterial).emissive.getHex()).toBe(0x222222);
  });

  it('handles highlighting non-existent crystals gracefully', () => {
    // Should not throw
    sceneManager.highlightCrystal('nonexistent_crystal', new Color(0xff0000));
    // And should not throw on reset either
    sceneManager.resetHighlightedCrystals();
  });
});
