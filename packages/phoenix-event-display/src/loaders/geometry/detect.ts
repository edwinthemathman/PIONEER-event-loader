// @ts-ignore - jsroot publishes no types for its subpath modules (see rntuple-event-loader.ts)
import { openFile } from 'jsroot/io';
import { gdmlSha1 } from './gdml-parser';
import { MESH_FORMATS, MeshFormat } from './mesh-formats';

/**
 * Works out what each file a user opens is, so a whole PIONEER run folder
 * (`*_sim.root`, `*_rec.root`, the geometry-build outputs, extra meshes) can
 * be dropped in at once, and pairs each simulation with the geometry it was
 * made with.
 */
export type GeometryFormat = 'root' | 'gdml' | 'tg' | MeshFormat;

export type FileKind =
  /** RNTuple `sim` from G4Pioneer. */
  | 'sim'
  /** RNTuple `rec` from gaudirun.py. */
  | 'reco'
  /** Something the display can draw as detector geometry. */
  | 'geometry'
  /** Histogram output (`*_hst_*.root`): not drawn. */
  | 'histograms'
  /** A geometry-build JSON config: must be built first. */
  | 'geometry-config'
  | 'unknown';

export interface FileClass {
  kind: FileKind;
  /** For geometry: how to read it. */
  format?: GeometryFormat;
  /** Short note shown to the user (why it is skipped, what to do). */
  note?: string;
}

/** What a simulation file says about the geometry it was made with (its PIGeoHeader). */
export interface SimGeometryInfo {
  /** SHA1 of the geometry as built (`fGeometrySHA1`) - matches the GDML's "Geometry SHA1" trailer. */
  geometrySha1: string | null;
  /** SHA1 of the GDML file itself (`fGDMLSHA1`). */
  gdmlSha1: string | null;
  /** GDML path G4Pioneer read (`fGDMLPath`), e.g. "baseline_geometry.gdml". */
  gdmlPath: string | null;
}

export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  return dot < 0 ? '' : base.slice(dot + 1).toLowerCase();
}

/** File name without directory and extension, and without PIONEER's _sim/_rec/_raw suffixes. */
export function runStem(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? name).replace(/\.[^.]+$/, '');
  return base.replace(/_(sim|rec|raw)$/i, '');
}

/** Classification from the name alone; `.root` files that aren't *_sim/_rec/_hst need classifyRootKeys(). */
export function classifyByName(name: string): FileClass {
  const ext = extensionOf(name);
  const base = (name.split(/[\\/]/).pop() ?? name).toLowerCase();
  if (ext === 'root') {
    if (base.endsWith('_sim.root')) return { kind: 'sim' };
    if (base.endsWith('_rec.root')) return { kind: 'reco' };
    if (/_hst(_[a-z]+)?\.root$/.test(base)) return { kind: 'histograms', note: 'Histogram output - open it in ROOT; it has no events or geometry to draw.' };
    return { kind: 'unknown' };
  }
  if (ext === 'gdml') return { kind: 'geometry', format: 'gdml' };
  if (ext === 'tg') return { kind: 'geometry', format: 'tg' };
  if ((MESH_FORMATS as readonly string[]).includes(ext)) return { kind: 'geometry', format: ext as MeshFormat };
  if (ext === 'json') return { kind: 'unknown' };
  return { kind: 'unknown', note: 'Not a file type this display reads.' };
}

/** Classification of a .root file from its key list (jsroot `file.fKeys`). */
export function classifyRootKeys(keys: Array<{ fName: string; fClassName: string }>): FileClass {
  const rntuples = keys.filter((k) => k.fClassName === 'ROOT::RNTuple').map((k) => k.fName);
  if (rntuples.includes('sim')) return { kind: 'sim' };
  if (rntuples.includes('rec')) return { kind: 'reco' };
  if (keys.some((k) => k.fClassName === 'TGeoManager')) return { kind: 'geometry', format: 'root' };
  if (keys.some((k) => k.fClassName === 'TTree')) {
    return { kind: 'unknown', note: 'Old TTree output - this display reads the RNTuple files current G4Pioneer writes.' };
  }
  if (keys.length > 0 && keys.every((k) => /^(TH[123]|TProfile|TDirectory|TList|TGraph|TCanvas)/.test(k.fClassName) || k.fName === 'StreamerInfo')) {
    return { kind: 'histograms', note: 'Histograms only - nothing to draw.' };
  }
  return { kind: 'unknown', note: 'This ROOT file has no sim/rec RNTuple and no TGeoManager.' };
}

/** A geometry-build config (geometry/examples/*.json): the input to PIONEER's builder, not geometry itself. */
export function classifyJson(text: string): FileClass {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    if (json && typeof json === 'object' && ('calorimeter' in json || 'target' in json) && 'mother' in json) {
      return {
        kind: 'geometry-config',
        note: 'This is a geometry-build config. Run `geometry-build <file>.json` in the PIONEER container and open the .gdml or .root it writes.',
      };
    }
  } catch {
    // not JSON
  }
  return { kind: 'unknown', note: 'Not a file type this display reads.' };
}

type Source = string | File | ArrayBuffer;

