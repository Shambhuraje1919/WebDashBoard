// PO scheme recommendation (Part 3). Pure functions: same code runs in the browser (instant
// recalculation on every keystroke) and on the server (authoritative check on save).
import { r, dec, add, sub, mul, div, times, cmp, isPos, eq, inr, ZERO, type R } from './money';
import type { Product, Scheme, FreeGoodsScheme, RateScheme, TargetScheme, POLine, Slab, Unit } from './types';
import type { Settings } from './settings';

export interface PriceIn { bottle_paise: number | null; case_paise: number | null }

export interface Ctx {
  po_date: string;
  shop_id: string;
  supplier_id: string;
  lines: POLine[];                                       // whole PO (for "combine: together", O5)
  price: (product_id: string, case_size: number) => PriceIn; // supplier price, central fallback
  product: (id: string) => Product | undefined;
  targetCounted: (scheme_id: string) => number;          // already counted from all shops
  settings: Settings;
}

export type Status = 'recommended' | 'qualifies' | 'not_reached' | 'progress' | 'not_applicable' | 'tie';

export interface More {
  qty: number;
  unit: string;          // human word: bottles / cans / cases
  extra_cost: R | null;
  new_benefit: R | null;
  text: string;
}

export interface Eval {
  scheme: Scheme;
  status: Status;
  counted: { qty: number; unit: string };
  free: { qty: number; unit: Unit; product_id: string } | null;
  benefit: R | null;           // null = cannot be calculated (missing price) or not calculated (target)
  benefit_note: string;        // shown when benefit is null
  calc: string;
  more: More | null;
  reason?: string;
}

export interface LineResult {
  evals: Eval[];
  recommended: string | null;  // scheme id
  tie: string[];               // scheme ids equal at the top (no recommendation)
  nearest: string | null;      // when nothing qualifies
  normal_cost: R | null;
}

// ---------- helpers ----------

export const unitWord = (p: Product | undefined, n: number) => {
  const can = p?.packing === 'Can';
  return n === 1 ? (can ? 'can' : 'bottle') : can ? 'cans' : 'bottles';
};
const caseWord = (n: number) => (n === 1 ? 'case' : 'cases');
const word = (p: Product | undefined, u: Unit, n: number) => (u === 'CASE' ? caseWord(n) : unitWord(p, n));

const allowed = (list: string[], id: string) => list.includes('*') || list.includes(id);

export function lineUnits(l: POLine) { return l.cases * l.case_size + l.loose; }

export function lineCost(l: POLine, pr: PriceIn): R | null {
  if ((l.cases > 0 && pr.case_paise == null) || (l.loose > 0 && pr.bottle_paise == null)) return null;
  return r(l.cases * (pr.case_paise ?? 0) + l.loose * (pr.bottle_paise ?? 0));
}

/** "Which schemes to fetch": product listed, date inside (O9), supplier and shop allowed (O6), active. */
export function fetchSchemes(all: Scheme[], line: POLine, ctx: Pick<Ctx, 'po_date' | 'supplier_id' | 'shop_id'>) {
  return all.filter(s =>
    s.status === 'active' &&
    s.product_ids.includes(line.product_id) &&
    ctx.po_date >= s.start_date && ctx.po_date <= s.end_date &&
    allowed(s.suppliers, ctx.supplier_id) &&
    allowed(s.shops, ctx.shop_id));
}

// ---------- 1 & 2: free goods (bottle-wise, case-wise) ----------

