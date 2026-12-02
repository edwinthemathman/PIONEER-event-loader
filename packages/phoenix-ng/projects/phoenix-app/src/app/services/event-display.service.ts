import { Injectable } from '@angular/core';
import {
  EventDisplay,
  RntupleEventLoader,
  AtarViewController,
  AtarViewPreset,
  isRNTupleFile,
  HoverCallback,
  PickAnchorCallback,
  PickCallback,
  CrystalEnergy,
  AtarRenderMode,
  SelectionCallback,
  ParticleInfo,
  EventTruth,
  RecoFile,
  RecoSummary,
} from 'phoenix-event-display';

/** One entry in assets/config/root-geometries.json. */
export interface RootGeometryFile {
  label: string;
  path: string;
}

/** One entry in assets/config/root-simulations.json. */
export interface RootSimulationFile {
  label: string;
  path: string;
}

/**
 * Thin Angular wrapper around the framework-agnostic EventDisplay class
 * from phoenix-event-display. Keeps all three.js/loader logic in the core
 * library and only handles fetching assets + Angular DI here.
 */
@Injectable({ providedIn: 'root' })
export class EventDisplayService {
  private eventDisplay?: EventDisplay;
  private eventTimeRange: { min: number; max: number } | null = null;

  // Real RNTuple files (michel_sim.root/pienu_sim.root) hold hundreds of
  // events; these track the currently open file so loadRntupleEvent() can
  // switch between them without reopening or re-scanning the file each time.
  private rntupleLoader?: RntupleEventLoader;
  private rntupleFile?: unknown;
  private eventKeys: string[] = [];
  private currentEventIndex = 0;

  init(elementId: string): EventDisplay {
    this.eventDisplay = new EventDisplay({ elementId });
    this.eventDisplay.init();
    return this.eventDisplay;
  }

  getEventDisplay(): EventDisplay {
    if (!this.eventDisplay) {
      throw new Error('EventDisplayService.init() must be called first');
    }
    return this.eventDisplay;
  }

  /** Lists the real ROOT detector geometry files available under assets/geometry/pioneer/. */
  async listRootGeometryFiles(): Promise<RootGeometryFile[]> {
    const response = await fetch('assets/config/root-geometries.json');
    return (await response.json()) as RootGeometryFile[];
  }

  /** Lists the real PIONEER simulation files available under assets/files/root/simulations/ (see .gitignore - these are local-only, not committed). */
  async listRootSimulationFiles(): Promise<RootSimulationFile[]> {
    const response = await fetch('assets/config/root-simulations.json');
    const bundled = (await response.json()) as RootSimulationFile[];
    return [...bundled, ...(await this.listUserSimulationFiles())];
  }

