import { AfterViewInit, Component, signal } from '@angular/core';
import { EventDisplayToolbar, GeometryVisibilityOption } from 'phoenix-ui-components';
import { EventDisplayService } from './services/event-display.service';

@Component({
  selector: 'app-root',
  imports: [EventDisplayToolbar],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements AfterViewInit {
  protected readonly title = signal('phoenix-app');
  protected readonly geometries = signal<GeometryVisibilityOption[]>([
    { name: 'Generic Detector', visible: true },
  ]);

  constructor(private readonly eventDisplayService: EventDisplayService) {}

  async ngAfterViewInit(): Promise<void> {
    this.eventDisplayService.init('event-display');
    await this.eventDisplayService.loadDemoGeometry();
    await this.eventDisplayService.loadDemoEvent();
  }

  onResetCamera(): void {
    this.eventDisplayService.resetCamera();
  }

  onToggleGeometry(name: string): void {
    const updated = this.geometries().map((geometry) =>
      geometry.name === name ? { ...geometry, visible: !geometry.visible } : geometry,
    );
    this.geometries.set(updated);
    const toggled = updated.find((geometry) => geometry.name === name)!;
    this.eventDisplayService.setGeometryVisibility(name, toggled.visible);
  }

  async onFileSelected(file: File): Promise<void> {
    if (file.name.endsWith('.root')) {
      await this.eventDisplayService.loadRootFile(file);
    } else {
      const json = JSON.parse(await file.text());
      await this.eventDisplayService.loadJsonEvent(json);
    }
  }

  async onLoadRootDemo(): Promise<void> {
    await this.eventDisplayService.loadRootDemo();
  }
}