function freeGoods(s: FreeGoodsScheme, line: POLine, ctx: Ctx): Eval {
  const p = ctx.product(line.product_id);
  const usesCases = s.buy_unit === 'CASE' || s.free_unit === 'CASE';
  const base = { scheme: s, free: null, benefit: null, benefit_note: '', more: null } as const;

  if (usesCases && s.case_size && s.case_size !== line.case_size) { // O3
    return { ...base, status: 'not_applicable', counted: { qty: 0, unit: 'cases' }, calc: '',
      reason: `Scheme counts cases of ${s.case_size}; this line uses cases of ${line.case_size}` };
  }

  const together = s.combine === 'together' && s.product_ids.length > 1;
  const lines = together
    ? ctx.lines.filter(l => s.product_ids.includes(l.product_id) && (!usesCases || l.case_size === line.case_size))
    : [line];
  const { O1_count_units_in_cases: O1, O2_loose_make_case: O2 } = ctx.settings;
  const units = lines.reduce((a, l) => a + (O1 ? l.cases * l.case_size : 0) + l.loose, 0);
  const cases = lines.reduce((a, l) => a + (O2 ? Math.floor(lineUnits(l) / l.case_size) : l.cases), 0);

  const have = s.buy_unit === 'UNIT' ? units : cases;
  const sets = Math.floor(have / s.buy_qty);
  const free = sets * s.free_qty;
  const freePid = s.free_product_id && s.free_product_id !== 'same' ? s.free_product_id : line.product_id;
  const fpr = ctx.price(freePid, s.case_size ?? line.case_size);
  const unitPrice = s.free_unit === 'UNIT' ? fpr.bottle_paise : fpr.case_paise;
  const benefit = unitPrice == null ? null : r(free * unitPrice);
  const fp = ctx.product(freePid);

  const moreQty = s.buy_qty - (have % s.buy_qty);
  const linePr = ctx.price(line.product_id, line.case_size);
  const addPrice = s.buy_unit === 'UNIT' ? linePr.bottle_paise : linePr.case_paise;
  const extra = addPrice == null ? null : r(moreQty * addPrice);
  const newBenefit = unitPrice == null ? null : r((sets + 1) * s.free_qty * unitPrice);
  const moreWord = word(p, s.buy_unit, moreQty);
  const freeW = word(fp, s.free_unit, s.free_qty);

  return {
    scheme: s,
    status: sets >= 1 ? 'qualifies' : 'not_reached',
    counted: { qty: have, unit: word(p, s.buy_unit, have) },
    free: { qty: free, unit: s.free_unit, product_id: freePid },
    benefit,
    benefit_note: unitPrice == null ? 'Cannot be calculated: price missing' : '',
    calc: `${sets} set${sets === 1 ? '' : 's'} × ${s.free_qty} = ${free} free ${word(fp, s.free_unit, free)}` +
      (unitPrice == null ? '; price missing' : `; ${free} × ${inr(unitPrice)}`) +
      (together ? ` (${lines.length} lines combined)` : ''),
    more: {
      qty: moreQty, unit: moreWord, extra_cost: extra, new_benefit: newBenefit,
      text: `Add ${moreQty} ${moreWord}${extra ? ` (${inr(extra)})` : ''} for ${s.free_qty} more free ${freeW}` +
        (newBenefit ? `, total ${inr(newBenefit)}` : ''),
    },
  };
}

// ---------- 3: rate-wise ----------

function slabDiscount(p: R, sl: Slab): R {
  switch (sl.price_kind) {
    case 'FIXED_PRICE': return sub(p, r(sl.value));
    case 'PERCENT_OFF': return div(mul(p, dec(sl.value)), r(100)); // O11
    case 'AMOUNT_OFF': return r(sl.value);
  }
}

/** Discount for `units` positions, given price segments (case units first, then loose). */
function rateDiscount(s: RateScheme, segs: { from: number; to: number; p: R }[], units: number): { benefit: R; reached: Slab | null } {
  const slabs = [...s.slabs].sort((a, b) => a.min_qty - b.min_qty);
  const ranges: { from: number; to: number; slab: Slab }[] = [];
  let reached: Slab | null = null;
  if (s.method === 'STEP') {
    slabs.forEach((sl, i) => {
      const end = i + 1 < slabs.length ? slabs[i + 1].min_qty : (s.upto ?? Infinity);
      ranges.push({ from: sl.min_qty, to: end, slab: sl });
      if (units > sl.min_qty) reached = sl;
    });
    if (s.upto != null && s.above_last === 'last' && slabs.length) ranges.push({ from: s.upto, to: Infinity, slab: slabs[slabs.length - 1] });
  } else {
    reached = [...slabs].reverse().find(sl => sl.min_qty <= units) ?? null; // quantities are minimums
    if (reached) ranges.push({ from: 0, to: Infinity, slab: reached });
  }
  let benefit = ZERO;
  for (const rg of ranges) {
    for (const sg of segs) {
      const n = Math.max(0, Math.min(rg.to, sg.to, units) - Math.max(rg.from, sg.from));
      if (n > 0) benefit = add(benefit, times(slabDiscount(sg.p, rg.slab), n));
    }
  }
  return { benefit, reached };
}

