import { Component, EventEmitter, Output, computed, inject, signal } from '@angular/core';
import { FileSessionService, GeometryEntry, SimulationEntry } from '../../services/file-session.service';

/** File types the open dialogs offer; the content decides what each one is. */
const ACCEPT = '.root,.gdml,.tg,.obj,.stl,.ply,.gltf,.glb,.json';

/**
 * The top bar's "what am I looking at" controls: which run, which detector
 * geometry (paired automatically, or picked by hand), and opening your own
 * files or a whole run folder. Everything opened here stays in the browser.
 */
@Component({
  selector: 'lib-file-bar',
  standalone: true,
  templateUrl: './file-bar.html',
  styleUrl: './file-bar.scss',
})
export class FileBar {
  protected readonly session = inject(FileSessionService);
  protected readonly accept = ACCEPT;

  @Output() simulationChosen = new EventEmitter<SimulationEntry>();
  /** A geometry id, or null for "match each run automatically". */
  @Output() geometryChosen = new EventEmitter<string | null>();
  @Output() filesOpened = new EventEmitter<File[]>();

  protected readonly notesOpen = signal(false);

  protected readonly groups = computed(() => {
    const sims = this.session.simulations();
    return [
      { label: 'Demo runs', items: sims.filter((s) => s.origin === 'bundled') },
      { label: 'Mounted folder', items: sims.filter((s) => s.origin === 'mounted') },
      { label: 'Your files', items: sims.filter((s) => s.origin === 'opened') },
    ].filter((g) => g.items.length > 0);
  });

  /** One line on how the shown geometry was chosen. */
  protected readonly geometryLine = computed(() => {
    const status = this.session.geometryStatus();
    if (!status?.geometry) {
      return null;
    }
    const name = status.geometry.label;
    const recorded = status.recorded?.gdmlPath ? ` (${status.recorded.gdmlPath.split('/').pop()})` : '';
    const sha = status.recorded?.geometrySha1 ? status.recorded.geometrySha1.slice(0, 8) : null;
    if (status.uncertain) {
      return {
        warn: true,
        short: 'geometry may not match',
        long: `This run was made with geometry ${sha}${recorded}, and ${name} is not proven to be it. Open that run's .gdml (or the .root geometry-build wrote next to it) to match exactly.`,
      };
    }
    const how = { sha1: 'same geometry SHA1 as the run', 'file-name': 'same file name the run recorded', chosen: 'picked by you', default: 'default', only: 'only geometry available', none: '' }[status.reason];
    return { warn: false, short: how, long: `${name}: ${how}${sha ? ` · run geometry ${sha}` : ''}` };
  });

  protected onSimulation(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    const sim = this.session.simulations().find((s) => s.id === id);
    if (sim) {
      this.simulationChosen.emit(sim);
    }
  }

  protected onGeometry(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    this.geometryChosen.emit(id || null);
  }

  protected onPart(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const part = this.session.mountedMeshes.find((m) => m.id === select.value);
    select.value = '';
    if (part) {
      void this.session.addPart(part);
    }
  }

  protected onFiles(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length) {
      this.filesOpened.emit(files);
    }
  }

  protected geometryTitle(geometry: GeometryEntry): string {
    return `${geometry.label} (${geometry.format.toUpperCase()}${geometry.sha1 ? `, SHA1 ${geometry.sha1.slice(0, 8)}` : ''})`;
  }
}
