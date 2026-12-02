import { Component, EventEmitter, Input, OnInit, Output, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import type { AtarColorBy, AtarRenderMode, AtarViewPreset, AtarViewState } from 'phoenix-event-display';
import { EventDisplayService } from '../../services/event-display.service';

/**
 * Side panel of the ATAR view: every ATAR tool in one place - display
 * options, layers, the particles in the ATAR, hit selection and direction
 * vectors with their calorimeter matches. Talks to the ATAR view directly
 * through EventDisplayService; only app-wide state (hit display mode, layer
 * slider, plots, follow, calo map, leaving the view) goes through outputs.
 */
@Component({
  selector: 'lib-atar-view-panel',
  standalone: true,
  imports: [DecimalPipe],
  templateUrl: './atar-view-panel.html',
  styleUrl: './atar-view-panel.scss',
})
export class AtarViewPanel implements OnInit {
  private readonly eventDisplayService = inject(EventDisplayService);

  @Input() atarRenderMode: AtarRenderMode = 'raw';
  @Input() highlightedLayer: number | null = null;
  @Input() layerCount = 0;
  @Input() plotsOpen = false;
  @Input() caloMapOpen = false;
  @Input() followedTrackID: number | null = null;
  @Output() renderModeChanged = new EventEmitter<AtarRenderMode>();
  @Output() layerChanged = new EventEmitter<number | null>();
  @Output() plotsToggled = new EventEmitter<void>();
  @Output() caloMapToggled = new EventEmitter<void>();
  @Output() follow = new EventEmitter<number | null>();
  @Output() closed = new EventEmitter<void>();

  protected readonly state = signal<AtarViewState | null>(null);
  protected readonly presets: Array<{ id: AtarViewPreset; label: string }> = [
    { id: 'iso', label: '3D' },
    { id: 'beam', label: 'Beam' },
    { id: 'side', label: 'Side' },
    { id: 'top', label: 'Top' },
  ];

  private get view() {
    return this.eventDisplayService.getAtarView();
  }

  ngOnInit(): void {
    this.view.onChange(() => this.state.set(this.view.getState()));
    this.state.set(this.view.getState());
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  onRenderMode(event: Event): void {
    this.renderModeChanged.emit(this.value(event) as AtarRenderMode);
  }

  onPreset(preset: AtarViewPreset): void {
    this.eventDisplayService.setAtarViewPreset(preset);
  }

  onColorBy(event: Event): void {
    this.view.setColorBy(this.value(event) as AtarColorBy);
  }

  onHitScale(event: Event): void {
    this.view.setHitScale(Number(this.value(event)));
  }

  onHitsOnTop(event: Event): void {
    this.view.setHitsOnTop(this.checked(event));
  }

  onLabels(event: Event): void {
    this.view.setLabels(this.checked(event));
  }

  onLayer(event: Event): void {
    this.layerChanged.emit(Number(this.value(event)));
  }

  onSelectMode(): void {
    this.view.setSelectMode(!this.state()?.selectMode);
  }

  onSelectParticle(trackID: number, event: MouseEvent): void {
    this.view.selectParticle(trackID, event.shiftKey);
  }

  onVectorFromParticle(trackID: number): void {
    this.view.selectParticle(trackID);
    this.view.addHitVector();
  }

  onMakeVector(): void {
    this.view.addHitVector();
  }

  onClearSelection(): void {
    this.view.clearSelection();
  }

  onVectorSelected(id: string, event: Event): void {
    this.view.setVectorSelected(id, this.checked(event));
  }

  onVectorOrigin(id: string, event: Event): void {
    this.view.setVectorOrigin(id, this.value(event));
  }

  onRemoveVector(id: string): void {
    this.view.removeVector(id);
  }

  onConeAngle(event: Event): void {
    this.view.setConeAngle(Number(this.value(event)));
  }
}
