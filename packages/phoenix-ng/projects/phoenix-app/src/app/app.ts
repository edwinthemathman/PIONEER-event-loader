import { DecimalPipe } from '@angular/common';
import { AfterViewInit, Component, HostListener, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  AtarRenderMode,
  CrystalEnergy,
  EventTruth,
  RecoSummary,
  PDGID_COLORS,
  isNeutrino,
  particleLabel,
  PickResult,
  RawRef,
  resolveHoverInfo,
} from 'phoenix-event-display';
import {
  EventDisplayToolbar,
  SpeciesCount,
  CaloSummary,
  FollowedParticle,
  EventBadge,
  DecayMarker,
  RecoState,
  OverlayName,
} from './components/event-display-toolbar/event-display-toolbar';
import { DataInspectorPanel } from './components/data-inspector-panel/data-inspector-panel';
import { AtarProjectionPanel } from './components/atar-projection-panel/atar-projection-panel';
import { AtarViewPanel } from './components/atar-view-panel/atar-view-panel';
import { CaloMapPanel } from './components/calo-map-panel/calo-map-panel';
import { EventDisplayService } from './services/event-display.service';
import { FileBar } from './components/file-bar/file-bar';
import { FileSessionService, SimulationEntry, filesFromDrop } from './services/file-session.service';


const PLAYBACK_DURATION_MS = 6000;

/**
 * Fixed top-level geometry-group names ImportManager always produces,
 * independent of which ROOT geometry file is loaded. Used as the "every
 * group" argument to focusOnPart()/clearPartFocus(). Does NOT
 * include the loaded file's own wrapper group name (added separately per
 * file as `label` below) - that Group contains every name below as a
 * descendant, so dimming/restoring it too would redundantly re-touch
 * every mesh a second time after these per-group entries were just set.
 */
const DETECTOR_GEOMETRY_GROUP_NAMES = [
  'AtarDetailed',
  'AtarProxy',
  'TrackerLayers',
  'CrystalShell',
  'TrackerSupport',
  'HaloInstallation',
  'Cabling',
  'Dtar',
  'AtarCenterLine',
];

/** What the hover tooltip shows for whatever's currently under the cursor. */
interface HoveredParticle {
  label: string;
  particleLabel?: string;
  time?: number;
  edep?: string;
  trackID?: number;
  origin?: string;
  process?: string;
  detail?: string;
}

/** Energy with units that suit its size - tracker steps deposit keV, calorimeter crystals tens of MeV. */
export function formatEnergy(mev: number): string {
  if (mev >= 1) {
    return `${mev.toPrecision(3)} MeV`;
  }
  if (mev >= 1e-3) {
    return `${(mev * 1e3).toPrecision(3)} keV`;
  }
  return `${(mev * 1e6).toPrecision(3)} eV`;
}

/** Visible particle at each step of the decay chain, e.g. "π⁺ → μ⁺ (8.5 ns) → e⁺ (201 ns)". */
function describeDecayChain(truth: EventTruth): string {
  const label = particleLabel;
  const steps = truth.decays.map((decay) => {
    const visible = decay.daughters.filter((d) => !isNeutrino(d.pdgid)).map((d) => label(d.pdgid));
    return `${visible.join(' + ') || 'ν'} (${formatTime(decay.time)})`;
  });
  const start = truth.primary ? label(truth.primary.pdgid) : truth.decays[0] ? label(truth.decays[0].motherPdgid) : '';
  return [start, ...steps].filter(Boolean).join(' → ');
}

function formatTime(ns: number): string {
  return ns < 100 ? `${ns.toFixed(1)} ns` : `${ns.toFixed(0)} ns`;
}

/** One playback chapter per decay: scrubbing to its time shows the mother's whole life up to that decay. */
function decayChapters(truth: EventTruth | null): DecayMarker[] {
  const label = particleLabel;
  return (truth?.decays ?? []).map((decay) => ({
    time: decay.time,
    label: `${label(decay.motherPdgid)} decay`,
    title: `Show everything up to the ${label(decay.motherPdgid)} decay at ${formatTime(decay.time)}`,
  }));
}

