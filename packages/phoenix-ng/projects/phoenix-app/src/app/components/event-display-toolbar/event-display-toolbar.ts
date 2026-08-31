import { Component, EventEmitter, Input, Output } from '@angular/core';

export interface GeometryVisibilityOption {
  name: string;
  visible: boolean;
}

/** One selectable entry in the ROOT geometry file dropdown. */
export interface GeometryFileOption {
  label: string;
  path: string;
}

/**
 * A minimal overlay toolbar for the event display: reset the camera, toggle
 * detector geometry visibility, and load an event file from disk.
 *
 * NOTE (simplification vs. upstream Phoenix): upstream Phoenix's UI
 * component catalog is much larger (collection info panels, PDG lookup,
 * VR entry point, etc.) - this skeleton implements only this one toolbar
 * for a first pass.
 */
@Component({
  selector: 'lib-event-display-toolbar',
  imports: [],
  templateUrl: './event-display-toolbar.html',
  styleUrl: './event-display-toolbar.scss',
})
export class EventDisplayToolbar {
  @Input() geometries: GeometryVisibilityOption[] = [];
  @Input() geometryFiles: GeometryFileOption[] = [];
  @Input() selectedGeometryFile = '';
  @Input() rootDemoVisible = false;
  /** Real time range (ns) of the currently loaded event, if its loader reported one (currently only RNTuple data does) - null hides the scrubber. */
  @Input() timeRange: { min: number; max: number } | null = null;
  @Input() timeCutoff: number | null = null;

  @Output() resetCamera = new EventEmitter<void>();
  @Output() toggleGeometry = new EventEmitter<string>();
  @Output() fileSelected = new EventEmitter<File>();
  @Output() loadRootDemo = new EventEmitter<void>();
  @Output() geometryFileSelected = new EventEmitter<GeometryFileOption>();
  @Output() timeCutoffChanged = new EventEmitter<number>();

  onResetCamera(): void {
    this.resetCamera.emit();
  }

  onLoadRootDemo(): void {
    this.loadRootDemo.emit();
  }

  onToggleGeometry(name: string): void {
    this.toggleGeometry.emit(name);
  }

  onGeometryFileChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const file = this.geometryFiles.find((f) => f.path === select.value);
    if (file) {
      this.geometryFileSelected.emit(file);
    }
  }

  onFileInputChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      this.fileSelected.emit(file);
    }
    input.value = '';
  }

  onTimeCutoffInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.timeCutoffChanged.emit(Number(input.value));
  }
}
