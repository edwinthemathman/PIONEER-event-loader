/** Names of the physics object collections a loader can produce. */
export type CollectionType = 'Tracks' | 'Hits' | 'Jets' | 'Vertices' | 'MissingEnergy';

/** Default hex color per collection type, used when event data doesn't specify its own color. */
export const DEFAULT_COLLECTION_COLORS: Record<CollectionType, string> = {
  Tracks: '#ff9900',
  Hits: '#66ccff',
  Jets: '#ffd700',
  Vertices: '#ff00ff',
  MissingEnergy: '#ff0000',
};

/** Name of the top-level scene group holding detector geometry. */
export const GEOMETRY_GROUP_NAME = 'Geometries';

/** Name of the top-level scene group holding event data (tracks, hits, ...). */
export const EVENT_DATA_GROUP_NAME = 'EventData';

/** Default camera settings for a generic collider detector scaled scene. */
export const DEFAULT_CAMERA = {
  fov: 60,
  near: 0.1,
  far: 10000,
  position: [800, 400, 800] as [number, number, number],
};
