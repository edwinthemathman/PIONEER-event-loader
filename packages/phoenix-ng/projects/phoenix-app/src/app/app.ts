import { AfterViewInit, Component, signal } from '@angular/core';
import { EventDisplayToolbar, GeometryFileOption, GeometryVisibilityOption } from './components/event-display-toolbar/event-display-toolbar';
import { EventDisplayService } from './services/event-display.service';

/** Synthetic path used to select the procedural generic-detector geometry from the same dropdown as the real ROOT files. */
const PROCEDURAL_GEOMETRY_PATH = '__procedural__';

@Component({
  selector: 'app-root',
  imports: [EventDisplayToolbar],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements AfterViewInit {
  protected readonly title = signal('phoenix-app');
  protected readonly geometries = signal<GeometryVisibilityOption[]>([]);
  protected readonly geometryFiles = signal<GeometryFileOption[]>([]);
  protected readonly selectedGeometryFile = signal(PROCEDURAL_GEOMETRY_PATH);
  protected readonly rootDemoVisible = signal(false);

  constructor(private readonly eventDisplayService: EventDisplayService) {}

  async ngAfterViewInit(): Promise<void> {
    this.eventDisplayService.init('event-display');

    const rootFiles = await this.eventDisplayService.listRootGeometryFiles();
    this.geometryFiles.set([
      { label: 'Generic Detector (procedural)', path: PROCEDURAL_GEOMETRY_PATH },
      ...rootFiles,
    ]);

    // Default to the first real ROOT detector geometry.
    await this.selectGeometryFile(rootFiles[0]);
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

  async onGeometryFileSelected(file: GeometryFileOption): Promise<void> {
    await this.selectGeometryFile(file);
  }

  private async selectGeometryFile(file: GeometryFileOption): Promise<void> {
    const label =
      file.path === PROCEDURAL_GEOMETRY_PATH
        ? await this.loadProceduralGeometry()
        : await this.loadRootGeometryFile(file);

    this.selectedGeometryFile.set(file.path);
    this.geometries.set([{ name: label, visible: true }]);
  }

  private async loadProceduralGeometry(): Promise<string> {
    await this.eventDisplayService.loadDemoGeometry();
    return 'Generic Detector';
  }

  private async loadRootGeometryFile(file: GeometryFileOption): Promise<string> {
    await this.eventDisplayService.loadRootGeometry(file);
    return file.label;
  }

  async onFileSelected(file: File): Promise<void> {
    if (file.name.endsWith('.root')) {
      await this.eventDisplayService.loadRootFile(file);
    } else {
      const json = JSON.parse(await file.text());
      await this.eventDisplayService.loadJsonEvent(json);
    }
    // loadRootFile/loadJsonEvent both clear any previously loaded event data,
    // including the ROOT demo overlay, so reset the toggle button to match.
    this.rootDemoVisible.set(false);
  }

  async onLoadRootDemo(): Promise<void> {
    this.rootDemoVisible.set(await this.eventDisplayService.toggleRootDemo());
  }
}