/** Fully classifies a file, opening .root/.json files to look inside when the name isn't enough. */
export async function classifyFile(source: Source, name: string): Promise<FileClass> {
  const byName = classifyByName(name);
  const ext = extensionOf(name);
  if (ext === 'root' && byName.kind === 'unknown') {
    const file = await openFile(source as string);
    return classifyRootKeys(file.fKeys);
  }
  if (ext === 'json') {
    return classifyJson(await readText(source));
  }
  return byName;
}

/** Reads a simulation file's PIGeoHeader strings. Missing header → all null. */
export async function readSimGeometryInfo(source: Source): Promise<SimGeometryInfo> {
  const none: SimGeometryInfo = { geometrySha1: null, gdmlSha1: null, gdmlPath: null };
  const file = await openFile(source as string);
  const key = file.fKeys.find((k: { fClassName: string }) => k.fClassName === 'PIGeoHeader');
  if (!key) return none;
  // The volume maps inside PIGeoHeader are unordered_maps jsroot can't stream (it logs an error
  // per map and reads them as null); the strings we need come through. Keep those expected
  // messages out of the console so they don't look like a failure.
  const consoleError = console.error;
  console.error = (...args: unknown[]): void => {
    if (!String(args[0]).startsWith('failed to create streamer')) consoleError(...args);
  };
  try {
    const header = await file.readObject(`${key.fName};${key.fCycle}`);
    const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return { geometrySha1: str(header?.fGeometrySHA1)?.toLowerCase() ?? null, gdmlSha1: str(header?.fGDMLSHA1)?.toLowerCase() ?? null, gdmlPath: str(header?.fGDMLPath) };
  } catch {
    return none;
  } finally {
    console.error = consoleError;
  }
}

/** Geometry SHA1 of a geometry file, if it records one (GDML trailer). */
export async function geometryFileSha1(source: Source, format: GeometryFormat): Promise<string | null> {
  return format === 'gdml' ? gdmlSha1(await readText(source)) : null;
}

export interface GeometryCandidate {
  id: string;
  label: string;
  /** Geometry SHA1 (GDML trailer, or known for a bundled file). */
  sha1?: string | null;
  /** File name it came from, for matching fGDMLPath. */
  fileName?: string;
  /** The bundled default - used when nothing else matches. */
  isDefault?: boolean;
}

export interface GeometryChoice {
  candidate: GeometryCandidate | null;
  /** How it was chosen, for the UI. */
  reason: 'sha1' | 'file-name' | 'default' | 'only' | 'none';
  /** True when the sim records a geometry and the chosen one is not proven to be it. */
  uncertain: boolean;
}

/**
 * Picks the geometry a simulation was made with: same geometry SHA1, then
 * the same file name as its recorded GDML path (geometry-build writes X.gdml
 * and X.root side by side), then the bundled default.
 */
export function pickGeometry(sim: SimGeometryInfo | null, candidates: GeometryCandidate[]): GeometryChoice {
  if (candidates.length === 0) return { candidate: null, reason: 'none', uncertain: true };
  // The user's own files first: they are what was just opened, and a bundled file of the same name is less likely to be the right build.
  const ordered = [...candidates].sort((a, b) => Number(!!a.isDefault) - Number(!!b.isDefault));
  const sha = sim?.geometrySha1;
  const bySha = sha ? ordered.find((c) => c.sha1 && c.sha1.toLowerCase() === sha) : undefined;
  if (bySha) return { candidate: bySha, reason: 'sha1', uncertain: false };
  const recorded = sim?.gdmlPath ? runStem(sim.gdmlPath) : null;
  const byName = recorded ? ordered.find((c) => c.fileName && runStem(c.fileName) === recorded) : undefined;
  if (byName) return { candidate: byName, reason: 'file-name', uncertain: !!sha && !!byName.sha1 };
  if (candidates.length === 1) return { candidate: candidates[0], reason: 'only', uncertain: !!sha };
  const fallback = candidates.find((c) => c.isDefault) ?? candidates[0];
  return { candidate: fallback, reason: 'default', uncertain: !!sha };
}

async function readText(source: Source): Promise<string> {
  if (typeof source === 'string') {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
    return response.text();
  }
  if (source instanceof ArrayBuffer) return new TextDecoder().decode(source);
  return source.text();
}

/** Reads a URL, File or ArrayBuffer as text or bytes. */
export async function readSource(source: Source, as: 'text'): Promise<string>;
export async function readSource(source: Source, as: 'bytes'): Promise<ArrayBuffer>;
export async function readSource(source: Source, as: 'text' | 'bytes'): Promise<string | ArrayBuffer> {
  if (as === 'text') return readText(source);
  if (typeof source === 'string') {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
    return response.arrayBuffer();
  }
  return source instanceof ArrayBuffer ? source : source.arrayBuffer();
}

/** Geometry format from a file name, or null when the name doesn't say. */
export function geometryFormatOf(name: string): GeometryFormat | null {
  const ext = extensionOf(name);
  if (ext === 'root') return 'root';
  const byName = classifyByName(name);
  return byName.kind === 'geometry' ? byName.format ?? null : null;
}
