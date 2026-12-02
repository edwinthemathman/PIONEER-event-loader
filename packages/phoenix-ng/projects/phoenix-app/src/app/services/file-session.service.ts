import { Injectable, inject, signal } from '@angular/core';
import {
  classifyFile,
  GeometryCandidate,
  GeometryChoice,
  GeometryFormat,
  geometryFileSha1,
  geometryFormatOf,
  pickGeometry,
  readSimGeometryInfo,
  runStem,
  SimGeometryInfo,
} from 'phoenix-event-display';
import { EventDisplayService } from './event-display.service';

/**
 * Everything a user can look at in this session: the bundled demo runs, a
 * run folder mounted into Docker (assets/config/user-files.json), and files
 * opened or dropped in the browser - simulations, their reconstruction, and
 * geometry in any format PIONEER produces. Pairs each simulation with the
 * geometry it was made with (same geometry SHA1, then same file name, then
 * the bundled default) and says how it chose.
 *
 * Files opened in the browser are read locally; nothing is uploaded.
 */
export interface SimulationEntry {
  id: string;
  label: string;
  source: string | File;
  /** Paired reconstruction; `undefined` = look for `<name>_rec.root` next to a URL. */
  reco?: string | File | null;
  origin: 'bundled' | 'mounted' | 'opened';
}

export interface GeometryEntry {
  id: string;
  label: string;
  source: string | File;
  fileName: string;
  format: GeometryFormat;
  /** Geometry SHA1 if known (GDML trailer, or listed for a bundled file); undefined = not read yet. */
  sha1?: string | null;
  isDefault?: boolean;
  origin: 'bundled' | 'mounted' | 'opened';
}

export interface GeometryStatus {
  geometry: GeometryEntry | null;
  /** How it was chosen: by the pairing rules, or picked by the user. */
  reason: GeometryChoice['reason'] | 'chosen';
  /** The run records a geometry and this one is not proven to be it. */
  uncertain: boolean;
  recorded: SimGeometryInfo | null;
  /** Parts of the geometry file that could not be drawn exactly. */
  warnings: string[];
}

export interface FileNote {
  name: string;
  text: string;
  level: 'info' | 'warn';
}

interface ListedFile {
  label: string;
  path: string;
  reco?: string;
}

interface BundledGeometry extends ListedFile {
  geometrySha1?: string;
  default?: boolean;
}

const isMesh = (format: GeometryFormat): boolean => !['root', 'gdml', 'tg'].includes(format);

@Injectable({ providedIn: 'root' })
export class FileSessionService {
  private readonly eventDisplayService = inject(EventDisplayService);

  readonly simulations = signal<SimulationEntry[]>([]);
  /** Detector geometries (meshes are extra parts, see extraParts). */
  readonly geometries = signal<GeometryEntry[]>([]);
  /** Mesh files added alongside the detector, by group name. */
  readonly extraParts = signal<Array<{ id: string; label: string }>>([]);
  readonly currentSimulationId = signal<string | null>(null);
  readonly loadedGeometryId = signal<string | null>(null);
  /** Set when the user picks a geometry by hand; pairing then stays out of the way. */
  readonly pinnedGeometryId = signal<string | null>(null);
  readonly geometryStatus = signal<GeometryStatus | null>(null);
  readonly notes = signal<FileNote[]>([]);

  private nextId = 0;

  /** Reads the bundled and mounted file lists. */
  async init(): Promise<void> {
    const [geometries, simulations, mounted] = await Promise.all([
      this.fetchJson<BundledGeometry[]>('assets/config/root-geometries.json', []),
      this.fetchJson<ListedFile[]>('assets/config/root-simulations.json', []),
      this.fetchJson<unknown>('assets/config/user-files.json', null),
    ]);
    this.geometries.set(
      geometries.map((g, i) => ({
        id: `bundled-geometry-${i}`,
        label: g.label,
        source: g.path,
        fileName: g.path,
        format: geometryFormatOf(g.path) ?? 'root',
        sha1: g.geometrySha1?.toLowerCase() ?? null,
        isDefault: g.default ?? i === 0,
        origin: 'bundled',
      })),
    );
    this.simulations.set(simulations.map((s, i) => ({ id: `bundled-sim-${i}`, label: s.label, source: s.path, reco: s.reco, origin: 'bundled' })));
    this.addMounted(mounted);
  }

