const PARTICLE_LABELS: Record<number, string> = {
  11: 'e⁻',
  '-11': 'e⁺',
  12: 'νₑ',
  '-12': 'ν̄ₑ',
  13: 'μ⁻',
  '-13': 'μ⁺',
  14: 'ν_μ',
  '-14': 'ν̄_μ',
  22: 'γ',
  111: 'π⁰',
  211: 'π⁺',
  '-211': 'π⁻',
  2112: 'n',
  2212: 'p',
};

/** Short display label for a PDG ID, falling back to the raw number. */
export function particleLabel(pdgid: number): string {
  return PARTICLE_LABELS[pdgid] ?? String(pdgid);
}

/** Neutrinos leave no hits, so the display draws them as dashed "invisible" momenta. */
export function isNeutrino(pdgid: number): boolean {
  const abs = Math.abs(pdgid);
  return abs === 12 || abs === 14 || abs === 16;
}
