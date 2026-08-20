import { Injectable } from '@angular/core';
import { Group } from 'three';
import {
  EventDisplay,
  PhoenixLoader,
  JSRootEventLoader,
  DetectorGeometryDescription,
} from 'phoenix-event-display';

/** One entry in assets/config/root-geometries.json. */
export interface RootGeometryFile {
  label: string;
  path: string;
}

/**
 * Thin Angular wrapper around the framework-agnostic EventDisplay class
 * from phoenix-event-display. Keeps all three.js/loader logic in the core
 * library and only handles fetching assets + Angular DI here.
 */
@Injectable({ providedIn: 'root' })
export class EventDisplayService {
  private eventDisplay?: EventDisplay;
  private readonly phoenixLoader = new PhoenixLoader();
  private rootDemoGroup?: Group;

  init(elementId: string): EventDisplay {
    this.eventDisplay = new EventDisplay({ elementId });
    this.eventDisplay.init();
    return this.eventDisplay;
  }

  getEventDisplay(): EventDisplay {
    if (!this.eventDisplay) {
      throw new Error('EventDisplayService.init() must be called first');
    }
    return this.eventDisplay;
  }

  async loadDemoGeometry(): Promise<void> {
    const response = await fetch('assets/geometry/generic/generic-detector.json');
    const description = (await response.json()) as DetectorGeometryDescription;
    this.getEventDisplay().loadGeometry(description, description.name);
  }

  /** Lists the real ROOT detector geometry files available under assets/geometry/pioneer/. */
  async listRootGeometryFiles(): Promise<RootGeometryFile[]> {
    const response = await fetch('assets/config/root-geometries.json');
    return (await response.json()) as RootGeometryFile[];
  }

  /**
   * Loads real detector geometry from a ROOT file's TGeoManager (see
   * ImportManager.loadGeometryFromRoot() in phoenix-event-display).
   * Replaces whatever geometry is currently shown.
   */
  async loadRootGeometry(file: RootGeometryFile): Promise<void> {
    const response = await fetch(file.path);
    const buffer = await response.arrayBuffer();
    await this.getEventDisplay().loadGeometryFromRoot(buffer, file.label);
  }

  async loadDemoEvent(): Promise<void> {
    const response = await fetch('assets/files/event_data/default-event.json');
    const json = await response.json();
    await this.loadJsonEvent(json);
  }

  /** Loads event data already in the native Phoenix JSON schema (e.g. from a user-selected file), replacing whatever event data is currently shown. */
  async loadJsonEvent(json: unknown): Promise<void> {
    this.clearCurrentEvent();
    const eventKey = this.phoenixLoader.getEventList(json)[0];
    await this.getEventDisplay().loadEvent(json, eventKey, this.phoenixLoader);
  }

  /**
   * Toggles the bundled real ROOT sample (upstream Phoenix's tracks_hits.root)
   * on top of whichever geometry/event is currently shown. Fetches and builds
   * it once, then just flips visibility on subsequent calls so re-toggling is
   * instant and doesn't touch the rest of the scene. Returns the new visible state.
   */
  async toggleRootDemo(): Promise<boolean> {
    if (this.rootDemoGroup) {
      this.rootDemoGroup.visible = !this.rootDemoGroup.visible;
      return this.rootDemoGroup.visible;
    }

    const loader = new JSRootEventLoader();
    const file = await loader.openRootFile('assets/files/root/tracks_hits.root');
    const eventKey = loader.getEventList(file).join('+') || 'event';
    this.rootDemoGroup = await this.getEventDisplay().loadEvent(file, eventKey, loader);
    return true;
  }

  /** Loads any ROOT file (URL or browser File) using the default tracks/hits TList names, replacing whatever event data is currently shown. */
  async loadRootFile(source: string | File): Promise<void> {
    this.clearCurrentEvent();
    const loader = new JSRootEventLoader();
    const file = await loader.openRootFile(source);
    const eventKey = loader.getEventList(file).join('+') || 'event';
    await this.getEventDisplay().loadEvent(file, eventKey, loader);
  }

  /** Clears all currently loaded event data, including the ROOT demo overlay if toggled on (its stale group reference would otherwise linger after being removed from the scene). */
  private clearCurrentEvent(): void {
    this.getEventDisplay().clearEvent();
    this.rootDemoGroup = undefined;
  }

  resetCamera(): void {
    this.getEventDisplay().resetCamera();
  }

  setGeometryVisibility(name: string, visible: boolean): void {
    this.getEventDisplay().sceneManager.setGeometryVisibility(name, visible);
  }
}
