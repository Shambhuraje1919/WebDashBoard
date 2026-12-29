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
  const hits = products.filter(p =>
    (!b || norm(p.brand).includes(b) || b.includes(norm(p.brand)) || norm(p.name).includes(b)) &&
    (!d.category || norm(p.category) === norm(d.category)) &&
    (!d.size_name || norm(p.size_name) === norm(d.size_name)) &&
    (!d.volume_ml || p.volume_ml === Number(d.volume_ml)) &&
    (!d.type || p.type === d.type) &&
    (!d.packing || p.packing === d.packing));
  // "Royal Stag" means Royal Stag, not also "Royal Stag Barrel Select".
  const exact = b ? hits.filter(p => norm(p.brand) === b) : [];
  return exact.length ? exact : hits;
}

const unitWord = (x?: string, n?: number) => (x === 'CASE' ? (n === 1 ? 'case' : 'cases') : n === 1 ? 'bottle' : 'bottles');

/** Title made from what is filled, so nobody has to say or type a name. */
export function autoName(d: SchemeDraft, product_ids: string[], cat: Catalog): string {
  const first = product_ids[0] ? cat.products.find(p => p.id === product_ids[0])?.brand : d.products?.[0]?.brand;
  let core = '';
  if (d.kind === 'FREE_GOODS' && d.buy_qty && d.free_qty) core = `Buy ${d.buy_qty} ${unitWord(d.buy_unit, d.buy_qty)} get ${d.free_qty} ${unitWord(d.free_unit, d.free_qty)} free`;
  if (d.kind === 'RATE' && d.slabs?.length) core = `Rate slabs from ${Math.min(...d.slabs.map(x => x.min_qty || 0))}`;
  if (d.kind === 'TARGET' && d.levels?.length) core = `Target ${d.levels.map(l => l.target).join('/')}`;
  return core ? [first, core].filter(Boolean).join(': ') : '';
}

/**
 * The one next question for the voice assistant, short and in Hinglish, with the likely answer
 * offered so the owner can just say "haan". Null when nothing is missing.
 */
export function nextAsk(blockers: string[], d: SchemeDraft, cat: Catalog): string | null {
  // Natural order: what product, what offer, which dates, where, who gives it.
  const ORDER = ['product', 'products', 'kind', 'buy', 'free', 'case_size', 'method', 'slab', 'below', 'above', 'unit', 'levels',
    'start_date', 'end_date', 'suppliers', 'shops', 'unknown', 'combine', 'given_by', 'name'];
  const rank = (x: string) => { const i = ORDER.findIndex(k => x.startsWith(k)); return i < 0 ? ORDER.length : i; };
  const b = [...blockers].sort((x, y) => rank(x) - rank(y))[0];
  if (!b) return null;
  if (b.startsWith('product unclear')) {
    const desc = resolveProducts(d, cat.products).find(r => r.matches.length > 1);
    return whichProduct(desc?.matches ?? []);
  }
  return askFor(b, blockers, d, cat);
}

/** "Kaunsa Kingfisher: Premium, Strong, Ultra, ya koi aur?" or "Kaunsa size: …?" for several matches. */
export function whichProduct(m: Product[]): string {
  {
    const brands = [...new Set(m.map(p => p.brand))];
    if (brands.length > 1) {
      // "Kaunsa Kingfisher: Premium, Strong, Ultra, ya aur?" — say the shared part once.
      const words = brands.map(x => x.split(' '));
      let k = 0;
      while (words.every(w => w[k] && w[k] === words[0][k])) k++;
      const head = words[0].slice(0, k).join(' ');
      const rest = brands.map((x, i) => words[i].slice(k).join(' ') || 'normal');
      return `Kaunsa${head ? ` ${head}` : ''}: ${rest.slice(0, 3).join(', ')}${rest.length > 3 ? ', ya koi aur' : ''}?`;
    }
    const sizes = [...new Set(m.map(p => [p.size_name, p.volume_ml && `${p.volume_ml} ml`, p.packing === 'Can' ? 'can' : ''].filter(Boolean).join(' ')))];
    // Name the product: with several products in one sentence, a bare "Kaunsa size?" gets answered for the wrong one.
    return `${m[0]?.brand ? `${m[0].brand} ka kaunsa` : 'Kaunsa'} size: ${sizes.slice(0, 4).join(', ')}?`;
  }
}

/**
 * When nothing matches, say what does exist: "Old Monk 650 ml nahi hai. Old Monk: 90, 180, 375, 750 ml. Kaunsa?"
 * or offer to add an unknown brand to the catalogue.
 */
export function notFound(desc: ProductDesc, products: Product[]): string {
  const brandOnly = matchProducts({ brand: desc.brand }, products);
  const label = [desc.brand, desc.size_name, desc.volume_ml && `${desc.volume_ml} ml`, desc.packing === 'Can' ? 'can' : ''].filter(Boolean).join(' ');
  if (desc.brand && brandOnly.length) {
    const brands = [...new Set(brandOnly.map(p => p.brand))];
    if (brands.length > 1 && !brandOnly.some(p => norm(p.brand) === norm(desc.brand))) return whichProduct(brandOnly);
    const sizes = [...new Set(brandOnly.map(p => `${p.volume_ml}${p.packing === 'Can' ? ' can' : ''}`))].sort((a, b) => parseInt(a) - parseInt(b));
    return `${label} nahi hai. ${brands[0]}: ${sizes.slice(0, 6).join(', ')} ml. Kaunsa?`;
  }
  return `${label || 'Ye product'} catalog mein nahi hai. Catalog mein add karun?`;
}

