import { AfterViewInit, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output, ViewChild, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { energyFraction, heatColor } from 'phoenix-event-display';
import { EventDisplayService } from '../../services/event-display.service';

interface Cell {
  volumeId: number;
  theta: number;
  phi: number;
  edep: number;
  time: number | null;
  x: number;
  y: number;
}

const MARGIN = { left: 34, right: 10, top: 10, bottom: 26 };
const CELL_RADIUS = 6;

/**
 * The calorimeter unrolled: one dot per crystal at its direction from the
 * ATAR centre (φ across, θ down), filled by this event's energy. Each
 * selected ATAR-view vector's direction is a cross and the crystals in its
 * cone are ringed in its colour - so "did this ATAR activity reach the
 * calorimeter?" can be read without leaving the ATAR view.
 */
@Component({
  selector: 'lib-calo-map-panel',
  standalone: true,
  imports: [DecimalPipe],
  templateUrl: './calo-map-panel.html',
  styleUrl: './calo-map-panel.scss',
})
export class CaloMapPanel implements AfterViewInit, OnChanges, OnDestroy {
  private readonly eventDisplayService = inject(EventDisplayService);

  /** Redraws when the event changes. */
  @Input() eventKey = '';
  @Output() closed = new EventEmitter<void>();
  @ViewChild('canvas') canvas?: ElementRef<HTMLCanvasElement>;

  protected readonly hovered = signal<Cell | null>(null);
  protected readonly totalEdep = signal(0);
  private cells: Cell[] = [];
  private readonly onResize = (): void => this.draw();

  ngAfterViewInit(): void {
    window.addEventListener('resize', this.onResize);
    this.eventDisplayService.getAtarView().onChange(() => this.draw());
    this.draw();
  }

  ngOnChanges(): void {
    this.draw();
  }

  ngOnDestroy(): void {
    window.removeEventListener('resize', this.onResize);
  }

  protected onMove(event: MouseEvent): void {
    const rect = (event.target as HTMLCanvasElement).getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    let best: Cell | null = null;
    let bestDistance = CELL_RADIUS * 1.8;
    for (const cell of this.cells) {
      const distance = Math.hypot(cell.x - x, cell.y - y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = cell;
      }
    }
    this.hovered.set(best);
  }

  protected onLeave(): void {
    this.hovered.set(null);
  }

  private draw(): void {
    const canvas = this.canvas?.nativeElement;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const plotW = width - MARGIN.left - MARGIN.right;
    const plotH = height - MARGIN.top - MARGIN.bottom;
    const toX = (phi: number): number => MARGIN.left + ((phi + 180) / 360) * plotW;
    const toY = (theta: number): number => MARGIN.top + (theta / 180) * plotH;

    // Axes.
    context.strokeStyle = 'rgba(255,255,255,0.25)';
    context.fillStyle = 'rgba(255,255,255,0.6)';
    context.font = '10px sans-serif';
    context.lineWidth = 1;
    context.strokeRect(MARGIN.left, MARGIN.top, plotW, plotH);
    for (const phi of [-180, -90, 0, 90, 180]) {
      context.textAlign = 'center';
      context.fillText(`${phi}°`, toX(phi), height - 12);
    }
    for (const theta of [0, 45, 90, 135, 180]) {
      context.textAlign = 'right';
      context.fillText(`${theta}°`, MARGIN.left - 4, toY(theta) + 3);
    }
    context.textAlign = 'center';
    context.fillText('φ', MARGIN.left + plotW / 2, height - 2);

    const map = this.eventDisplayService.getCaloMap();
    const maxEdep = Math.max(0, ...map.map((c) => c.edep));
    this.totalEdep.set(map.reduce((sum, c) => sum + c.edep, 0));
    this.cells = map.map((c) => ({ ...c, x: toX(c.phi), y: toY(c.theta) }));

    for (const cell of this.cells) {
      context.beginPath();
      context.arc(cell.x, cell.y, CELL_RADIUS, 0, Math.PI * 2);
      context.fillStyle = cell.edep > 0 ? `#${heatColor(energyFraction(cell.edep, maxEdep)).getHexString()}` : 'rgba(148,163,184,0.25)';
      context.fill();
    }

    const view = this.eventDisplayService.getAtarView();
    const byId = new Map(this.cells.map((cell) => [cell.volumeId, cell] as const));
    const vectors = view.getState().vectors.filter((v) => v.selected);
    for (const match of view.coneMatches()) {
      context.strokeStyle = match.color;
      context.lineWidth = 2.5;
      for (const id of match.volumeIds) {
        const cell = byId.get(id);
        if (cell) {
          context.beginPath();
          context.arc(cell.x, cell.y, CELL_RADIUS + 2.5, 0, Math.PI * 2);
          context.stroke();
        }
      }
    }
    for (const vector of vectors) {
      const x = toX(vector.phi);
      const y = toY(vector.theta);
      context.strokeStyle = vector.color;
      context.lineWidth = 2.5;
      context.beginPath();
      context.moveTo(x - 7, y);
      context.lineTo(x + 7, y);
      context.moveTo(x, y - 7);
      context.lineTo(x, y + 7);
      context.stroke();
    }
  }
}

