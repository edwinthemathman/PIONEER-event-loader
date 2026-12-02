import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { AtarRenderMode, HEAT_STOPS, PickResult } from 'phoenix-event-display';

/** The ROOT geometry file the app loads (see assets/config/root-geometries.json). */
export interface GeometryFileOption {
  label: string;
  path: string;
}

/** One selectable entry in the ROOT simulation file dropdown. */
export interface SimulationFileOption {
  label: string;
  path: string;
}

/** One row in the particle-species legend under the time scrubber. */
export interface SpeciesCount {
  pdgid: number;
  label: string;
  color: string;
  visible: number;
  total: number;
  /** False when the user has switched this species off. */
  shown: boolean;
}

/** Energy range of the calorimeter crystals lit in the current event, for the heat-scale legend. */
export interface CaloSummary {
  crystals: number;
  minEdep: number;
  maxEdep: number;
  totalEdep: number;
}

/** The current event's MC-truth class (decoded PIMCInfo::type flags) and its decay chain, for the badge. */
export interface EventBadge {
  flags: string[];
  chain: string;
}

/** A decay time marked on the time scrubber, with a jump-to button (a playback "chapter"). */
export interface DecayMarker {
  time: number;
  label: string;
  title: string;
}

/** Which optional overlay a toggle controls. */
export type OverlayName = 'truth' | 'trajectories' | 'secondaries' | 'reco';

/** The paired reconstruction's status for the current event. */
export interface RecoState {
  reconstructed: boolean;
  text: string;
  title: string;
}

/** The particle currently being followed (shift+click), shown as a dismissible chip. */
export interface FollowedParticle {
  trackID: number;
  label: string;
  origin?: string;
}

/** Side-panel tabs, one per task. */
export type ToolbarTab = 'view' | 'overlays' | 'atar' | 'inspect';

const TABS: { id: ToolbarTab; label: string }[] = [
  { id: 'view', label: 'View' },
  { id: 'overlays', label: 'Overlays' },
  { id: 'atar', label: 'ATAR' },
  { id: 'inspect', label: 'Inspect' },
];

const TAB_STORAGE_KEY = 'pioneer-display.tab';

/** The tab the viewer last used. Storage can be blocked (private windows), so never let it throw. */
function readStoredTab(): ToolbarTab {
  try {
    const stored = localStorage.getItem(TAB_STORAGE_KEY);
    return TABS.some((tab) => tab.id === stored) ? (stored as ToolbarTab) : 'view';
  } catch {
    return 'view';
  }
}

/** CSS gradient matching the library's crystal heat scale exactly. */
const HEAT_GRADIENT = `linear-gradient(to right, ${HEAT_STOPS.map(([t, hex]) => `${hex} ${t * 100}%`).join(', ')})`;

/**
 * The event display's control surface, in three regions: a top bar (which
 * simulation, which event), a tabbed side panel (View, Overlays, ATAR,
 * Inspect) and a bottom timeline (playback). The raw-data and ATAR-plot
 * panels are projected into their tabs by the app (`inspector-panel` and
 * `atar-panel` slots).
 */