/** Toolbar text for the paired reconstruction (null when no reco file is paired with this sim file). */
function describeReco(reco: { reconstructed: boolean; summary: RecoSummary | null } | null): RecoState | null {
  if (!reco) {
    return null;
  }
  if (!reco.reconstructed) {
    return { reconstructed: false, text: 'Not reconstructed', title: "Reco's event selection dropped this event" };
  }
  const s = reco.summary;
  if (!s) {
    return { reconstructed: true, text: 'Reco', title: 'Reconstructed hits and clusters (no event summary)' };
  }
  const tracklets = s.tracklets.map((t) => particleLabel(t.pdgid)).join(' ');
  return {
    reconstructed: true,
    text: `Reco: E_calo ${formatEnergy(s.caloEnergy)} · E_ATAR ${formatEnergy(s.atarEnergy)} · Δt ${formatTime(s.timeDelay)}`,
    title: `Reconstructed tracklets: ${tracklets || 'none'} · total ${formatEnergy(s.totalEnergy)}`,
  };
}

function summarizeCalo(crystals: CrystalEnergy[]): CaloSummary | null {
  if (crystals.length === 0) {
    return null;
  }
  const energies = crystals.map((c) => c.edep);
  return {
    crystals: crystals.length,
    minEdep: Math.min(...energies),
    maxEdep: Math.max(...energies),
    totalEdep: energies.reduce((sum, e) => sum + e, 0),
  };
}

function computeSpeciesCounts(
  series: { time: number; pdgid?: number }[],
  cutoff: number | null,
  hidden: ReadonlySet<number> = new Set(),
): SpeciesCount[] {
  const byPdgid = new Map<number, { visible: number; total: number }>();
  for (const { time, pdgid } of series) {
    if (pdgid === undefined) {
      continue;
    }
    const entry = byPdgid.get(pdgid) ?? { visible: 0, total: 0 };
    entry.total++;
    if (cutoff === null || time <= cutoff) {
      entry.visible++;
    }
    byPdgid.set(pdgid, entry);
  }
  return [...byPdgid.entries()]
    .sort(([a], [b]) => a - b)
    .map(([pdgid, counts]) => ({
      pdgid,
      label: particleLabel(pdgid),
      color: PDGID_COLORS[pdgid] ?? '#ffffff',
      shown: !hidden.has(pdgid),
      ...counts,
    }));
}

