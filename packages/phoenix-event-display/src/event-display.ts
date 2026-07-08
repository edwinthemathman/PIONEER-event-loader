import { Group, Object3D } from 'three';
import { SceneManager } from './managers/three-manager/scene-manager';
import { RendererManager } from './managers/three-manager/renderer-manager';
import { ControlsManager } from './managers/three-manager/controls-manager';
import { SelectionManager } from './managers/three-manager/selection-manager';
import { ColorManager } from './managers/three-manager/color-manager';
import { ImportManager, DetectorGeometryDescription } from './managers/three-manager/import-manager';
import { LoadingManager } from './managers/loading-manager';
import { StateManager } from './managers/state-manager';
import { UrlOptionsManager } from './managers/url-options-manager';
import { EventDataLoader } from './loaders/event-data-loader';

export type EventDataFormat = 'json' | 'root';

export interface EventDisplayConfig {
  /** ID of the DOM element the renderer's canvas will be mounted into. */
  elementId: string;
}

/**
 * Facade class that wires together all managers and loaders, mirroring
 * upstream Phoenix's EventDisplay. This is the main entry point a UI layer
 * (Angular, React, or plain JS) should use.
 */
export class EventDisplay {
  readonly sceneManager = new SceneManager();
  readonly rendererManager = new RendererManager();
  readonly controlsManager: ControlsManager;
  readonly selectionManager = new SelectionManager();
  readonly colorManager = new ColorManager();
  readonly importManager = new ImportManager();
  readonly loadingManager = new LoadingManager();
  readonly stateManager = new StateManager();
  readonly urlOptionsManager = new UrlOptionsManager();

  private container?: HTMLElement;
  private animationHandle?: number;

  constructor(private readonly config: EventDisplayConfig) {
    this.controlsManager = new ControlsManager(1);
  }

  /** Sets up the renderer/scene/camera/controls and starts the render loop. */
  init(): void {
    const container = document.getElementById(this.config.elementId);
    if (!container) {
      throw new Error(`No element found with id "${this.config.elementId}"`);
    }
    this.container = container;

    this.rendererManager.init(container);
    this.controlsManager.onResize(container.clientWidth / container.clientHeight);
    this.controlsManager.init(this.rendererManager.getDomElement());
    this.selectionManager.init(this.controlsManager.getCamera(), this.rendererManager.getRenderer(), [
      this.sceneManager.getGeometryGroup(),
      this.sceneManager.getEventDataGroup(),
    ]);

    this.animate();
  }

  private animate = (): void => {
    this.animationHandle = requestAnimationFrame(this.animate);
    this.controlsManager.update();
    this.rendererManager.render(this.sceneManager.getScene(), this.controlsManager.getCamera());
  };

  stop(): void {
    if (this.animationHandle !== undefined) {
      cancelAnimationFrame(this.animationHandle);
    }
  }

  /** Adds detector geometry, either a declarative JSON description or a pre-built Object3D. */
  loadGeometry(geometry: DetectorGeometryDescription | Object3D, name: string): void {
    const group =
      geometry instanceof Object3D
        ? this.importManager.importObject(geometry)
        : this.importManager.loadGeometryFromJSON(geometry);
    this.sceneManager.addGeometry(group, name);
  }

  /** Loads a single event (by key) from a parsed JSON/ROOT source using the given loader. */
  async loadEvent(rawSource: unknown, eventKey: string, loader: EventDataLoader): Promise<void> {
    const group = await loader.buildEventData(rawSource, eventKey, this.colorManager);
    this.registerCollections(group);
    this.sceneManager.addEventDataGroup(group);
    this.stateManager.setEventData(eventKey);
  }

  private registerCollections(eventGroup: Group): void {
    eventGroup.children.forEach((collection) => this.stateManager.registerCollection(collection.name));
  }

  clearEvent(): void {
    this.sceneManager.clearEventData();
    this.stateManager.clear();
  }

  resetCamera(): void {
    this.controlsManager.resetCamera();
  }

  getScene() {
    return this.sceneManager.getScene();
  }

  getStateManager(): StateManager {
    return this.stateManager;
  }
}