  /** Files from a run directory mounted into the Docker image (see docker/10-user-data.sh). Absent outside Docker, which is normal. */
  private async listUserSimulationFiles(): Promise<RootSimulationFile[]> {
    try {
      const response = await fetch('assets/config/user-files.json');
      if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) {
        return [];
      }
      return (await response.json()) as RootSimulationFile[];
    } catch {
      return [];
    }
  }

  /**
   * Loads real detector geometry from a ROOT file's TGeoManager (see
   * ImportManager.loadGeometryFromRoot() in phoenix-event-display).
   * Replaces whatever geometry is currently shown.
   */
  async loadRootGeometry(file: RootGeometryFile): Promise<void> {
    const response = await fetch(file.path);
    const buffer = await response.arrayBuffer();
    await this.getEventDisplay().loadGeometryFromRoot(buffer, file.label);
  }

  /**
   * Loads a PIONEER RNTuple simulation file (URL or browser File),
   * replacing whatever event data is currently shown. RNTuple files hold
   * many real events per file - this loads the first one and keeps the
   * opened file/loader around so loadRntupleEvent() can switch to any of
   * the others afterward without re-reading the file from scratch.
   */
  async loadRootFile(source: string | File): Promise<void> {
    const loader = new RntupleEventLoader();
    const file = await loader.openRootFile(source);

    if (!isRNTupleFile(file)) {
      throw new Error('Unsupported ROOT file: expected a PIONEER RNTuple simulation file.');
    }

    this.eventKeys = await loader.getEventList(file);
    loader.setRecoFile(typeof source === 'string' ? await this.openPairedReco(source) : null);
    this.rntupleLoader = loader;
    this.rntupleFile = file;
    await this.loadRntupleEvent(0);
  }

  /**
   * PIONEER's pipeline names reconstruction output after its sim input
   * (`<name>_sim.root` → `<name>_rec.root`), so a bundled sim file's reco,
   * if it was generated, sits right next to it. Missing reco is normal, not
   * an error.
   */
  private async openPairedReco(simPath: string): Promise<RecoFile | null> {
    if (!/_sim\.root$/.test(simPath)) {
      return null;
    }
    const recoPath = simPath.replace(/_sim\.root$/, '_rec.root');
    try {
      const head = await fetch(recoPath, { method: 'HEAD' });
      if (!head.ok) {
        return null;
      }
      return await RecoFile.open(recoPath);
    } catch (error) {
      console.warn(`No usable reconstruction at ${recoPath}`, error);
      return null;
    }
  }

  getEventReco(): { reconstructed: boolean; summary: RecoSummary | null } | null {
    return this.getEventDisplay().getEventReco();
  }

  /**
   * Switches to a different event (by index into getEventKeys()) within the
   * RNTuple file most recently opened by loadRootFile() - reuses the already
   * -open file and loader, so this only re-reads the one requested entry
   * rather than the whole file. No-op if no RNTuple file is currently open.
   */
  async loadRntupleEvent(index: number): Promise<void> {
    const loader = this.rntupleLoader;
    const file = this.rntupleFile;
    if (!loader || !file || this.eventKeys.length === 0) {
      return;
    }
    this.currentEventIndex = Math.max(0, Math.min(index, this.eventKeys.length - 1));
    this.clearCurrentEvent();
    const eventKey = this.eventKeys[this.currentEventIndex];
    const group = await this.getEventDisplay().loadEvent(file, eventKey, loader);
    this.eventTimeRange = (group.userData['timeRange'] as { min: number; max: number } | undefined) ?? null;
  }

  /** All event keys ("run/event") in the RNTuple file currently open for browsing - empty if none is (e.g. a JSON or old-format ROOT load). */
  getEventKeys(): string[] {
    return this.eventKeys;
  }

  /** Index into getEventKeys() of the event currently shown. */
  getCurrentEventIndex(): number {
    return this.currentEventIndex;
  }

  /** Every real field value ("info", "init", "decay", "atar", "tracker", "calo", "sipm", "upstream") for the event currently shown - null if no RNTuple file is open. See RntupleEventLoader.inspectEvent(). */
  async inspectCurrentEvent(): Promise<Record<string, unknown> | null> {
    if (!this.rntupleLoader || !this.rntupleFile || this.eventKeys.length === 0) {
      return null;
    }
    const eventKey = this.eventKeys[this.currentEventIndex];
    return this.rntupleLoader.inspectEvent(this.rntupleFile, eventKey);
  }

  /** The loaded event's real time range, if the loader that built it reported one (currently only RntupleEventLoader does) - null otherwise. */
  getEventTimeRange(): { min: number; max: number } | null {
    return this.eventTimeRange;
  }

  /** Every time-tagged hit's time/pdgid in the currently loaded event - see EventDisplay.getEventDataTimeSeries(). Always reflects the live scene, so a UI can call it fresh after each load rather than caching it. */
  getEventTimeSeries(): { time: number; pdgid?: number }[] {
    return this.getEventDisplay().getEventDataTimeSeries();
  }

  /** Scrubs the currently loaded event data chronologically - see EventDisplay.setEventDataTimeCutoff(). */
  setEventTimeCutoff(cutoff: number | null): void {
    this.getEventDisplay().setEventDataTimeCutoff(cutoff);
  }

  /** Clears all currently loaded event data. Called before loading any single event - a brand new file *and* switching to a different event within the same RNTuple file both go through this. */
  private clearCurrentEvent(): void {
    this.getEventDisplay().clearEvent();
    this.eventTimeRange = null;
  }

  resetCamera(): void {
    this.getEventDisplay().resetCamera();
  }

  /** Shows or hides one named detector group (TrackerLayers, CrystalShell, Cabling, ...). */
  setGeometryVisibility(name: string, visible: boolean): void {
    this.getEventDisplay().setGeometryVisibility(name, visible);
  }

  setAtarVisible(visible: boolean): void {
    this.getEventDisplay().setAtarVisible(visible);
  }

  /** The ATAR view's hit, vector and display tools (see AtarViewController). */
  getAtarView(): AtarViewController {
    return this.getEventDisplay().atarView;
  }

  enterAtarView(allGeometryGroupNames: string[]): void {
    this.getEventDisplay().enterAtarView(allGeometryGroupNames);
  }

  exitAtarView(allGeometryGroupNames: string[]): void {
    this.getEventDisplay().exitAtarView(allGeometryGroupNames);
  }

  setAtarViewPreset(preset: AtarViewPreset): void {
    this.getEventDisplay().setAtarViewPreset(preset);
  }

  /** Every calorimeter crystal as seen from the ATAR (θ/φ in degrees) with this event's energy - the calo map's cells. */
  getCaloMap(): ReturnType<EventDisplay['getCaloMap']> {
    return this.getEventDisplay().getCaloMap();
  }

  focusOnPart(part: string, allGeometryGroupNames: string[]): void {
    this.getEventDisplay().focusOnPart(part, allGeometryGroupNames);
  }

  clearPartFocus(allGeometryGroupNames: string[]): void {
    this.getEventDisplay().clearPartFocus(allGeometryGroupNames);
  }

  /** Switches ATAR rendering and rebuilds the current event so the change shows immediately. */
  async setAtarRenderMode(mode: AtarRenderMode): Promise<void> {
    this.getEventDisplay().setAtarRenderMode(mode);
    await this.loadRntupleEvent(this.currentEventIndex);
  }

  setAtarHighlightedLayer(index: number | null): void {
    this.getEventDisplay().setAtarHighlightedLayer(index);
  }

  getAtarLayerCount(): number {
    return this.getEventDisplay().getAtarLayerCount();
  }

  getAtarBoxInfo(): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null {
    return this.getEventDisplay().getAtarBoxInfo();
  }

  /** Energy per lit calorimeter crystal in the current event, hottest first. */
  getCaloCrystals(): CrystalEnergy[] {
    return this.getEventDisplay().getCaloCrystals();
  }

  setBloomEnabled(enabled: boolean): void {
    this.getEventDisplay().setBloomEnabled(enabled);
  }

  /** Hides hits, truth, trajectories, and calorimeter crystals of these PDG IDs. An empty list shows every species. */
  setHiddenPdgids(pdgids: Iterable<number>): void {
    this.getEventDisplay().setHiddenPdgids(pdgids);
  }

  onHover(callback: HoverCallback): void {
    this.getEventDisplay().onHover(callback);
  }

  /** "Search by click": while on, a plain click picks a particle hit or detector part instead of grabbing the mouse. */
  setPickMode(on: boolean): void {
    this.getEventDisplay().setPickMode(on);
  }

  onPick(callback: PickCallback): void {
    this.getEventDisplay().onPick(callback);
  }

  onPickAnchor(callback: PickAnchorCallback): void {
    this.getEventDisplay().onPickAnchor(callback);
  }

  onSelect(callback: SelectionCallback): void {
    this.getEventDisplay().onSelect(callback);
  }

  getEventTruth(): EventTruth | null {
    return this.getEventDisplay().getEventTruth();
  }

  setCollectionVisible(name: string, visible: boolean): void {
    this.getEventDisplay().setCollectionVisible(name, visible);
  }

  hasCollection(name: string): boolean {
    return this.getEventDisplay().hasCollection(name);
  }

  setShowAllTrajectories(show: boolean): void {
    this.getEventDisplay().setShowAllTrajectories(show);
  }

  setFollowedTrack(trackID: number | null): void {
    this.getEventDisplay().setFollowedTrack(trackID);
  }

  getParticle(trackID: number): ParticleInfo | undefined {
    return this.getEventDisplay().getParticle(trackID);
  }

  getCameraMoveSpeed(): number {
    return this.getEventDisplay().getCameraMoveSpeed();
  }

  setCameraMoveSpeed(speed: number): void {
    this.getEventDisplay().setCameraMoveSpeed(speed);
  }

  getPlaybackSpeedMultiplier(): number {
    return this.getEventDisplay().getPlaybackSpeedMultiplier();
  }

  frameFollowedParticle(cutoff: number | null): boolean {
    return this.getEventDisplay().frameFollowedParticle(cutoff);
  }

  setPlaybackSpeedMultiplier(multiplier: number): void {
    this.getEventDisplay().setPlaybackSpeedMultiplier(multiplier);
  }
}