@Component({
  selector: 'app-root',
  imports: [EventDisplayToolbar, FileBar, DataInspectorPanel, AtarProjectionPanel, AtarViewPanel, CaloMapPanel, DecimalPipe],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements AfterViewInit, OnDestroy {
  /** Runs and geometries on offer, and which geometry goes with which run (see FileSessionService). */
  protected readonly session = inject(FileSessionService);
  /** True while files are dragged over the window. */
  protected readonly dragging = signal(false);
  /** Shown while a file is being read, and after an error. */
  protected readonly status = signal<{ text: string; error: boolean } | null>(null);
  protected readonly eventKeys = signal<string[]>([]);
  protected readonly currentEventIndex = signal(0);
  protected readonly inspectorOpen = signal(false);
  /** "Search by particle or part": armed, what the last click picked, the raw record to show, and where to draw its label. */
  protected readonly pickMode = signal(false);
  protected readonly pickResult = signal<PickResult | null>(null);
  protected readonly inspectorFocus = signal<RawRef | null>(null);
  protected readonly pickLabel = signal<{ x: number; y: number } | null>(null);
  protected readonly inspectedEventData = signal<Record<string, unknown> | null>(null);
  // Reading every field (atar alone can be 1000+ hits) is much slower than
  // the tracker-only read the 3D view uses - can take several seconds - so
  // the panel needs its own loading state rather than reusing "no data yet"
  // as a stand-in for "still loading", which reads as broken/stuck.
  protected readonly inspectorLoading = signal(false);
  protected readonly eventTimeRange = signal<{ min: number; max: number } | null>(null);
  protected readonly eventTimeCutoff = signal<number | null>(null);
  protected readonly eventTimeSeries = signal<{ time: number; pdgid?: number }[]>([]);
  protected readonly speciesCounts = signal<SpeciesCount[]>([]);
  /** PDG IDs switched off from the species legend. Kept while changing events. */
  private readonly hiddenPdgids = signal<ReadonlySet<number>>(new Set());
  protected readonly playing = signal(false);
  // Pion-decay-then-muon-decay chains (michel_sim.root) span nanoseconds to
  // microseconds - a real-time sweep spends nearly the whole playback on
  // the empty gap between the two decays and blows through both dense hit
  // bursts in a blip. This re-paces playback by hit rank instead of real
  // time (see cutoffForProgress()): equal playback time reveals an equal
  // *count* of hits, so a burst of hundreds of hits actually plays out
  // visibly and a long quiet gap gets skipped through quickly.
  protected readonly activityScaledPlayback = signal(false);
  protected readonly hoveredParticle = signal<HoveredParticle | null>(null);
  protected readonly hoverPosition = signal<{ x: number; y: number }>({ x: 0, y: 0 });
  protected readonly atarRenderMode = signal<AtarRenderMode>('raw');
  protected readonly cameraMoveSpeed = signal(300);
  protected readonly playbackSpeedMultiplier = signal(1);
  protected readonly slowMotion = signal(false);
  protected readonly focusedPart = signal<string | null>(null);
  /** Lit-crystal energy range for the toolbar's calorimeter legend - null when the event has no calo showers. */
  protected readonly caloSummary = signal<CaloSummary | null>(null);
  protected readonly bloomEnabled = signal(true);
  protected readonly followedParticle = signal<FollowedParticle | null>(null);
  protected readonly eventBadge = signal<EventBadge | null>(null);
  protected readonly decayMarkers = signal<DecayMarker[]>([]);
  protected readonly showTruth = signal(true);
  protected readonly showTrajectories = signal(true);
  protected readonly showAllSecondaries = signal(false);
  protected readonly hasTrajectories = signal(false);
  protected readonly recoState = signal<RecoState | null>(null);
  protected readonly showReco = signal(false);
  protected readonly atarHighlightedLayer = signal<number | null>(null);
  /** Detector parts the user has hidden; Cabling starts hidden, as ImportManager loads it. */
  protected readonly hiddenParts = signal<string[]>(['Cabling']);
  protected readonly atarLayerCount = signal(0);
  protected readonly atarBoxInfo = signal<{
    min: { x: number; y: number; z: number };
    max: { x: number; y: number; z: number };
  } | null>(null);
  protected readonly atarProjectionOpen = signal(false);
  /** The dedicated ATAR view (see EventDisplay.enterAtarView()) and its pull-up calorimeter map. */
  protected readonly atarViewActive = signal(false);
  protected readonly caloMapOpen = signal(false);
  /** Toolbar, hints, and side panels. The toggle itself stays so the overlay can come back. */
  protected readonly uiVisible = signal(true);
  protected readonly sortedEventTimes = computed(() => [...this.eventTimeSeries()].map((hit) => hit.time).sort((a, b) => a - b));

  private playAnimationHandle?: number;
  private playStartTime = 0;
  private playFromValue = 0;

  constructor(private readonly eventDisplayService: EventDisplayService) {}

  async ngAfterViewInit(): Promise<void> {
    this.eventDisplayService.init('event-display');
    this.eventDisplayService.onHover(({ object, instanceId, clientX, clientY }) => {
      const info = object ? resolveHoverInfo(object, instanceId) : null;
      if (!info) {
        this.hoveredParticle.set(null);
        return;
      }
      this.hoveredParticle.set({
        label: info.label,
        particleLabel: info.pdgid !== undefined ? particleLabel(info.pdgid) : undefined,
        time: info.time,
        edep: info.edep === undefined ? undefined : formatEnergy(info.edep),
        trackID: info.trackID,
        origin: info.origin,
        process: info.process,
        detail: info.detail,
      });
      this.hoverPosition.set({ x: clientX, y: clientY });
    });
    // Shift+click follows a particle; a plain click is the freecam's
    // look-around toggle, so it's left alone.
    this.eventDisplayService.onSelect(({ object, instanceId, shiftKey }) => {
      // While the ATAR view is selecting hits, Shift+click adds to the selection instead.
      if (!shiftKey || (this.atarViewActive() && this.eventDisplayService.getAtarView().selectMode)) {
        return;
      }
      const trackID = object ? resolveHoverInfo(object, instanceId)?.trackID : undefined;
      this.followTrack(trackID ?? null);
    });
    this.eventDisplayService.onPick((result) => {
      this.pickResult.set(result);
      this.inspectorFocus.set(result?.raw ?? null);
      // A picked event object points at a raw record, so open the raw data on it.
      if (result?.raw && !this.inspectorOpen()) {
        void this.onInspectorToggled();
      }
    });
    this.eventDisplayService.onPickAnchor((point) => this.pickLabel.set(point));
    window.addEventListener('keydown', this.onKeyDown);

    await this.session.init();
    // A mounted run folder comes first: that's what someone starting the container wants to see.
    const simulations = this.session.simulations();
    const first = simulations.find((s) => s.origin === 'mounted') ?? simulations[0];
    if (first) {
      // Loads the geometry the run was made with and its event 0, so something real is on screen immediately.
      await this.onSimulationChosen(first);
    } else {
      // No simulations (e.g. LFS files not pulled): still show the detector.
      await this.onGeometryChosen(null);
    }
  }

  ngOnDestroy(): void {
    this.stopPlayback();
    window.removeEventListener('keydown', this.onKeyDown);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const typing = !!target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);
    if ((event.key === 'a' || event.key === 'A') && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (this.atarViewActive()) {
        this.onAtarViewClosed();
      } else {
        this.onAtarViewOpened();
      }
      return;
    }
    if (event.key !== 'Escape') {
      return;
    }
    const atarView = this.eventDisplayService.getAtarView();
    if (this.pickMode()) {
      this.onPickModeToggled(false);
    } else if (this.atarViewActive() && atarView.selectMode) {
      atarView.setSelectMode(false);
    } else if (this.followedParticle()) {
      this.followTrack(null);
    } else if (this.atarViewActive()) {
      this.onAtarViewClosed();
    }
  };

  /** Opens the dedicated ATAR view. */
  onAtarViewOpened(): void {
    if (this.atarViewActive() || this.eventKeys().length === 0) {
      return;
    }
    if (this.pickMode()) {
      this.onPickModeToggled(false);
    }
    this.focusedPart.set('Atar');
    this.eventDisplayService.enterAtarView(DETECTOR_GEOMETRY_GROUP_NAMES);
    const layer = this.atarHighlightedLayer();
    if (layer !== null) {
      this.eventDisplayService.setAtarHighlightedLayer(layer);
    }
    this.atarViewActive.set(true);
  }

  /** Leaves the ATAR view for the whole detector. Vectors and their calo matches stay until the event changes. */
  onAtarViewClosed(): void {
    if (!this.atarViewActive()) {
      return;
    }
    this.eventDisplayService.exitAtarView(DETECTOR_GEOMETRY_GROUP_NAMES);
    this.atarViewActive.set(false);
    this.caloMapOpen.set(false);
    this.focusedPart.set(null);
    this.resetAtarLayerView();
    const speed = Math.round(this.eventDisplayService.getCameraMoveSpeed());
    this.cameraMoveSpeed.set(speed);
  }

  onPickModeToggled(on: boolean): void {
    this.eventDisplayService.setPickMode(on);
    this.pickMode.set(on);
    if (!on) {
      this.pickResult.set(null);
      this.inspectorFocus.set(null);
      this.pickLabel.set(null);
    }
  }

  /** Follows one particle (by Geant4 trackID) across all detectors, or stops following with null. */
  followTrack(trackID: number | null): void {
    this.eventDisplayService.setFollowedTrack(trackID);
    if (trackID === null) {
      this.followedParticle.set(null);
      return;
    }
    const particle = this.eventDisplayService.getParticle(trackID);
    this.followedParticle.set({
      trackID,
      label: particle ? particleLabel(particle.pdgid) : 'particle',
      origin: particle?.origin,
    });
  }

  onResetCamera(): void {
    this.onAtarViewClosed();
    this.focusedPart.set(null);
    this.eventDisplayService.resetCamera();
    this.eventDisplayService.clearPartFocus(DETECTOR_GEOMETRY_GROUP_NAMES);
    this.resetAtarLayerView();
  }

  onFocusPart(part: string): void {
    this.focusedPart.set(part);
    if (part !== 'Atar') {
      // Leaving ATAR focus without resetting these would leave geometry
      // silently dimmed with no visible control left to undo it,
      // since the ATAR toolbar section that controls them is hidden
      // whenever a different part (or nothing) is focused. Must run BEFORE
      // focusOnPart(): resetting the per-layer highlight restores every
      // AtarLayer's opacity to full, which would otherwise undo the dimming
      // focusOnPart() just applied to the ATAR as an unfocused part.
      this.resetAtarLayerView();
    }
    this.eventDisplayService.focusOnPart(part, DETECTOR_GEOMETRY_GROUP_NAMES);
    const highlightedLayer = this.atarHighlightedLayer();
    if (part === 'Atar' && highlightedLayer !== null) {
      // focusOnPart() restores AtarDetailed (and so every layer in it) to
      // full opacity; re-apply the per-layer highlight it just overwrote.
      this.eventDisplayService.setAtarHighlightedLayer(highlightedLayer);
    }
    // focusOnPart adjusts camera speed based on object size; sync the slider.
    // Round so a float like 90.00000000000001 doesn't show up in the number box.
    const speed = Math.round(this.eventDisplayService.getCameraMoveSpeed());
    this.cameraMoveSpeed.set(speed);
    this.eventDisplayService.setCameraMoveSpeed(speed);
  }

  /** Restores ATAR's per-layer-highlight state to their defaults, both locally and in the 3D view. */
  private resetAtarLayerView(): void {
    this.atarHighlightedLayer.set(null);
    this.eventDisplayService.setAtarHighlightedLayer(null);
  }

  onPartToggled(part: { id: string; visible: boolean }): void {
    this.hiddenParts.update((hidden) => [...hidden.filter((id) => id !== part.id), ...(part.visible ? [] : [part.id])]);
    if (part.id === 'Atar') {
      this.eventDisplayService.setAtarVisible(part.visible);
    } else {
      this.eventDisplayService.setGeometryVisibility(part.id, part.visible);
    }
  }

  onAtarHighlightedLayerChanged(index: number | null): void {
    this.atarHighlightedLayer.set(index);
    this.eventDisplayService.setAtarHighlightedLayer(index);
  }

  async onAtarProjectionToggled(): Promise<void> {
    this.atarProjectionOpen.set(!this.atarProjectionOpen());
    await this.refreshInspector();
  }

  async onAtarRenderModeChanged(mode: AtarRenderMode): Promise<void> {
    this.atarRenderMode.set(mode);
    await this.eventDisplayService.setAtarRenderMode(mode);
    await this.syncAfterEventLoad();
  }

  onCameraMoveSpeedChanged(speed: number): void {
    this.cameraMoveSpeed.set(speed);
    this.eventDisplayService.setCameraMoveSpeed(speed);
  }

  onPlaybackSpeedMultiplierChanged(multiplier: number): void {
    this.eventDisplayService.setPlaybackSpeedMultiplier(multiplier);
    this.playbackSpeedMultiplier.set(this.eventDisplayService.getPlaybackSpeedMultiplier());
  }

  /** 0.05× playback. While a particle is followed, the camera stays on its latest hit. */
  onSlowMotionToggled(enabled: boolean): void {
    this.slowMotion.set(enabled);
    if (!enabled) {
      return;
    }
    this.onPlaybackSpeedMultiplierChanged(0.05);
    if (!this.playing()) {
      this.onPlayToggled();
    }
  }

  /**
   * Geometry-scoped UI state after the detector geometry was replaced:
   * the old scene objects (and any dimmed or hidden state) are gone.
   * ImportManager decides which groups start visible (Cabling hidden).
   */
  private afterGeometryChanged(): void {
    this.focusedPart.set(null);
    this.hiddenParts.set(['Cabling']);
    this.resetAtarLayerView();
    this.atarLayerCount.set(this.eventDisplayService.getAtarLayerCount());
    this.atarBoxInfo.set(this.eventDisplayService.getAtarBoxInfo());
  }

  /** Loads a run: first the geometry it was made with, then its event 0. */
  async onSimulationChosen(simulation: SimulationEntry): Promise<void> {
    await this.withStatus(`Opening ${simulation.label}…`, async () => {
      this.session.currentSimulationId.set(simulation.id);
      if (await this.session.prepareGeometry(simulation)) {
        this.afterGeometryChanged();
      }
      await this.eventDisplayService.loadRootFile(simulation.source, simulation.reco);
      await this.syncAfterEventLoad();
    });
  }

  /** The Geometry dropdown: a specific geometry, or null to match each run automatically. */
  async onGeometryChosen(id: string | null): Promise<void> {
    await this.withStatus('Loading geometry…', async () => {
      if (!(await this.session.chooseGeometry(id))) {
        return;
      }
      this.afterGeometryChanged();
      // Crystal matching and ATAR layers belong to the geometry: rebuild the shown event on it.
      if (this.eventKeys().length) {
        await this.eventDisplayService.loadRntupleEvent(this.currentEventIndex());
        await this.syncAfterEventLoad();
      }
    });
  }

  /** Files from Open files…, Open folder… or a drop: show the first new run, else the first new geometry. */
  async onFilesOpened(files: File[]): Promise<void> {
    await this.withStatus(`Reading ${files.length} file${files.length === 1 ? '' : 's'}…`, async () => {
      const added = await this.session.addFiles(files);
      if (added.simulation) {
        await this.onSimulationChosen(added.simulation);
      } else if (added.geometry) {
        await this.onGeometryChosen(added.geometry.id);
      }
    });
  }

  private async withStatus(text: string, work: () => Promise<void>): Promise<void> {
    this.status.set({ text, error: false });
    try {
      await work();
      this.status.update((s) => (s?.text === text ? null : s));
    } catch (error) {
      console.error(error);
      this.status.set({ text: (error as Error).message || String(error), error: true });
    }
  }

  @HostListener('window:dragover', ['$event'])
  protected onDragOver(event: DragEvent): void {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      this.dragging.set(true);
    }
  }

  @HostListener('window:dragleave', ['$event'])
  protected onDragLeave(event: DragEvent): void {
    if (!event.relatedTarget) {
      this.dragging.set(false);
    }
  }

  @HostListener('window:drop', ['$event'])
  protected async onDrop(event: DragEvent): Promise<void> {
    if (!event.dataTransfer?.types.includes('Files')) {
      return;
    }
    event.preventDefault();
    this.dragging.set(false);
    const files = await filesFromDrop(event.dataTransfer);
    if (files.length) {
      await this.onFilesOpened(files);
    }
  }

  /** Switches to a different event within the currently loaded RNTuple file (from the toolbar's event dropdown or prev/next buttons). */
  async onEventIndexChanged(index: number): Promise<void> {
    await this.eventDisplayService.loadRntupleEvent(index);
    await this.syncAfterEventLoad();
  }

  async onInspectorToggled(): Promise<void> {
    const next = !this.inspectorOpen();
    this.inspectorOpen.set(next);
    await this.refreshInspector();
  }

  /**
   * Refreshes every signal derived from whatever is currently loaded -
   * shared by the raw file input, the simulation dropdown, and switching
   * between events within one RNTuple file, since all three replace the
   * scene's event data the same way underneath.
   */
  private async syncAfterEventLoad(): Promise<void> {
    this.stopPlayback();

    this.eventKeys.set(this.eventDisplayService.getEventKeys());
    this.currentEventIndex.set(this.eventDisplayService.getCurrentEventIndex());

    // Only real RNTuple data reports a time range; this hides the scrubber
    // for JSON/old-format ROOT loads.
    const timeRange = this.eventDisplayService.getEventTimeRange();
    this.eventTimeRange.set(timeRange);
    // Default to the range's max - the event is fully visible on load, and
    // the user scrubs backward to inspect earlier-only hits, rather than
    // starting from an empty scene.
    const cutoff = timeRange?.max ?? null;
    this.eventTimeCutoff.set(cutoff);

    const series = timeRange ? this.eventDisplayService.getEventTimeSeries() : [];
    this.eventTimeSeries.set(series);
    this.speciesCounts.set(computeSpeciesCounts(series, cutoff, this.hiddenPdgids()));
    this.caloSummary.set(summarizeCalo(this.eventDisplayService.getCaloCrystals()));
    // Track IDs are per event - EventDisplay already dropped the follow.
    this.followedParticle.set(null);
    const truth = this.eventDisplayService.getEventTruth();
    this.eventBadge.set(
      truth && (truth.typeFlags.length > 0 || truth.decays.length > 0)
        ? { flags: truth.typeFlags, chain: describeDecayChain(truth) }
        : null,
    );
    this.decayMarkers.set(decayChapters(truth));
    this.hasTrajectories.set(this.eventDisplayService.hasCollection('RNTupleTrajectories'));
    this.recoState.set(describeReco(this.eventDisplayService.getEventReco()));

    // A freshly built event's hits start at full opacity, so a layer
    // highlight chosen for the previous event must be re-applied to them.
    const highlightedLayer = this.atarHighlightedLayer();
    if (highlightedLayer !== null) {
      this.eventDisplayService.setAtarHighlightedLayer(highlightedLayer);
    }

    await this.refreshInspector();
  }

  /** Re-reads the current event's full raw field data for the inspector panel - a no-op (and no extra read) while the panel is closed. */
  private async refreshInspector(): Promise<void> {
    // Shared by the Data Inspector Panel and the ATAR projection panel -
    // both consume the same inspectedEventData()/inspectorLoading() signals
    // rather than each triggering their own inspectCurrentEvent() call,
    // since that read always fetches every RNTuple field in one pass (no
    // per-field variant) and is expensive (atar alone can be 1000+ hits).
    if (!this.inspectorOpen() && !this.atarProjectionOpen()) {
      this.inspectedEventData.set(null);
      return;
    }
    this.inspectorLoading.set(true);
    try {
      this.inspectedEventData.set(await this.eventDisplayService.inspectCurrentEvent());
    } finally {
      this.inspectorLoading.set(false);
    }
  }

  onOverlayToggled(change: { overlay: OverlayName; visible: boolean }): void {
    if (change.overlay === 'reco') {
      this.showReco.set(change.visible);
      this.eventDisplayService.setCollectionVisible('RNTupleReco', change.visible);
    } else if (change.overlay === 'truth') {
      this.showTruth.set(change.visible);
      this.eventDisplayService.setCollectionVisible('RNTupleTruth', change.visible);
    } else if (change.overlay === 'trajectories') {
      this.showTrajectories.set(change.visible);
      this.eventDisplayService.setCollectionVisible('RNTupleTrajectories', change.visible);
    } else {
      this.showAllSecondaries.set(change.visible);
      this.eventDisplayService.setShowAllTrajectories(change.visible);
    }
  }

  onBloomToggled(enabled: boolean): void {
    this.bloomEnabled.set(enabled);
    this.eventDisplayService.setBloomEnabled(enabled);
  }

  onSpeciesVisibility(change: { pdgid: number; visible: boolean }): void {
    const next = new Set(this.hiddenPdgids());
    if (change.visible) {
      next.delete(change.pdgid);
    } else {
      next.add(change.pdgid);
    }
    this.hiddenPdgids.set(next);
    this.eventDisplayService.setHiddenPdgids(next);
    this.speciesCounts.set(computeSpeciesCounts(this.eventTimeSeries(), this.eventTimeCutoff(), next));
  }

  onTimeCutoffChanged(value: number): void {
    this.stopPlayback();
    this.applyTimeCutoff(value);
  }

  onActivityScaledToggled(value: boolean): void {
    this.activityScaledPlayback.set(value);
  }

  onPlayToggled(): void {
    if (this.playing()) {
      this.stopPlayback();
      return;
    }
    const range = this.eventTimeRange();
    if (!range) {
      return;
    }
    // Restart from the beginning if playback previously ran to the end.
    this.playFromValue = (this.eventTimeCutoff() ?? range.max) >= range.max ? range.min : (this.eventTimeCutoff() ?? range.min);
    if (this.playFromValue === range.min) {
      this.applyTimeCutoff(range.min);
    }
    this.playing.set(true);
    this.playStartTime = performance.now();
    this.playAnimationHandle = requestAnimationFrame(this.tickPlayback);
  }

  private readonly tickPlayback = (now: number): void => {
    const range = this.eventTimeRange();
    if (!this.playing() || !range) {
      return;
    }
    const speedMultiplier = this.eventDisplayService.getEventDisplay().getPlaybackSpeedMultiplier();
    const effectiveDuration = PLAYBACK_DURATION_MS / speedMultiplier;
    const t = Math.min((now - this.playStartTime) / effectiveDuration, 1);
    const cutoff = this.cutoffForProgress(t, range);
    this.applyTimeCutoff(cutoff);
    if (this.slowMotion() && this.followedParticle()) {
      this.eventDisplayService.frameFollowedParticle(cutoff);
    }
    if (t >= 1) {
      this.playing.set(false);
      return;
    }
    this.playAnimationHandle = requestAnimationFrame(this.tickPlayback);
  };

  /**
   * Maps playback progress t∈[0,1] to a real-ns cutoff. Linear mode sweeps
   * uniformly through real time, same as always. Activity-scaled mode
   * instead sweeps uniformly through *rank* in the sorted hit-time list -
   * playFromValue's rank is found via binary search, then t interpolates
   * from that rank to the last hit, with a fractional lerp between the two
   * neighboring hit times so motion within a frame stays smooth rather than
   * jumping hit-to-hit.
   */
  private cutoffForProgress(t: number, range: { min: number; max: number }): number {
    if (!this.activityScaledPlayback()) {
      return this.playFromValue + t * (range.max - this.playFromValue);
    }
    const times = this.sortedEventTimes();
    const lastRank = times.length - 1;
    if (lastRank < 1) {
      return this.playFromValue + t * (range.max - this.playFromValue);
    }
    const startRank = this.lowerBoundRank(times, this.playFromValue);
    const rank = startRank + t * (lastRank - startRank);
    const lower = Math.floor(rank);
    const upper = Math.min(lastRank, lower + 1);
    return times[lower] + (rank - lower) * (times[upper] - times[lower]);
  }

  /** Index of the first hit time >= value - i.e. where value would rank in the sorted list. */
  private lowerBoundRank(sortedTimes: number[], value: number): number {
    let lo = 0;
    let hi = sortedTimes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sortedTimes[mid] < value) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  private stopPlayback(): void {
    this.playing.set(false);
    if (this.playAnimationHandle !== undefined) {
      cancelAnimationFrame(this.playAnimationHandle);
      this.playAnimationHandle = undefined;
    }
  }

  private applyTimeCutoff(value: number): void {
    this.eventTimeCutoff.set(value);
    this.eventDisplayService.setEventTimeCutoff(value);
    this.speciesCounts.set(computeSpeciesCounts(this.eventTimeSeries(), value, this.hiddenPdgids()));
  }
}
