/**
 * Evaluates the arithmetic expressions GDML allows in attribute values
 * ("2*pi", "length/2 + 1*cm", "sin(30*deg)"), with Geant4/CLHEP units:
 * lengths in mm, angles in rad.
 */
export const GDML_UNITS: Record<string, number> = {
  // length (mm)
  nm: 1e-6, um: 1e-3, mum: 1e-3, micrometer: 1e-3, mm: 1, millimeter: 1, cm: 10, centimeter: 10, m: 1000, meter: 1000, km: 1e6, pc: 3.0856775807e19,
  // angle (rad)
  rad: 1, radian: 1, mrad: 1e-3, milliradian: 1e-3, deg: Math.PI / 180, degree: Math.PI / 180,
  // density (g/cm3), used by <D unit=...>
  'g/cm3': 1, 'mg/cm3': 1e-3, 'kg/m3': 1e-3, 'g/cm^3': 1,
  // energy and others accepted in GDML defines; values are kept but unused here
  eV: 1e-6, keV: 1e-3, MeV: 1, GeV: 1e3, TeV: 1e6, ns: 1, s: 1e9, ms: 1e6, us: 1e3, kelvin: 1, K: 1, pascal: 1, bar: 1e5, atmosphere: 101325,
  'g/mole': 1, perCent: 0.01, percent: 0.01, perThousand: 0.001,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt, pow: Math.pow, exp: Math.exp, log: Math.log,
  log10: Math.log10, abs: Math.abs, fabs: Math.abs, min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil,
};

type Token = { kind: 'num'; value: number } | { kind: 'id'; value: string } | { kind: 'op'; value: string };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const re = /\s*(?:(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*(?:\/[A-Za-z]+\d?)?)|(\*\*|[-+*/^(),]))/y;
  let pos = 0;
  while (pos < source.length) {
    if (/^\s*$/.test(source.slice(pos))) break;
    re.lastIndex = pos;
    const m = re.exec(source);
    if (!m) {
      throw new Error(`cannot read "${source}" at "${source.slice(pos)}"`);
    }
    if (m[1] !== undefined) tokens.push({ kind: 'num', value: Number(m[1]) });
    else if (m[2] !== undefined) tokens.push({ kind: 'id', value: m[2] });
    else tokens.push({ kind: 'op', value: m[3] === '**' ? '^' : m[3] });
    pos = re.lastIndex;
  }
  return tokens;
}

/** A GDML expression scope: named constants, variables and quantities. */
export class GdmlEvaluator {
  private readonly names = new Map<string, number>([
    ['pi', Math.PI],
    ['e', Math.E],
    ['twopi', 2 * Math.PI],
    ['halfpi', Math.PI / 2],
  ]);

  define(name: string, value: number): void {
    this.names.set(name, value);
  }

  has(name: string): boolean {
    return this.names.has(name);
  }

  /** Evaluates `source`; plain numbers take a fast path. */
  evaluate(source: string): number {
    const trimmed = source.trim();
    const quick = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(quick)) {
      return quick;
    }
    const tokens = tokenize(trimmed);
    let i = 0;
    const peek = (): Token | undefined => tokens[i];
    const isOp = (value: string): boolean => peek()?.kind === 'op' && peek()?.value === value;
    const expect = (value: string): void => {
      if (!isOp(value)) throw new Error(`expected "${value}" in "${source}"`);
      i++;
    };
    const sum = (): number => {
      let left = product();
      while (isOp('+') || isOp('-')) {
        const op = tokens[i++].value;
        const right = product();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };
    const product = (): number => {
      let left = unary();
      while (isOp('*') || isOp('/')) {
        const op = tokens[i++].value;
        const right = unary();
        left = op === '*' ? left * right : left / right;
      }
      return left;
    };
    const unary = (): number => {
      if (isOp('-')) {
        i++;
        return -unary();
      }
      if (isOp('+')) {
        i++;
        return unary();
      }
      return power();
    };
    const power = (): number => {
      const base = atom();
      if (isOp('^')) {
        i++;
        return Math.pow(base, unary());
      }
      return base;
    };
    const atom = (): number => {
      const token = tokens[i++];
      if (!token) throw new Error(`unexpected end of "${source}"`);
      if (token.kind === 'num') return token.value;
      if (token.kind === 'op') {
        if (token.value === '(') {
          const value = sum();
          expect(')');
          return value;
        }
        throw new Error(`unexpected "${token.value}" in "${source}"`);
      }
      const fn = FUNCTIONS[token.value];
      if (fn && isOp('(')) {
        i++;
        const args: number[] = [];
        if (!isOp(')')) {
          args.push(sum());
          while (isOp(',')) {
            i++;
            args.push(sum());
          }
        }
        expect(')');
        return fn(...args);
      }
      const named = this.names.get(token.value);
      if (named !== undefined) return named;
      const unit = GDML_UNITS[token.value];
      if (unit !== undefined) return unit;
      throw new Error(`unknown name "${token.value}" in "${source}"`);
    };
    const value = sum();
    if (i !== tokens.length) {
      throw new Error(`unexpected "${tokens[i].value}" in "${source}"`);
    }
    return value;
  }
}

/** Multiplier for a unit attribute (lunit="cm" → 10); undefined units default. */
export function unitFactor(unit: string | undefined, fallback: string): number {
  const factor = GDML_UNITS[(unit ?? fallback).trim()];
  if (factor === undefined) {
    throw new Error(`unknown unit "${unit}"`);
  }
  return factor;
}
