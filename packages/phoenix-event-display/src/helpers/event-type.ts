/**
 * Bits of PIONEER's PIEventType bitmask (PIMCInfo::type) that carry meaning
 * for raw Geant4 truth, from pioneer-framework/main/shared/utils/include/
 * PIEventType.hh. Trigger, reconstruction-result and pileup bits are left
 * out on purpose: they're only ever set by downstream reco/mixing, never in
 * a *_sim.root file.
 */
export const EVENT_TYPE_BITS: ReadonlyArray<readonly [bit: number, label: string]> = [
  // Pion byte
  [0, 'Pienu'],
  [1, 'Pirad'],
  [2, 'Pibeta'],
  [3, 'Piax'],
  [4, 'Pidif'],
  [5, 'Pidar'],
  [6, 'Pitar'],
  // Muon byte
  [9, 'Murad'],
  [12, 'Mudif'],
  [13, 'Mudar'],
  [14, 'Mutar'],
  // Physics byte
  [16, 'Nucl'],
  [17, 'Anhl'],
  [18, 'AnhlIF'],
  [19, 'Bhabha'],
  [20, 'Scatter'],
  [21, 'Compt'],
  [22, 'Conv'],
  [23, 'Phot'],
  // Truth classification
  [48, 'InTimeWindow'],
  [49, 'PionInBox'],
  [50, 'PositronInFid'],
];

/**
 * Decodes PIMCInfo::type (a 64-bit `unsigned long`) into flag labels.
 * JavaScript's bitwise operators are 32-bit, so this goes through BigInt -
 * and accepts number, bigint or numeric string, since which one jsroot hands
 * back depends on the value's magnitude.
 */
export function decodeEventType(type: number | bigint | string | undefined | null): string[] {
  if (type === undefined || type === null) {
    return [];
  }
  let value: bigint;
  try {
    value = typeof type === 'number' ? BigInt(Math.trunc(type)) : BigInt(type);
  } catch {
    return [];
  }
  const one = BigInt(1);
  return EVENT_TYPE_BITS.filter(([bit]) => ((value >> BigInt(bit)) & one) === one).map(([, label]) => label);
}