  /**
   * Mounted run folder (docker/10-user-data.sh). Accepts the current
   * `{ simulations, geometries }` form and the older bare list of sims.
   */
  private addMounted(listing: unknown): void {
    if (!listing) return;
    const sims = (Array.isArray(listing) ? listing : (listing as { simulations?: ListedFile[] }).simulations ?? []) as ListedFile[];
    const geometries = (Array.isArray(listing) ? [] : (listing as { geometries?: ListedFile[] }).geometries ?? []) as ListedFile[];
    this.simulations.update((list) => [...list, ...sims.map((s) => ({ id: this.id('mounted-sim'), label: s.label, source: s.path, reco: s.reco ?? null, origin: 'mounted' as const }))]);
    const entries = geometries
      .map((g) => ({ g, format: geometryFormatOf(g.path) }))
      .filter((x): x is { g: ListedFile; format: GeometryFormat } => x.format !== null)
      .map(({ g, format }) => ({ id: this.id('mounted-geometry'), label: g.label, source: g.path, fileName: g.path, format, origin: 'mounted' as const }));
    this.geometries.update((list) => [...list, ...entries.filter((e) => !isMesh(e.format))]);
    // Mounted meshes are offered as parts to add, not loaded automatically.
    this.mountedMeshes = entries.filter((e) => isMesh(e.format));
  }

  /** Mesh files found in the mounted folder, for "Add part". */
  mountedMeshes: GeometryEntry[] = [];

  /**
   * Adds files the user opened or dropped. Meshes are added to the scene
   * straight away; simulations, reconstruction and detector geometry go
   * into the lists. Returns what the caller should show next.
   */
  async addFiles(files: File[]): Promise<{ simulation?: SimulationEntry; geometry?: GeometryEntry }> {
    const notes: FileNote[] = [];
    const sims: File[] = [];
    const recos = new Map<string, File>();
    const geometries: GeometryEntry[] = [];
    for (const file of files) {
      const name = file.webkitRelativePath || file.name;
      try {
        const kind = await classifyFile(file, file.name);
        if (kind.kind === 'sim') sims.push(file);
        else if (kind.kind === 'reco') recos.set(runStem(file.name), file);
        else if (kind.kind === 'geometry' && kind.format) {
          const entry: GeometryEntry = { id: this.id('opened-geometry'), label: name, source: file, fileName: file.name, format: kind.format, origin: 'opened' };
          if (isMesh(kind.format)) {
            await this.addPart(entry);
          } else {
            geometries.push(entry);
          }
        } else if (kind.note && !name.split('/').pop()!.startsWith('.')) {
          notes.push({ name, text: kind.note, level: kind.kind === 'geometry-config' ? 'warn' : 'info' });
        }
      } catch (error) {
        notes.push({ name, text: `Could not read: ${(error as Error).message}`, level: 'warn' });
      }
    }
    const simEntries: SimulationEntry[] = sims.map((file) => ({
      id: this.id('opened-sim'),
      label: `${file.webkitRelativePath || file.name} (your file)`,
      source: file,
      reco: recos.get(runStem(file.name)) ?? null,
      origin: 'opened',
    }));
    for (const [stem, reco] of recos) {
      if (!sims.some((s) => runStem(s.name) === stem)) {
        notes.push({ name: reco.name, text: 'Reconstruction without its _sim.root - open both together.', level: 'info' });
      }
    }
    this.simulations.update((list) => [...list, ...simEntries]);
    this.geometries.update((list) => [...list, ...geometries]);
    this.notes.set(notes);
    return { simulation: simEntries[0], geometry: geometries[0] };
  }

  /** Adds a mesh file as an extra, toggleable part next to the detector. */
  async addPart(entry: GeometryEntry): Promise<void> {
    const name = entry.label.split('/').pop() ?? entry.label;
    await this.eventDisplayService.loadGeometryFile(entry.source, name, entry.format, false);
    this.extraParts.update((parts) => [...parts.filter((p) => p.id !== name), { id: name, label: name }]);
  }

