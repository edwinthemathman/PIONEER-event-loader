import { Component, Input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';

/** One key/value pair as handed to the recursive #node template. */
interface TreeEntry {
  key: string;
  value: unknown;
}

/** Internal ROOT/TObject bookkeeping fields present on every RNTuple record - real, but never interesting to look at, so hidden from the tree. */
const HIDDEN_KEYS = new Set(['_typename', ':_0']);

const MAX_CHILDREN = 25;

/**
 * Renders one event's real RNTuple field values (as returned by
 * RntupleEventLoader.inspectEvent()) as a collapsible tree - every actual
 * number/string/PDG code, not just field names. Long collections (e.g. an
 * ATAR hit list with 1000+ entries) are truncated with a count rather than
 * rendered in full, to keep the DOM (and the browser) responsive.
 */
@Component({
  selector: 'lib-data-inspector-panel',
  standalone: true,
  imports: [NgTemplateOutlet],
  templateUrl: './data-inspector-panel.html',
  styleUrl: './data-inspector-panel.scss',
})
export class DataInspectorPanel {
  @Input() eventKey = '';
  @Input() eventData: Record<string, unknown> | null = null;
  /** Reading every field of a real event (atar alone can be 1000+ hits) is much slower than the 3D view's tracker-only read, so this needs its own state distinct from "nothing loaded". */
  @Input() loading = false;

  readonly maxChildren = MAX_CHILDREN;

  rootEntries(): TreeEntry[] {
    return this.entriesOf(this.eventData);
  }

  entriesOf(value: unknown): TreeEntry[] {
    if (Array.isArray(value)) {
      return value.slice(0, MAX_CHILDREN).map((child, i) => ({ key: String(i), value: child }));
    }
    if (value && typeof value === 'object') {
      return Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !HIDDEN_KEYS.has(key))
        .slice(0, MAX_CHILDREN)
        .map(([key, child]) => ({ key, value: child }));
    }
    return [];
  }

  private totalChildren(value: unknown): number {
    if (Array.isArray(value)) {
      return value.length;
    }
    if (value && typeof value === 'object') {
      return Object.keys(value as Record<string, unknown>).filter((key) => !HIDDEN_KEYS.has(key)).length;
    }
    return 0;
  }

  truncatedCount(value: unknown): number {
    return Math.max(0, this.totalChildren(value) - MAX_CHILDREN);
  }

  isExpandable(value: unknown): boolean {
    return this.totalChildren(value) > 0;
  }

  /** True for a field RntupleEventLoader.inspectEvent() couldn't read (see its doc comment) - rendered as a warning instead of a tree. */
  isError(value: unknown): boolean {
    return !!value && typeof value === 'object' && '__error' in (value as Record<string, unknown>);
  }

  typeHint(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.length}]`;
    }
    if (value && typeof value === 'object') {
      const typeName = (value as { _typename?: string })._typename;
      return typeName ? `{${typeName}}` : '{…}';
    }
    return '';
  }

  formatLeaf(value: unknown): string {
    if (typeof value === 'number') {
      return Number.isInteger(value) ? String(value) : value.toPrecision(6);
    }
    if (value === null || value === undefined) {
      return 'null';
    }
    return String(value);
  }
}
