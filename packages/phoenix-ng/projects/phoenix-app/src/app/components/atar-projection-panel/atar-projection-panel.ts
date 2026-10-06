import { AfterViewInit, Component, ElementRef, Input, OnChanges, OnDestroy, ViewChild } from '@angular/core';
import { StripSide, accumulateStripHits, stripCenter, stripEnergyFraction, stripSize, viridis } from 'phoenix-event-display';

/** The axis along which a strip carries no position information (its length). */
const OTHER_AXIS: Record<StripSide, 'x' | 'y'> = { front: 'y', back: 'x' };

/** One real PIMCAtar hit record, as returned by RntupleEventLoader.inspectEvent()'s 'atar' field. */
interface PIMCAtarHit {
  pxlID: number;
  trackID: number;
  time: number;
  edep: number;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

interface AtarBoxInfo {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

type Axis = 'x' | 'y' | 'z';

/**
 * Three 2D scatter projections (Z-X, Z-Y, X-Y) of the current event's ATAR
 * hits, sized/colored by energy deposit (edep) - matches the visual
 * language PIONEER's own reference notebook
 * (make-general-atar-event-display.ipynb) already uses for this exact
 * detector: real per-hit positions plotted against the true ATAR footprint,
 * emphasized by energy deposit. Reads the full-fidelity 'atar' field off
 * whatever RntupleEventLoader.inspectEvent() last returned (shared with
 * DataInspectorPanel via app.ts's inspectedEventData()/inspectorLoading()
 * signals, so opening both panels only triggers one expensive read).
 */
@Component({
  selector: 'lib-atar-projection-panel',
  standalone: true,
  templateUrl: './atar-projection-panel.html',
  styleUrl: './atar-projection-panel.scss',
})
export class AtarProjectionPanel implements AfterViewInit, OnChanges, OnDestroy {
  @Input() eventKey = '';
  @Input() eventData: Record<string, unknown> | null = null;
  @Input() atarBox: AtarBoxInfo | null = null;
  /** Reading every field of a real event is slow - see DataInspectorPanel's identical doc comment. */
  @Input() loading = false;
  /**
   * Draw each fired strip as its true rectangle (0.2 mm wide, 20 mm long
   * along the unmeasured axis) instead of step midpoints - the reference
   * notebook's view. Matches the 3D "Real strips" ATAR mode.
   */
  @Input() stripMode = false;

  @ViewChild('canvasZX') canvasZX?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasZY') canvasZY?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasXY') canvasXY?: ElementRef<HTMLCanvasElement>;

  private readonly onResize = (): void => this.drawAll();

  ngAfterViewInit(): void {
    window.addEventListener('resize', this.onResize);
    this.drawAll();
  }

  ngOnChanges(): void {
    this.drawAll();
  }

  ngOnDestroy(): void {
    window.removeEventListener('resize', this.onResize);
  }

  hasHits(): boolean {
    return this.hits().length > 0;
  }

  private hits(): PIMCAtarHit[] {
    const atar = this.eventData?.['atar'];
    return Array.isArray(atar) ? (atar as PIMCAtarHit[]) : [];
  }

  private drawAll(): void {
    this.drawProjection(this.canvasZX, 'z', 'x');
    this.drawProjection(this.canvasZY, 'z', 'y');
    this.drawProjection(this.canvasXY, 'x', 'y');
  }