  /**
   * Loads the geometry `simulation` was made with, unless it's already
   * shown. Returns true when the detector geometry changed.
   */
  async prepareGeometry(simulation: SimulationEntry): Promise<boolean> {
    const recorded = await readSimGeometryInfo(simulation.source).catch(() => null);
    const pinned = this.geometries().find((g) => g.id === this.pinnedGeometryId());
    let choice: { candidate: GeometryEntry | null; reason: GeometryStatus['reason']; uncertain: boolean };
    if (pinned) {
      const proven = !!recorded?.geometrySha1 && (await this.sha1Of(pinned)) === recorded.geometrySha1;
      choice = { candidate: pinned, reason: 'chosen', uncertain: !!recorded?.geometrySha1 && !proven };
    } else {
      // The user's own geometry files are read for their SHA1 (once, cached): they win over a
      // bundled copy of the same build. Bundled files list theirs in root-geometries.json.
      if (recorded?.geometrySha1) {
        await Promise.all(this.geometries().filter((g) => g.sha1 === undefined).map((g) => this.sha1Of(g)));
      }
      const candidates: Array<GeometryCandidate & { entry: GeometryEntry }> = this.geometries().map((g) => ({
        id: g.id,
        label: g.label,
        sha1: g.sha1,
        fileName: g.fileName,
        isDefault: g.isDefault,
        entry: g,
      }));
      const picked = pickGeometry(recorded, candidates);
      choice = { candidate: (picked.candidate as (typeof candidates)[number] | null)?.entry ?? null, reason: picked.reason, uncertain: picked.uncertain };
    }
    const changed = await this.showGeometry(choice.candidate);
    this.geometryStatus.update((status) => ({
      geometry: choice.candidate,
      reason: choice.reason,
      uncertain: choice.uncertain,
      recorded,
      warnings: changed ? this.lastWarnings : status?.warnings ?? [],
    }));
    return changed;
  }

  /** The user picked a geometry (null = go back to automatic pairing). Returns true when it changed. */
  async chooseGeometry(id: string | null): Promise<boolean> {
    this.pinnedGeometryId.set(id);
    const entry = id ? this.geometries().find((g) => g.id === id) ?? null : null;
    const simulation = this.simulations().find((s) => s.id === this.currentSimulationId());
    if (simulation) {
      return this.prepareGeometry(simulation);
    }
    const target = entry ?? this.geometries().find((g) => g.isDefault) ?? this.geometries()[0] ?? null;
    const changed = await this.showGeometry(target);
    this.geometryStatus.set({ geometry: target, reason: entry ? 'chosen' : 'default', uncertain: false, recorded: null, warnings: this.lastWarnings });
    return changed;
  }

  private lastWarnings: string[] = [];

  private async showGeometry(entry: GeometryEntry | null): Promise<boolean> {
    if (!entry || entry.id === this.loadedGeometryId()) {
      return false;
    }
    const info = await this.eventDisplayService.loadGeometryFile(entry.source, entry.label, entry.format, true);
    if (info.sha1 && entry.sha1 === undefined) {
      entry.sha1 = info.sha1;
    }
    this.lastWarnings = info.warnings;
    this.loadedGeometryId.set(entry.id);
    return true;
  }

  private async sha1Of(entry: GeometryEntry): Promise<string | null> {
    if (entry.sha1 === undefined) {
      entry.sha1 = await geometryFileSha1(entry.source, entry.format).catch(() => null);
    }
    return entry.sha1 ?? null;
  }

  private id(prefix: string): string {
    return `${prefix}-${this.nextId++}`;
  }

  private async fetchJson<T>(url: string, fallback: T): Promise<T> {
    try {
      const response = await fetch(url);
      if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) return fallback;
      return (await response.json()) as T;
    } catch {
      return fallback;
    }
  }
}

/** Every File in a drop, walking into dropped folders. */
export async function filesFromDrop(transfer: DataTransfer): Promise<File[]> {
  const entries = [...transfer.items].map((item) => item.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (entries.length === 0) {
    return [...transfer.files];
  }
  const out: File[] = [];
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      Object.defineProperty(file, 'webkitRelativePath', { value: path + file.name });
      out.push(file);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      let batch: FileSystemEntry[];
      do {
        batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        for (const child of batch) await walk(child, `${path}${entry.name}/`);
      } while (batch.length > 0);
    }
  };
  for (const entry of entries) await walk(entry, '');
  return out;
}
