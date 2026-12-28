// Exact money: rationals over BigInt. Spec: "All money must use exact decimal numbers, not floating-point."
// Inputs are integer paise; fractions appear only from % off and per-bottle share of a case price.
export interface R { n: bigint; d: bigint }

const abs = (x: bigint) => (x < 0n ? -x : x);
function gcd(a: bigint, b: bigint) { a = abs(a); b = abs(b); while (b) [a, b] = [b, a % b]; return a || 1n; }
function norm(n: bigint, d: bigint): R {
  if (d === 0n) throw new Error('divide by zero');
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

/** Integer (or integer/integer) → R. */
export function r(n: number | bigint, d: number | bigint = 1): R {
  if (typeof n === 'number' && !Number.isInteger(n)) return div(dec(n), r(d));
  return norm(BigInt(n), BigInt(d));
}

/** Decimal number written by a person (e.g. 2.5 %) → exact R, without float error. */
export function dec(v: number | string): R {
  const s = String(v).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`not a decimal: ${s}`);
  const [i, f = ''] = s.split('.');
  return norm(BigInt(i + f), 10n ** BigInt(f.length));
}

export const ZERO: R = { n: 0n, d: 1n };
export const add = (a: R, b: R) => norm(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: R, b: R) => norm(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: R, b: R) => norm(a.n * b.n, a.d * b.d);
export const div = (a: R, b: R) => norm(a.n * b.d, a.d * b.n);
export const times = (a: R, k: number) => norm(a.n * BigInt(k), a.d);
export const cmp = (a: R, b: R) => { const x = a.n * b.d - b.n * a.d; return x > 0n ? 1 : x < 0n ? -1 : 0; };
export const isPos = (a: R) => a.n > 0n;
export const eq = (a: R, b: R) => cmp(a, b) === 0;

/** Round half-up to whole paise (display / storage only, never for comparisons). */
export function toPaise(a: R): number {
  const n = abs(a.n);
  const q = (2n * n + a.d) / (2n * a.d);
  return Number(a.n < 0n ? -q : q);
}

/** ₹ with Indian grouping; paise shown only when not whole rupees. */
export function inr(a: R | number | null | undefined): string {
  if (a == null) return '—';
  const p = typeof a === 'number' ? a : toPaise(a);
  const neg = p < 0;
  const abs = Math.abs(p);
  const rupees = Math.floor(abs / 100);
  const paise = abs % 100;
  const s = rupees.toLocaleString('en-IN') + (paise ? '.' + String(paise).padStart(2, '0') : '');
  return (neg ? '−₹' : '₹') + s;
}