function rate(s: RateScheme, line: POLine, ctx: Ctx): Eval {
  const p = ctx.product(line.product_id);
  const pr = ctx.price(line.product_id, line.case_size);
  const O1 = ctx.settings.O1_count_units_in_cases;
  const caseUnits = O1 ? line.cases * line.case_size : 0;
  const units = caseUnits + line.loose;
  const normal = lineCost(line, pr); // O12: full cost of the line without a scheme

  const segsFor = (extraLoose: number) => {
    const segs: { from: number; to: number; p: R }[] = [];
    if (caseUnits > 0) segs.push({ from: 0, to: caseUnits, p: r(pr.case_paise!, line.case_size) });
    const loose = line.loose + extraLoose;
    if (loose > 0) segs.push({ from: caseUnits, to: caseUnits + loose, p: r(pr.bottle_paise!) });
    return segs;
  };

  const sorted = [...s.slabs].sort((a, b) => a.min_qty - b.min_qty);
  const next = sorted.find(sl => sl.min_qty > units);
  const moreQty = next ? next.min_qty - units : 0;
  const w = (n: number) => unitWord(p, n);

  if (normal == null || (moreQty && pr.bottle_paise == null)) {
    return { scheme: s, status: 'not_reached', counted: { qty: units, unit: w(units) }, free: null, benefit: null,
      benefit_note: 'Cannot be calculated: price missing', calc: 'price missing',
      more: next ? { qty: moreQty, unit: w(moreQty), extra_cost: null, new_benefit: null, text: `Add ${moreQty} ${w(moreQty)} to reach ${next.min_qty}` } : null };
  }

  const { benefit, reached } = rateDiscount(s, segsFor(0), units);
  const schemeCost = sub(normal, benefit);
  const qualifies = (s.method === 'WHOLE' ? !!reached : true) && isPos(benefit);

  let more: More | null = null;
  if (next) {
    const extra = r(moreQty * pr.bottle_paise!);
    const nb = rateDiscount(s, segsFor(moreQty), units + moreQty).benefit;
    more = { qty: moreQty, unit: w(moreQty), extra_cost: extra, new_benefit: nb,
      text: `Add ${moreQty} ${w(moreQty)} (${inr(extra)}) to reach ${next.min_qty}; benefit ${inr(nb)}` };
  }

  return {
    scheme: s,
    status: qualifies ? 'qualifies' : 'not_reached',
    counted: { qty: units, unit: w(units) },
    free: null,
    benefit,
    benefit_note: '',
    calc: `Normal ${inr(normal)} − with scheme ${inr(schemeCost)} = ${inr(benefit)}`,
    more,
  };
}

// ---------- 4: date-range target ----------

function target(s: TargetScheme, line: POLine, ctx: Ctx): Eval {
  const p = ctx.product(line.product_id);
  if (s.unit === 'CASE' && s.case_size && s.case_size !== line.case_size) {
    return { scheme: s, status: 'not_applicable', counted: { qty: 0, unit: 'cases' }, free: null, benefit: null,
      benefit_note: '', calc: '', more: null, reason: `Target counts cases of ${s.case_size}` };
  }
  const lineQty = s.unit === 'UNIT' ? lineUnits(line) : line.cases;
  const before = ctx.targetCounted(s.id);
  const total = before + lineQty;
  const levels = [...s.levels].sort((a, b) => a.target - b.target);
  const reached = levels.filter(l => total >= l.target);
  const next = levels.find(l => l.target > total);
  const u = (n: number) => word(p, s.unit, n);
  return {
    scheme: s,
    status: 'progress',
    counted: { qty: total, unit: u(total) },
    free: null,
    benefit: null, // O8: no rupee value, no ranking
    benefit_note: reached.length ? `Level ${reached.length} reached: ${reached[reached.length - 1].benefit_text}` : 'Not calculated',
    // "7 cases + 12 bottles = 96"; earlier POs in the period only when there are some.
    calc: [
      s.unit === 'UNIT' && line.cases && line.loose ? `${line.cases} ${line.cases === 1 ? 'case' : 'cases'} + ${line.loose} ${word(p, 'UNIT', line.loose)}`
        : s.unit === 'UNIT' && line.cases ? `${line.cases} ${line.cases === 1 ? 'case' : 'cases'}` : `${lineQty} ${u(lineQty)}`,
      before ? `earlier ${before} ${u(before)}` : '',
    ].filter(Boolean).join(' + ') + ` = ${total}`,
    more: next ? { qty: next.target - total, unit: u(next.target - total), extra_cost: null, new_benefit: null,
      text: `${next.target - total} more ${u(next.target - total)} for level ${levels.indexOf(next) + 1} (${next.target})` } : null,
  };
}

