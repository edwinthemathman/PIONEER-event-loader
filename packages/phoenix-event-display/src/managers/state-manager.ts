export interface CollectionInfo {
  name: string;
  visible: boolean;
}

export type CollectionVisibilityCallback = (name: string, visible: boolean) => void;

/**
 * Holds mutable UI-facing state: which event is loaded and which event-data
 * collections are currently visible. Mirrors Phoenix's state-manager.
 */
export class StateManager {
  private eventKey: string | null = null;
  private collections = new Map<string, CollectionInfo>();
  private visibilityCallbacks: CollectionVisibilityCallback[] = [];

  setEventData(eventKey: string): void {
    this.eventKey = eventKey;
  }

  getEventData(): string | null {
    return this.eventKey;
  }

  registerCollection(name: string): void {
    if (!this.collections.has(name)) {
      this.collections.set(name, { name, visible: true });
    }
  }

  getCollections(): CollectionInfo[] {
    return Array.from(this.collections.values());
  }

  setCollectionVisibility(name: string, visible: boolean): void {
    const collection = this.collections.get(name);
    if (collection) {
      collection.visible = visible;
      this.visibilityCallbacks.forEach((callback) => callback(name, visible));
    }
  }

  onCollectionVisibilityChange(callback: CollectionVisibilityCallback): void {
    this.visibilityCallbacks.push(callback);
  }

  clear(): void {
    this.eventKey = null;
    this.collections.clear();
  }
}
