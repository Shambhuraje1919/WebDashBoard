// Scheme draft: what voice / documents fill in (names, rupees), turned into a Scheme (ids, paise).
// Products are described by details and resolved against the catalogue here, so the voice model
// never needs a lookup round-trip (keeps replies fast).
import type { Product, Price, Shop, Supplier, Scheme, RangeType, Packing, Unit, PriceKind, DistOmit } from './types';

export interface ProductDesc {
  brand?: string; category?: string; size_name?: string; volume_ml?: number; type?: RangeType; packing?: Packing;
}

export interface SchemeDraft {
  name?: string;
  given_by?: string;
  given_by_kind?: 'company' | 'supplier';
  kind?: 'FREE_GOODS' | 'RATE' | 'TARGET';
  products?: ProductDesc[];
  product_ids?: string[];          // manual pick (wins over descriptions)
  start_date?: string;
  end_date?: string;
  suppliers?: string[];            // names, or "all"
  shops?: string[];                // names, or "all"
  combine?: 'separate' | 'together';
  buy_unit?: Unit; buy_qty?: number; free_qty?: number; free_unit?: Unit;
  free_product?: string;           // "same" or a brand description
  case_size?: number;
  method?: 'STEP' | 'WHOLE';
  slabs?: { min_qty: number; price_kind: PriceKind; value: number }[]; // value: rupees, or percent
  upto?: number;
  above_last?: 'last' | 'normal';
  below_first?: 'normal';
  unit?: Unit;
  levels?: { target: number; benefit_text: string }[];
  notes?: string;
}

export interface Catalog { products: Product[]; prices: Price[]; shops: Shop[]; suppliers: Supplier[] }

