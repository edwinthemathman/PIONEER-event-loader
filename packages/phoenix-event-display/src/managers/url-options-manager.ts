/**
 * Parses `window.location.search` so an event can be deep-linked, e.g.
 * `?file=assets/files/event_data/default-event.json&type=json`. Mirrors
 * Phoenix's url-options-manager. Kept as a pure parser (no reference back to
 * EventDisplay) to avoid a circular dependency; callers decide what to do
 * with the parsed options.
 */
export class UrlOptionsManager {
  getURLOptions(search: string = typeof window !== 'undefined' ? window.location.search : ''): Record<string, string> {
    const params = new URLSearchParams(search);
    const options: Record<string, string> = {};
    params.forEach((value, key) => {
      options[key] = value;
    });
    return options;
  }
}
