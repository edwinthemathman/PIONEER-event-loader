import { Color } from 'three';
import { CollectionType, DEFAULT_COLLECTION_COLORS } from '../../helpers/constants';

/**
 * Central place for default colors per collection type, shared by every
 * loader so tracks/hits/jets/etc. look consistent regardless of source
 * format. Mirrors Phoenix's color-manager.
 */
export class ColorManager {
  private readonly overrides = new Map<string, Color>();

  getColorForType(type: CollectionType | string): Color {
    const override = this.overrides.get(type);
    if (override) {
      return override;
    }
    const hex = DEFAULT_COLLECTION_COLORS[type as CollectionType] ?? '#ffffff';
    return new Color(hex);
  }

  setColorForType(type: CollectionType | string, color: Color): void {
    this.overrides.set(type, color);
  }
}