  /**
   * Draws one 2D scatter projection (axisA horizontal, axisB vertical) of
   * the current event's ATAR hits against a background rectangle showing
   * the ATAR's real footprint on those two axes - same raw-canvas drawing
   * style as the toolbar's drawHistogram() (no charting library in this
   * repo). Marker size/color both scale with edep the same way the 3D
   * view's hit markers do (see ATAR_HIT_RADIUS in rntuple-event-loader.ts),
   * so a hit's visual weight reads consistently in both places.
   */
  private drawProjection(canvasRef: ElementRef<HTMLCanvasElement> | undefined, axisA: Axis, axisB: Axis): void {
    const canvas = canvasRef?.nativeElement;
    if (!canvas) {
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

    const box = this.atarBox;
    if (!box) {
      return;
    }

    const padding = 6 * dpr;
    const minA = box.min[axisA];
    const maxA = box.max[axisA];
    const minB = box.min[axisB];
    const maxB = box.max[axisB];
    const spanA = maxA - minA || 1;
    const spanB = maxB - minB || 1;

    // Canvas y grows downward - flip so "up" in detector space is up on screen.
    const toPx = (a: number, b: number): [number, number] => [
      padding + ((a - minA) / spanA) * (width - 2 * padding),
      height - padding - ((b - minB) / spanB) * (height - 2 * padding),
    ];

    const [x0, y0] = toPx(minA, minB);
    const [x1, y1] = toPx(maxA, maxB);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.fillRect(x0, y1, x1 - x0, y0 - y1);
    ctx.strokeRect(x0, y1, x1 - x0, y0 - y1);

    const hits = this.hits();
    if (hits.length === 0) {
      return;
    }
    if (this.stripMode) {
      this.drawStrips(ctx, hits, axisA, axisB, toPx);
      return;
    }

    const maxEdep = Math.max(...hits.map((h) => h.edep), 1e-9);
    const BASE_MARKER_PX = 2.5 * dpr;
    for (const hit of hits) {
      const mid = { x: (hit.x0 + hit.x1) / 2, y: (hit.y0 + hit.y1) / 2, z: (hit.z0 + hit.z1) / 2 };
      const [px, py] = toPx(mid[axisA], mid[axisB]);
      const weight = Math.max(0.5, Math.min(4, Math.sqrt(hit.edep / maxEdep)));
      ctx.fillStyle = this.edepToColor(hit.edep / maxEdep);
      ctx.beginPath();
      ctx.arc(px, py, BASE_MARKER_PX * weight, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Fired strips as true rectangles in this projection: a front strip
   * (measures x, runs along y) is a thin bar in Z-X and X-Y but spans the
   * full 20 mm in Z-Y, where it carries no information - exactly as in the
   * reference notebook. Drawn translucent, so where many strips overlap, the
   * particle's real path shows up as the dense region.
   */
  private drawStrips(
    ctx: CanvasRenderingContext2D,
    hits: PIMCAtarHit[],
    axisA: Axis,
    axisB: Axis,
    toPx: (a: number, b: number) => [number, number],
  ): void {
    const strips = [...accumulateStripHits(hits).values()];
    const maxEdep = Math.max(...strips.map((s) => s.edep), 1e-9);
    // Unmeasured-axis bars first, so the informative thin bars draw on top.
    const informative = (side: StripSide) => axisA !== OTHER_AXIS[side] && axisB !== OTHER_AXIS[side];
    strips.sort((s1, s2) => Number(informative(s1.side)) - Number(informative(s2.side)));
    for (const strip of strips) {
      const center = stripCenter(strip.plane, strip.strip);
      const size = stripSize(strip.side);
      const [ax0, by0] = toPx(center[axisA] - size[axisA] / 2, center[axisB] - size[axisB] / 2);
      const [ax1, by1] = toPx(center[axisA] + size[axisA] / 2, center[axisB] + size[axisB] / 2);
      const color = viridis(stripEnergyFraction(strip.edep, maxEdep));
      ctx.globalAlpha = informative(strip.side) ? 0.85 : 0.12;
      ctx.fillStyle = `#${color.getHexString()}`;
      ctx.fillRect(Math.min(ax0, ax1), Math.min(by0, by1), Math.max(1, Math.abs(ax1 - ax0)), Math.max(1, Math.abs(by1 - by0)));
    }
    ctx.globalAlpha = 1;
  }

  /** Hand-rolled dark-blue -> yellow -> red gradient keyed by relative edep (0-1) - no charting library in this repo. */
  private edepToColor(t: number): string {
    const clamped = Math.max(0, Math.min(1, t));
    if (clamped < 0.5) {
      const s = clamped / 0.5;
      return `rgb(${Math.round(30 + s * 225)}, ${Math.round(30 + s * 195)}, ${Math.round(120 - s * 90)})`;
    }
    const s = (clamped - 0.5) / 0.5;
    return `rgb(255, ${Math.round(225 - s * 225)}, ${Math.round(30 - s * 30)})`;
  }
}