// ---------- evaluate + recommend ----------

export function evaluateScheme(s: Scheme, line: POLine, ctx: Ctx): Eval {
  if (s.kind === 'FREE_GOODS') return freeGoods(s, line, ctx);
  if (s.kind === 'RATE') return rate(s, line, ctx);
  return target(s, line, ctx);
}

const ORDER: Status[] = ['recommended', 'tie', 'qualifies', 'not_reached', 'progress', 'not_applicable'];

export function evaluateLine(all: Scheme[], line: POLine, ctx: Ctx): LineResult {
  const evals = fetchSchemes(all, line, ctx).map(s => evaluateScheme(s, line, ctx));

  // "How to choose": only qualifying, calculated, > ₹0; highest first. Targets never ranked.
  const ranked = evals
    .filter(e => e.scheme.kind !== 'TARGET' && e.status === 'qualifies' && e.benefit && isPos(e.benefit))
    .sort((a, b) => cmp(b.benefit!, a.benefit!));

  let recommended: string | null = null;
  let tie: string[] = [];
  if (ranked.length) {
    const top = ranked[0].benefit!;
    const equal = ranked.filter(e => eq(e.benefit!, top));
    if (equal.length > 1 && ctx.settings.tie_no_recommendation) {
      tie = equal.map(e => e.scheme.id);
      equal.forEach(e => (e.status = 'tie'));
    } else {
      recommended = ranked[0].scheme.id;
      ranked[0].status = 'recommended';
    }
  }

  let nearest: string | null = null;
  if (!ranked.length) {
    const waiting = evals.filter(e => e.status === 'not_reached' && e.more).sort((a, b) => a.more!.qty - b.more!.qty);
    nearest = waiting[0]?.scheme.id ?? null;
  }

  evals.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || cmp(b.benefit ?? ZERO, a.benefit ?? ZERO));
  return { evals, recommended, tie, nearest, normal_cost: lineCost(line, ctx.price(line.product_id, line.case_size)) };
}

/** Can the employee's choice be saved? (one scheme per product per PO; chosen must qualify; never a target) */
export function validatePO(all: Scheme[], ctx: Ctx): string[] {
  const errors: string[] = [];
  const byProduct = new Map<string, string | null>();
  for (const l of ctx.lines) {
    if (!Number.isInteger(l.cases) || !Number.isInteger(l.loose) || l.cases < 0 || l.loose < 0) errors.push(`Line ${l.key}: cases and loose units must be whole numbers`);
    if (lineUnits(l) === 0) errors.push(`Line ${l.key}: quantity is zero`);
    const prev = byProduct.get(l.product_id);
    if (byProduct.has(l.product_id) && prev !== l.chosen_scheme_id && (prev || l.chosen_scheme_id)) {
      errors.push(`Only one scheme can be used for a product in one order (${ctx.product(l.product_id)?.name ?? l.product_id})`);
    }
    byProduct.set(l.product_id, l.chosen_scheme_id);
    if (!l.chosen_scheme_id) continue;
    const s = all.find(x => x.id === l.chosen_scheme_id);
    if (!s || !fetchSchemes([s], l, ctx).length) { errors.push(`Line ${l.key}: chosen scheme does not apply`); continue; }
    if (s.kind === 'TARGET') { errors.push(`Line ${l.key}: a target is tracked, not chosen`); continue; }
    const e = evaluateScheme(s, l, ctx);
    if (e.status !== 'qualifies') errors.push(`Line ${l.key}: "${s.name}" does not qualify at this quantity. Choose again.`);
  }
  return errors;
}