@Component({
  selector: 'lib-event-display-toolbar',
  imports: [DecimalPipe],
  templateUrl: './event-display-toolbar.html',
  styleUrl: './event-display-toolbar.scss',
})
export class EventDisplayToolbar implements AfterViewInit, OnChanges, OnDestroy {
  /** Known real simulation files (e.g. michel_sim.root/pienu_sim.root) offered as a load shortcut alongside the raw file input. */
  @Input() simulationFiles: SimulationFileOption[] = [];
  /** All event keys ("run/event") in the currently loaded RNTuple file - empty hides the event selector (e.g. a JSON or old-format ROOT load has only one, synthetic event). */
  @Input() eventKeys: string[] = [];
  @Input() currentEventIndex = 0;
  @Input() inspectorOpen = false;
  /** Whether "Search by particle or part" is armed (a click in the 3D view picks). */
  @Input() pickMode = false;
  /** What the last pick landed on - shown as a details card in the Inspect tab. */
  @Input() pickResult: PickResult | null = null;
  /** Real time range (ns) of the currently loaded event, if its loader reported one (currently only RNTuple data does) - null hides the scrubber. */
  @Input() timeRange: { min: number; max: number } | null = null;
  @Input() timeCutoff: number | null = null;
  /** Every time-tagged hit's time, used to draw the density histogram behind the scrubber. */
  @Input() timeSeries: { time: number; pdgid?: number }[] = [];
  @Input() playing = false;
  /** Whether playback paces by hit rank (dense bursts get real screen time, empty gaps are skipped through) instead of real nanoseconds. */
  @Input() activityScaled = false;
  /** Per-species visible/total counts for the legend below the scrubber. */
  @Input() speciesCounts: SpeciesCount[] = [];
  /** Current ATAR rendering mode ('raw' or 'track'). */
  @Input() atarRenderMode: AtarRenderMode = 'raw';
  /** Camera movement speed multiplier. */
  @Input() cameraMoveSpeed = 300;
  /** Playback speed multiplier (1 = normal, 2 = 2x speed, etc). */
  @Input() playbackSpeedMultiplier = 1;
  /** Slow-motion playback: 0.05×, and the camera follows the selected particle. */
  @Input() slowMotion = false;
  /** Name of the currently-focused detector part ('Atar'/'Tracker'/'Calorimeter'/'HaloMonitor'), or null - drives the active-button highlight. */
  @Input() focusedPart: string | null = null;
  @Input() caloSummary: CaloSummary | null = null;
  /** Ids of the detector parts the user has hidden (see `parts`). */
  @Input() hiddenParts: string[] = [];
  /** While the ATAR view is open, the side panel shows its own panel (projected as [atar-view-panel]) instead of the tabs. */
  @Input() atarViewActive = false;
  @Output() atarViewOpened = new EventEmitter<void>();
  /** Detector parts that can be shown or hidden; `id` is the geometry group name ('Atar' covers the detailed and far-away models). */
  protected readonly parts = [
    { id: 'Atar', label: 'ATAR' },
    { id: 'TrackerLayers', label: 'Tracker' },
    { id: 'CrystalShell', label: 'Calorimeter crystals' },
    { id: 'TrackerSupport', label: 'Tracker support' },
    { id: 'HaloInstallation', label: 'Halo monitor' },
    { id: 'Dtar', label: 'DTAR' },
    { id: 'Cabling', label: 'Cabling' },
    { id: 'AtarCenterLine', label: 'Beam axis line' },
  ];
  @Output() partToggled = new EventEmitter<{ id: string; visible: boolean }>();
  @Input() bloomEnabled = true;
  @Input() followedParticle: FollowedParticle | null = null;
  @Input() eventBadge: EventBadge | null = null;
  @Input() decayMarkers: DecayMarker[] = [];
  @Input() showTruth = true;
  @Input() showTrajectories = true;
  @Input() showAllSecondaries = false;
  /** Only files simulated with /output/SaveTrack have trajectories - hides their toggles otherwise. */
  @Input() hasTrajectories = false;
  /** null when this sim file has no paired *_rec.root - hides the reco controls. */
  @Input() recoState: RecoState | null = null;
  @Input() showReco = false;
  /** Whether the ATAR's 24 real sandwich layers are currently spread apart along z. */
  /** Index (0-23) of the one ATAR layer currently isolated, or null for "all layers". */
  @Input() atarHighlightedLayer: number | null = null;
  /** Real ATAR sandwich-layer count (0 until geometry with ATAR layers is loaded) - drives the highlight slider's max. */
  @Input() atarLayerCount = 0;
  /** Whether the ATAR 2D hit-projection panel is open. */
  @Input() atarProjectionOpen = false;

  @Output() resetCamera = new EventEmitter<void>();
  @Output() focusPart = new EventEmitter<string>();

  onPartToggle(id: string, event: Event): void {
    this.partToggled.emit({ id, visible: (event.target as HTMLInputElement).checked });
  }

  @Output() cameraMoveSpeedChanged = new EventEmitter<number>();
  @Output() playbackSpeedMultiplierChanged = new EventEmitter<number>();
  @Output() slowMotionToggled = new EventEmitter<boolean>();
  @Output() fileSelected = new EventEmitter<File>();
  @Output() timeCutoffChanged = new EventEmitter<number>();
  @Output() playToggled = new EventEmitter<void>();
  @Output() activityScaledToggled = new EventEmitter<boolean>();
  @Output() simulationFileSelected = new EventEmitter<SimulationFileOption>();
  @Output() eventIndexChanged = new EventEmitter<number>();
  @Output() inspectorToggled = new EventEmitter<void>();
  @Output() atarRenderModeChanged = new EventEmitter<AtarRenderMode>();
  @Output() atarHighlightedLayerChanged = new EventEmitter<number | null>();
  @Output() atarProjectionToggled = new EventEmitter<void>();
  @Output() bloomToggled = new EventEmitter<boolean>();
  @Output() followCleared = new EventEmitter<void>();
  @Output() pickModeToggled = new EventEmitter<boolean>();
  @Output() overlayToggled = new EventEmitter<{ overlay: OverlayName; visible: boolean }>();
  @Output() speciesVisibilityChanged = new EventEmitter<{ pdgid: number; visible: boolean }>();

  readonly heatGradient = HEAT_GRADIENT;
  readonly tabs = TABS;
  activeTab: ToolbarTab = readStoredTab();

  setTab(tab: ToolbarTab): void {
    this.activeTab = tab;
    try {
      localStorage.setItem(TAB_STORAGE_KEY, tab);
    } catch {
      // Remembering the tab is a convenience only.
    }
    // The ATAR tab is about the target itself, so bring it into view.
    if (tab === 'atar' && this.focusedPart !== 'Atar') {
      this.focusPart.emit('Atar');
    }
  }

  @ViewChild('histogram') histogramCanvas?: ElementRef<HTMLCanvasElement>;

  private readonly onResize = (): void => this.drawHistogram();

