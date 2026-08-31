import { Group } from 'three';
import { ColorManager } from '../managers/color-manager';

/**
 * Contract every format-specific event data loader implements, so
 * EventDisplay.loadEvent() doesn't need to know whether the underlying
 * source is Phoenix-native JSON, a ROOT file, or anything else. Mirrors
 * Phoenix's event-data-loader.ts.
 */
export abstract class EventDataLoader {
  /**
   * List the available "run/event" keys found in a raw source. Synchronous
   * for in-memory formats (e.g. JSON); async for formats that must stream
   * data to enumerate events (e.g. RNTuple, which has no synchronous way to
   * read entry counts/values) - callers should always `await` the result.
   */
  abstract getEventList(rawSource: unknown): string[] | Promise<string[]>;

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
