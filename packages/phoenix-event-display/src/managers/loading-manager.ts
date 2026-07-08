export type ProgressCallback = (progress: number) => void;

/**
 * Tracks how many async items (geometry files, event files) are pending vs.
 * loaded, so a UI layer can show a progress bar/spinner. Mirrors Phoenix's
 * loading-manager.
 */
export class LoadingManager {
  private pending = new Set<string>();
  private total = 0;
  private callbacks: ProgressCallback[] = [];

  addLoadableItem(item: string): void {
    this.pending.add(item);
    this.total += 1;
    this.emitProgress();
  }

  itemLoaded(item: string): void {
    this.pending.delete(item);
    this.emitProgress();
  }

  isAllLoaded(): boolean {
    return this.pending.size === 0;
  }

  onProgressChange(callback: ProgressCallback): void {
    this.callbacks.push(callback);
  }

  private emitProgress(): void {
    const loaded = this.total - this.pending.size;
    const progress = this.total === 0 ? 1 : loaded / this.total;
    this.callbacks.forEach((callback) => callback(progress));
  }
}
