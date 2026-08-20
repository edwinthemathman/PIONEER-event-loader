import { Group, Vector3, Color } from 'three';
import { EventDataLoader } from './event-data-loader';
import { ColorManager } from '../managers/color-manager';
import { buildTrack, buildHit } from './objects/tracks';

/** A single track instance in the native Phoenix JSON schema. */
export interface TrackInstance {
  pos: [number, number, number][];
  color?: string;
}

/** A single hit instance in the native Phoenix JSON schema. */
export interface HitInstance {
  pos: [number, number, number];
  color?: string;
}

/**
 * The native Phoenix nested JSON event data schema, confirmed against a real
 * upstream sample (HSF/phoenix `assets/files/event_data/atlas.json`):
 *
 *   { "<run>/<event>": { "<ObjectType>": { "<CollectionName>": [ {...} ] } } }
 *
 * This skeleton only implements the "Tracks" and "Hits" object types; other
 * types (Jets, Vertices, MissingEnergy, CaloCells, ...) are recognized by key
 * but skipped - see README "Simplifications".
 */
export type PhoenixEventDataJSON = Record<
  string,
  {
    Tracks?: Record<string, TrackInstance[]>;
    Hits?: Record<string, HitInstance[]>;
    [otherObjectType: string]: unknown;
  }
>;

const SUPPORTED_TYPES = new Set(['Tracks', 'Hits']);

export class PhoenixLoader extends EventDataLoader {
  /** Parses raw JSON text into the Phoenix event data structure. */
  parseEventFile(jsonText: string): PhoenixEventDataJSON {
    return JSON.parse(jsonText) as PhoenixEventDataJSON;
  }

  getEventList(rawSource: unknown): string[] {
    return Object.keys(rawSource as PhoenixEventDataJSON);
  }

  buildEventData(rawSource: unknown, eventKey: string, colorManager: ColorManager): Group {
    const data = rawSource as PhoenixEventDataJSON;
    const event = data[eventKey];
    if (!event) {
      throw new Error(`No event found for key "${eventKey}"`);
    }

    const eventGroup = new Group();
    eventGroup.name = eventKey;

    // Unlike the ROOT loader, there's no file parsing here at all - the
    // JSON is already a plain JS object, so this just walks its nested
    // shape (ObjectType -> CollectionName -> instances) and turns each
    // instance directly into a three.js object.
    for (const objectType of Object.keys(event)) {
      if (!SUPPORTED_TYPES.has(objectType)) {
        continue;
      }

      const collections = event[objectType] as Record<string, (TrackInstance | HitInstance)[]>;
      for (const collectionName of Object.keys(collections)) {
        const collectionGroup = new Group();
        collectionGroup.name = collectionName;

        const instances = collections[collectionName];
        if (objectType === 'Tracks') {
          for (const instance of instances as TrackInstance[]) {
            const points = instance.pos.map(([x, y, z]) => new Vector3(x, y, z));
            const color = new Color(instance.color ?? colorManager.getColorForType('Tracks'));
            collectionGroup.add(buildTrack(points, color));
          }
        } else if (objectType === 'Hits') {
          for (const instance of instances as HitInstance[]) {
            const [x, y, z] = instance.pos;
            const color = new Color(instance.color ?? colorManager.getColorForType('Hits'));
            collectionGroup.add(buildHit(new Vector3(x, y, z), color));
          }
        }

        eventGroup.add(collectionGroup);
      }
    }

    return eventGroup;
  }
}
