import { Injectable } from '@angular/core';
import {
  EventDisplay,
  PhoenixLoader,
  JSRootEventLoader,
  DetectorGeometryDescription,
} from 'phoenix-event-display';

/**
 * Thin Angular wrapper around the framework-agnostic EventDisplay class
 * from phoenix-event-display. Keeps all three.js/loader logic in the core
 * library and only handles fetching assets + Angular DI here.
 */
@Injectable({ providedIn: 'root' })
export class EventDisplayService {
  private eventDisplay?: EventDisplay;
  private readonly phoenixLoader = new PhoenixLoader();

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

  async loadDemoEvent(): Promise<void> {
    const response = await fetch('assets/files/event_data/default-event.json');
    const json = await response.json();
    await this.loadJsonEvent(json);
  }

  /** Loads event data already in the native Phoenix JSON schema (e.g. from a user-selected file). */
  async loadJsonEvent(json: unknown): Promise<void> {
    const eventKey = this.phoenixLoader.getEventList(json)[0];
    await this.getEventDisplay().loadEvent(json, eventKey, this.phoenixLoader);
  }

  /** Loads the bundled real ROOT sample (upstream Phoenix's tracks_hits.root). */
  async loadRootDemo(): Promise<void> {
    await this.loadRootFile('assets/files/root/tracks_hits.root');
  }

  /** Loads any ROOT file (URL or browser File) using the default tracks/hits TList names. */
  async loadRootFile(source: string | File): Promise<void> {
    const loader = new JSRootEventLoader();
    const file = await loader.openRootFile(source);
    const eventKey = loader.getEventList(file).join('+') || 'event';
    await this.getEventDisplay().loadEvent(file, eventKey, loader);
  }

  resetCamera(): void {
    this.getEventDisplay().resetCamera();
  }

  setGeometryVisibility(name: string, visible: boolean): void {
    this.getEventDisplay().sceneManager.setGeometryVisibility(name, visible);
  }
}