  onResetCamera(): void {
    this.resetCamera.emit();
  }

  onFocusPart(part: string): void {
    this.focusPart.emit(part);
  }

  onAtarRenderModeChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const mode = select.value as AtarRenderMode;
    this.atarRenderModeChanged.emit(mode);
  }

  onCameraMoveSpeedChange(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(value) || value < 0) {
      return;
    }
    this.cameraMoveSpeedChanged.emit(value);
  }

  onPlaybackSpeedMultiplierChange(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(value)) {
      return;
    }
    this.playbackSpeedMultiplierChanged.emit(value);
  }

  onSlowMotionChange(event: Event): void {
    this.slowMotionToggled.emit((event.target as HTMLInputElement).checked);
  }

  onAtarHighlightedLayerInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.atarHighlightedLayerChanged.emit(Number(input.value));
  }

  onAtarHighlightedLayerReset(): void {
    this.atarHighlightedLayerChanged.emit(null);
  }

  onOverlayChange(overlay: OverlayName, event: Event): void {
    this.overlayToggled.emit({ overlay, visible: (event.target as HTMLInputElement).checked });
  }

  /** Jumps the scrubber to a decay chapter (or the whole event, for null). */
  onChapter(time: number | null): void {
    this.timeCutoffChanged.emit(time ?? this.timeRange!.max);
  }

  onBloomChange(event: Event): void {
    this.bloomToggled.emit((event.target as HTMLInputElement).checked);
  }

  onSpeciesVisibility(pdgid: number, event: Event): void {
    this.speciesVisibilityChanged.emit({ pdgid, visible: (event.target as HTMLInputElement).checked });
  }

  onAtarProjectionToggled(): void {
    this.atarProjectionToggled.emit();
  }

  onSimulationFileChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const file = this.simulationFiles.find((f) => f.path === select.value);
    if (file) {
      this.simulationFileSelected.emit(file);
    }
  }

  onEventIndexChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.eventIndexChanged.emit(Number(select.value));
  }

  onPrevEvent(): void {
    this.eventIndexChanged.emit(this.currentEventIndex - 1);
  }

  onNextEvent(): void {
    this.eventIndexChanged.emit(this.currentEventIndex + 1);
  }

  onInspectorToggled(): void {
    this.inspectorToggled.emit();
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

  onPlayToggled(): void {
    this.playToggled.emit();
  }

  onActivityScaledChange(event: Event): void {
    this.activityScaledToggled.emit((event.target as HTMLInputElement).checked);
  }

  ngAfterViewInit(): void {
    window.addEventListener('resize', this.onResize);
    this.drawHistogram();
  }

  ngOnChanges(changes: SimpleChanges): void {
    this.drawHistogram();
    // A fresh pick is the answer to "what is this?", so show it.
    if (changes['pickResult'] && this.pickResult && this.activeTab !== 'inspect') {
      this.activeTab = 'inspect';
    }
  }

  onPickModeToggle(): void {
    this.pickModeToggled.emit(!this.pickMode);
  }

  ngOnDestroy(): void {
    window.removeEventListener('resize', this.onResize);
  }

  /**
   * Draws a bar per time bucket (lit up to the current cutoff, dim after
   * it) directly behind the range input, so the scrubber shows where hits
   * actually cluster in time rather than scrubbing blind.
   */
  private drawHistogram(): void {
    const canvas = this.histogramCanvas?.nativeElement;
    if (!canvas || !this.timeRange) {
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const width = (canvas.width = canvas.clientWidth * dpr);
    const height = (canvas.height = canvas.clientHeight * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx || width === 0 || height === 0) {
      return;
    }
    ctx.clearRect(0, 0, width, height);
    if (!this.timeSeries.length) {
      return;
    }

    const { min, max } = this.timeRange;
    const span = max - min || 1;
    const bins = Math.min(60, Math.max(this.timeSeries.length, 1));
    const counts = new Array(bins).fill(0);
    this.timeSeries.forEach(({ time }) => {
      const idx = Math.min(Math.max(Math.floor(((time - min) / span) * bins), 0), bins - 1);
      counts[idx]++;
    });

    const maxCount = Math.max(...counts, 1);
    const barWidth = width / bins;
    const cutoffFrac = this.timeCutoff === null ? 1 : (this.timeCutoff - min) / span;

    for (let i = 0; i < bins; i++) {
      const barHeight = (counts[i] / maxCount) * (height - 2);
      const binFrac = (i + 0.5) / bins;
      ctx.fillStyle = binFrac <= cutoffFrac ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.18)';
      ctx.fillRect(i * barWidth + 0.5, height - barHeight, Math.max(barWidth - 1, 1), barHeight);
    }

    // Decay times as ticks, so the chapters' boundaries are visible on the scrubber.
    ctx.fillStyle = 'rgba(255, 210, 63, 0.95)';
    for (const marker of this.decayMarkers) {
      const x = ((marker.time - min) / span) * width;
      ctx.fillRect(Math.round(x) - dpr / 2, 0, Math.max(dpr, 1), height);
    }
  }
}
