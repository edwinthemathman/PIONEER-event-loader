// jsroot's package.json only declares types for its "." export condition;
// subpath exports like "jsroot/io" (used here instead of the "jsroot"
// barrel to avoid pulling jsdom into browser bundles - see
// loaders/rntuple-event-loader.ts) have no published types, so this mirrors
// the ambient `declare module 'jsroot/io'` jsroot itself ships for the
// top-level barrel.
declare module 'jsroot/io';
declare module 'jsroot/geom';
declare module 'jsroot/rntuple';
declare module 'jsroot/tree';