function askFor(b: string, blockers: string[], d: SchemeDraft, cat: Catalog): string | null {
  const has = (k: string) => blockers.some(x => x.startsWith(k));
  if (b.startsWith('product not in catalogue')) {
    const r = resolveProducts(d, cat.products).find(x => !x.matches.length);
    return r ? notFound(r.desc, cat.products) : 'Ye product catalog mein nahi hai. Catalog mein add karun?';
  }
  if (b.startsWith('products')) return 'Kaunsa product?';
  if (b.startsWith('kind')) return 'Free bottle wala scheme hai, rate wala, ya target?';
  if (b.startsWith('given_by')) {
    const ids = d.product_ids?.length ? d.product_ids : resolveProducts(d, cat.products).flatMap(r => (r.matches.length === 1 ? [r.matches[0].id] : []));
    const co = cat.products.find(p => p.id === ids[0])?.company;
    return co ? `Scheme kisne diya: ${co}, ya koi supplier?` : 'Scheme kisne diya? Company ya supplier ka naam.';
  }
  if (b.startsWith('buy_qty') || b.startsWith('free_qty') || b.startsWith('buy_unit') || b.startsWith('free_unit')) return 'Kitne lene pe kitne free?';
  if (b.startsWith('case_size')) return 'Ek case mein kitni bottle?';
  if (b.startsWith('free_product')) return 'Free kaunsa product milega?';
  if (b.startsWith('free product unclear')) return 'Free product ka poora naam?';
  if (b.startsWith('start_date')) return has('end_date') ? 'Aaj se, aur kab tak?' : 'Aaj se shuru?';
  if (b.startsWith('end_date')) return 'Kab tak chalega?';
  if (b.startsWith('start_date is after')) return 'Shuru ki date end se baad hai, sahi dates boliye?';
  if (b.startsWith('suppliers')) return has('shops') ? 'Sab suppliers aur sab shops ke liye?' : 'Sab suppliers ke liye?';
  if (b.startsWith('shops')) return 'Sab shops ke liye?';
  if (b.startsWith('unknown supplier')) return `${b.slice(18)} supplier list mein nahi hai, kaunsa supplier?`;
  if (b.startsWith('unknown shop')) return `${b.slice(14)} shop list mein nahi hai, kaunsi shop?`;
  if (b.startsWith('combine')) return 'Dono products ki quantity milake ginein?';
  if (b.startsWith('method')) return 'Har slab ka alag rate, ya poori quantity pe naya rate?';
  if (b.startsWith('slabs') || b.startsWith('slab ')) return 'Kitni quantity pe kitna rate?';
  if (b.startsWith('below first')) return 'Usse kam pe normal rate?';
  if (b.startsWith('above ')) return 'Usse upar last slab ka rate, ya normal?';
  if (b.startsWith('unit')) return 'Target bottles mein ya cases mein?';
  if (b.startsWith('levels')) return 'Target kitna, aur kya milega?';
  return null;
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

  const name = d.name?.trim() || autoName(d, product_ids, cat);
  need(name, 'name');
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
    name, given_by: d.given_by ?? '', given_by_kind: d.given_by_kind ?? 'company',
    product_ids, start_date: d.start_date ?? '', end_date: d.end_date ?? '',
    suppliers: sup.ids, shops: shp.ids, combine: d.combine ?? null, notes: d.notes,
  };

  // Case size from the catalogue when every product has the same single case size (saves a question).
  const sizes = [...new Set(product_ids.flatMap(id => cat.products.find(p => p.id === id)?.case_sizes ?? []))];
  const known_cs = !d.case_size && sizes.length === 1 && product_ids.every(id => cat.products.find(p => p.id === id)?.case_sizes.length === 1) ? sizes[0] : undefined;
  if (known_cs) d = { ...d, case_size: known_cs };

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
    if (first && first.min_qty > 1) need(d.below_first, 'below first slab: normal price? (O10)'); // from bottle 0/1: nothing below
    if (d.method === 'STEP' && d.upto) need(d.above_last, `above ${d.upto}: last slab price or normal price? (O10)`);
    return { blockers, scheme: { ...base, kind: 'RATE', method: d.method ?? 'STEP',
      slabs: (d.slabs ?? []).map(s => ({ min_qty: Number(s.min_qty), price_kind: s.price_kind,
        value: s.price_kind === 'PERCENT_OFF' ? Number(s.value) : paise(s.value) })),
      upto: d.upto ? Number(d.upto) : null, above_last: d.above_last ?? null, below_first: d.below_first ?? (first && first.min_qty > 1 ? null : 'normal') } };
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
