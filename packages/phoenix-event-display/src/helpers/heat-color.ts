import { Color } from 'three';

/**
 * Calorimeter energy color scale: deep red → orange → yellow → near-white,
 * like a heated element. Exported so a UI legend can draw the exact same
 * gradient (e.g. as CSS `linear-gradient` stops).
 */
export const HEAT_STOPS: ReadonlyArray<readonly [t: number, hex: string]> = [
  [0, '#5c0a00'],
  [0.35, '#d62800'],
  [0.65, '#ff8c00'],
  [0.85, '#ffd23f'],
  [1, '#fff6d5'],
];

/** Interpolates HEAT_STOPS at t ∈ [0, 1]. */
export function heatColor(t: number): Color {
  const clamped = Math.min(1, Math.max(0, t));
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    const [t1, hex1] = HEAT_STOPS[i];
    if (clamped <= t1) {
      const [t0, hex0] = HEAT_STOPS[i - 1];
      return new Color(hex0).lerp(new Color(hex1), (clamped - t0) / (t1 - t0));
    }
  }
  return new Color(HEAT_STOPS[HEAT_STOPS.length - 1][1]);
}

/**
 * Maps an energy onto [0, 1] on a log scale relative to the event's hottest
 * crystal, so a 0.5 MeV photon conversion and a 50 MeV positron shower are
 * both visible rather than everything but the peak reading as black.
 */
export function energyFraction(edep: number, maxEdep: number): number {
  if (maxEdep <= 0 || edep <= 0) {
    return 0;
  }
  return Math.log1p(edep) / Math.log1p(maxEdep);
}
