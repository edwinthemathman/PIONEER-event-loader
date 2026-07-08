import { Component, EventEmitter, Input, Output } from '@angular/core';

export interface GeometryVisibilityOption {
  name: string;
  visible: boolean;
}

/**
 * A minimal overlay toolbar for the event display: reset the camera, toggle
 * detector geometry visibility, and load an event file from disk.
 *
 * NOTE (simplification vs. upstream Phoenix): real Phoenix's
 * phoenix-ui-components library has a much larger component catalog
 * (collection info panels, PDG lookup, VR entry point, etc.) - this
 * skeleton implements only this one toolbar for a first pass.
 */
@Component({
  selector: 'lib-event-display-toolbar',
  imports: [],
  templateUrl: './event-display-toolbar.html',
  styleUrl: './event-display-toolbar.scss',
})
export class EventDisplayToolbar {
  @Input() geometries: GeometryVisibilityOption[] = [];

  @Output() resetCamera = new EventEmitter<void>();
  @Output() toggleGeometry = new EventEmitter<string>();
  @Output() fileSelected = new EventEmitter<File>();
  @Output() loadRootDemo = new EventEmitter<void>();

  onResetCamera(): void {
    this.resetCamera.emit();
  }

  onLoadRootDemo(): void {
    this.loadRootDemo.emit();
  }

  onToggleGeometry(name: string): void {
    this.toggleGeometry.emit(name);
  }

  onFileInputChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      this.fileSelected.emit(file);
    }
    input.value = '';
  }
}