const norm = (s?: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALL = new Set(['all', '*', 'sab', 'every', 'allshops', 'allsuppliers']);

export function matchProducts(d: ProductDesc, products: Product[]): Product[] {
  const b = norm(d.brand);
  return products.filter(p =>
    (!b || norm(p.brand).includes(b) || b.includes(norm(p.brand)) || norm(p.name).includes(b)) &&
    (!d.category || norm(p.category) === norm(d.category)) &&
    (!d.size_name || norm(p.size_name) === norm(d.size_name)) &&
    (!d.volume_ml || p.volume_ml === Number(d.volume_ml)) &&
    (!d.type || p.type === d.type) &&
    (!d.packing || p.packing === d.packing));
}

export function resolveProducts(d: SchemeDraft, products: Product[]) {
  return (d.products ?? []).map(desc => ({ desc, matches: matchProducts(desc, products) }));
}

function resolveNames(names: string[] | undefined, list: { id: string; name: string }[]) {
  if (!names?.length) return { ids: [] as string[], unknown: [] as string[] };
  if (names.some(n => ALL.has(norm(n)))) return { ids: ['*'], unknown: [] };
  const ids: string[] = [], unknown: string[] = [];
  for (const n of names) {
    const hit = list.find(x => norm(x.name) === norm(n)) ?? list.find(x => norm(x.name).includes(norm(n)));
    hit ? ids.push(hit.id) : unknown.push(n);
  }
  return { ids, unknown };
}

const posInt = (v: unknown) => Number.isInteger(Number(v)) && Number(v) > 0;
const paise = (rupees: number) => Math.round(Number(rupees) * 100);

/** Draft → scheme + the list of what still blocks activation (also sent to the voice model). */
export function buildScheme(d: SchemeDraft, cat: Catalog): { scheme: DistOmit<Scheme, 'id' | 'status'>; blockers: string[] } {
  const blockers: string[] = [];
  const need = (ok: unknown, msg: string) => { if (!ok) blockers.push(msg); };

  // Products: manual pick, else descriptions that resolve to exactly one product.
  let product_ids = d.product_ids?.length ? d.product_ids : [];
  if (!product_ids.length) {
    for (const r of resolveProducts(d, cat.products)) {
      const label = [r.desc.brand, r.desc.size_name, r.desc.volume_ml && `${r.desc.volume_ml}ml`, r.desc.type, r.desc.packing].filter(Boolean).join(' ');
      if (r.matches.length === 1) product_ids.push(r.matches[0].id);
      else if (!r.matches.length) blockers.push(`product not in catalogue: ${label}`);
      else blockers.push(`product unclear, ask size/type/packing: ${label} (${r.matches.length} match)`);
    }
  }
  product_ids = [...new Set(product_ids)];

  const sup = resolveNames(d.suppliers, cat.suppliers);
  const shp = resolveNames(d.shops, cat.shops);

  need(d.name, 'name');
  need(d.given_by, 'given_by (company or supplier name)');
  need(d.kind, 'kind (bottle/case free goods, rate, or target)');
  need(product_ids.length || d.products?.length, 'products');
  need(d.start_date, 'start_date');
  need(d.end_date, 'end_date');
  if (d.start_date && d.end_date && d.start_date > d.end_date) blockers.push('start_date is after end_date');
  need(sup.ids.length, 'suppliers (names or "all")');
  need(shp.ids.length, 'shops (names or "all")');
  sup.unknown.forEach(n => blockers.push(`unknown supplier: ${n}`));
  shp.unknown.forEach(n => blockers.push(`unknown shop: ${n}`));
  const multi = product_ids.length > 1 || (d.products?.length ?? 0) > 1;
  if (multi && d.kind !== 'TARGET') need(d.combine, 'combine: do quantities of the products add up? (O5)');

  const base = {
    name: d.name ?? '', given_by: d.given_by ?? '', given_by_kind: d.given_by_kind ?? 'company',
    product_ids, start_date: d.start_date ?? '', end_date: d.end_date ?? '',
    suppliers: sup.ids, shops: shp.ids, combine: d.combine ?? null, notes: d.notes,
  };

  if (d.kind === 'FREE_GOODS') {
    need(d.buy_unit, 'buy_unit (bottles or cases)');
    need(posInt(d.buy_qty), 'buy_qty');
    need(posInt(d.free_qty), 'free_qty');
    need(d.free_unit, 'free_unit (bottles or cases)');
    if (d.buy_unit === 'CASE' || d.free_unit === 'CASE') need(posInt(d.case_size), 'case_size (O3)');
    if (multi) need(d.free_product, 'free_product: which product is free? (O5)');
    let free_product_id = 'same';
    if (d.free_product && norm(d.free_product) !== 'same') {
      const m = cat.products.filter(p => norm(p.brand).includes(norm(d.free_product)) || norm(p.name).includes(norm(d.free_product)));
      if (m.length === 1) free_product_id = m[0].id; else blockers.push(`free product unclear: ${d.free_product}`);
    }
    return { blockers, scheme: { ...base, kind: 'FREE_GOODS', buy_unit: d.buy_unit ?? 'UNIT', buy_qty: Number(d.buy_qty) || 0,
      free_qty: Number(d.free_qty) || 0, free_unit: d.free_unit ?? 'UNIT', free_product_id, case_size: d.case_size ? Number(d.case_size) : null } };
  }

  if (d.kind === 'RATE') {
    need(d.method, 'method: step by step (A) or whole quantity (B)?');
    need(d.slabs?.length, 'slabs (quantity and price/discount)');
    (d.slabs ?? []).forEach((s, i) => {
      need(Number.isFinite(Number(s.min_qty)) && Number(s.min_qty) >= 0, `slab ${i + 1} min_qty`);
      need(s.price_kind, `slab ${i + 1} price_kind`);
      need(Number(s.value) > 0, `slab ${i + 1} value`);
    });
    const first = [...(d.slabs ?? [])].sort((a, b) => a.min_qty - b.min_qty)[0];
    if (first && first.min_qty > 0) need(d.below_first, 'below first slab: normal price? (O10)');
    if (d.method === 'STEP' && d.upto) need(d.above_last, `above ${d.upto}: last slab price or normal price? (O10)`);
    return { blockers, scheme: { ...base, kind: 'RATE', method: d.method ?? 'STEP',
      slabs: (d.slabs ?? []).map(s => ({ min_qty: Number(s.min_qty), price_kind: s.price_kind,
        value: s.price_kind === 'PERCENT_OFF' ? Number(s.value) : paise(s.value) })),
      upto: d.upto ? Number(d.upto) : null, above_last: d.above_last ?? null, below_first: d.below_first ?? (first?.min_qty ? null : 'normal') } };
  }

  if (d.kind === 'TARGET') {
    need(d.unit, 'unit (bottles or cases)');
    if (d.unit === 'CASE') need(posInt(d.case_size), 'case_size');
    need(d.levels?.length, 'levels (target and benefit)');
    return { blockers, scheme: { ...base, kind: 'TARGET', unit: d.unit ?? 'UNIT', case_size: d.case_size ? Number(d.case_size) : null,
      levels: (d.levels ?? []).map(l => ({ target: Number(l.target), benefit_text: l.benefit_text ?? '' })) } };
  }

  return { blockers, scheme: { ...base, kind: 'FREE_GOODS', buy_unit: 'UNIT', buy_qty: 0, free_qty: 0, free_unit: 'UNIT', free_product_id: 'same', case_size: null } };
}

/** One-line human summary of a scheme's condition. */
export function summary(s: Scheme, productName?: (id: string) => string): string {
  const u = (x: Unit, n: number) => (x === 'CASE' ? (n === 1 ? 'case' : 'cases') : n === 1 ? 'bottle' : 'bottles');
  if (s.kind === 'FREE_GOODS') {
    const fp = s.free_product_id !== 'same' && productName ? ` of ${productName(s.free_product_id)}` : '';
    return `Buy ${s.buy_qty} ${u(s.buy_unit, s.buy_qty)}${s.case_size ? ` (of ${s.case_size})` : ''}, get ${s.free_qty} ${u(s.free_unit, s.free_qty)}${fp} free`;
  }
  if (s.kind === 'RATE') {
    const v = (sl: { price_kind: PriceKind; value: number }) =>
      sl.price_kind === 'PERCENT_OFF' ? `${sl.value}% off` : sl.price_kind === 'AMOUNT_OFF' ? `₹${sl.value / 100} off` : `₹${sl.value / 100}`;
    return `${s.method === 'STEP' ? 'Step by step' : 'Whole quantity'}: ` +
      [...s.slabs].sort((a, b) => a.min_qty - b.min_qty).map(sl => `${sl.min_qty}+ → ${v(sl)}`).join(', ');
  }
  return `Target (${s.unit === 'CASE' ? 'cases' : 'bottles'}): ` + s.levels.map(l => l.target).join(' / ');
}
