import { Group } from 'three';
import { ColorManager } from '../managers/three-manager/color-manager';

/**
 * Contract every format-specific event data loader implements, so
 * EventDisplay.loadEvent() doesn't need to know whether the underlying
 * source is Phoenix-native JSON, a ROOT file, or anything else. Mirrors
 * Phoenix's event-data-loader.ts.
 */
export abstract class EventDataLoader {
  /** List the available "run/event" keys found in a raw source. */
  abstract getEventList(rawSource: unknown): string[];

  /**
   * Build a THREE.Group for a single event: one sub-group per collection
   * (Tracks, Hits, ...), ready to hand to SceneManager.addEventDataGroup().
   * Synchronous for in-memory formats (e.g. JSON); async for formats that
   * stream data (e.g. ROOT tree reads via jsroot) - callers should always
   * `await` the result.
   */
  abstract buildEventData(
    rawSource: unknown,
    eventKey: string,
    colorManager: ColorManager,
  ): Group | Promise<Group>;
}
