import { AfterViewChecked, Component, ElementRef, Input, OnChanges, SimpleChanges, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RawRef } from 'phoenix-event-display';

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
export class DataInspectorPanel implements OnChanges, AfterViewChecked {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private needsScroll = false;

  @Input() eventKey = '';
  @Input() eventData: Record<string, unknown> | null = null;
  /** Reading every field of a real event (atar alone can be 1000+ hits) is much slower than the 3D view's tracker-only read, so this needs its own state distinct from "nothing loaded". */
  @Input() loading = false;

  /** The raw record a click in the 3D view pointed at: opened, highlighted and scrolled into view. */
  @Input() focus: RawRef | null = null;

  readonly maxChildren = MAX_CHILDREN;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['focus'] || changes['eventData']) {
      this.needsScroll = this.focus !== null;
    }
  }

  ngAfterViewChecked(): void {
    if (!this.needsScroll) {
      return;
    }
    const target = this.host.nativeElement.querySelector<HTMLElement>('.focused');
    if (target) {
      this.needsScroll = false;
      target.scrollIntoView({ block: 'center' });
    }
  }

  /** Path segments of the focused record: ['atar', '312'], ['calo'], or for the struct-of-arrays calo ['calo', '*', '4']. */
  private focusSegments(): string[] | null {
    if (!this.focus) {
      return null;
    }
    if (this.focus.index === undefined) {
      return [this.focus.field];
    }
    return this.focus.field === 'calo' ? ['calo', '*', String(this.focus.index)] : [this.focus.field, String(this.focus.index)];
  }

  /** Whether `path` is the focused record itself. */
  isFocused(path: string): boolean {
    const focus = this.focusSegments();
    const segments = path.split('/');
    return !!focus && focus.length === segments.length && focus.every((part, i) => part === '*' || part === segments[i]);
  }

  /** Whether `path` is the focused record or one of its ancestors, so it should be open. */
  onFocusPath(path: string): boolean {
    const focus = this.focusSegments();
    const segments = path.split('/');
    return !!focus && segments.length <= focus.length && segments.every((part, i) => focus[i] === '*' || focus[i] === part);
  }

  rootEntries(): TreeEntry[] {
    return this.entriesOf(this.eventData);
  }

  entriesOf(value: unknown, path = ''): TreeEntry[] {
    if (Array.isArray(value)) {
      const entries = value.slice(0, MAX_CHILDREN).map((child, i) => ({ key: String(i), value: child }));
      // A picked record past the first MAX_CHILDREN rows would otherwise be cut off.
      const wanted = this.focusedChildIndex(path);
      if (wanted !== null && wanted >= MAX_CHILDREN && wanted < value.length) {
        entries.push({ key: String(wanted), value: value[wanted] });
      }
      return entries;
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

  truncatedCount(value: unknown, path = ''): number {
    const wanted = this.focusedChildIndex(path);
    const extra = Array.isArray(value) && wanted !== null && wanted >= MAX_CHILDREN && wanted < value.length ? 1 : 0;
    return Math.max(0, this.totalChildren(value) - MAX_CHILDREN - extra);
  }

  /** If `arrayPath` is an array holding the focused element, that element's index. */
  private focusedChildIndex(arrayPath: string): number | null {
    const focus = this.focusSegments();
    if (!focus || arrayPath === '') {
      return null;
    }
    const segments = arrayPath.split('/');
    if (segments.length !== focus.length - 1 || !segments.every((part, i) => focus[i] === '*' || focus[i] === part)) {
      return null;
    }
    const index = Number(focus[focus.length - 1]);
    return Number.isInteger(index) ? index : null;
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
