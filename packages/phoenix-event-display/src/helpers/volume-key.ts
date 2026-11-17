/**
 * PIONEER's volume-ID ranges, from `main/geometry/VolumeKey.md`. These IDs are
 * what `volume`, `pxlID`, `caloID` and `fVID` refer to, and geometry nodes are
 * named `<name>_<volumeId>`.
 */
const VOLUME_RANGES: ReadonlyArray<readonly [number, number, string]> = [
  [0, 0, 'Mother'],
  [3, 3, 'Beampipe'],
  [200, 299, 'Degrader'],
  [600, 603, 'ATAR region support tube'],
  [1000, 1000, 'Calorimeter'],
  [1001, 1001, 'Calorimeter outer surface (ghost plane)'],
  [1002, 1002, 'Calorimeter inner surface'],
  [1003, 1004, 'Calorimeter outer shell'],
  [3000, 3999, 'Beampipe'],
  [100000, 109999, 'ATAR strip (active)'],
  [110000, 119999, 'ATAR strip metallization (dead material)'],
  [120000, 129999, 'ATAR sensor'],
  [130000, 139999, 'ATAR sensor guard (dead material)'],
  [140000, 149999, 'ATAR high-voltage layer (dead material)'],
  [150000, 159999, 'ATAR backing (dead material)'],
  [160000, 169999, 'ATAR sandwich layer'],
  [170000, 179999, 'TI-LGAD trench'],
  [180000, 184999, 'Two-sided Si bulk'],
  [185000, 189999, 'Passivation layer'],
  [190000, 199999, 'ATAR readout (dead material)'],
  [200000, 200099, 'Tracker active volume'],
  [200100, 200199, 'Tracker backing'],
  [300000, 319999, 'Calorimeter crystal'],
  [320000, 349999, 'Calorimeter SiPM'],
  [350000, 399999, 'Calorimeter wrapping'],
];

/** What a PIONEER volume ID is, or null if it falls outside the documented ranges. */
export function describeVolumeId(id: number): string | null {
  for (const [low, high, label] of VOLUME_RANGES) {
    if (id >= low && id <= high) {
      return label;
    }
  }
  return null;
}

/** The trailing `_<volumeId>` of a geometry node name such as `atar_container_box_666`, if present. */
export function volumeIdFromName(name: string): number | null {
  const match = /_(\d+)$/.exec(name);
  return match ? Number(match[1]) : null;
}
