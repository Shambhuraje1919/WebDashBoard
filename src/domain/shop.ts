// Shop book: stock ledger, udhaar (credit) book, scheme money owed by suppliers, excise register.
// Pure functions shared by the browser (screens, voice) and the server. Stock is counted in bottles/cans.
import type { Product, Price, PO } from './types';

export type MoveKind = 'open' | 'buy' | 'sale' | 'count';
/** One stock change. units: + comes in, - goes out. 'count' = correction after a physical count. */
export interface Move {
  id: string; date: string; product_id: string; units: number; kind: MoveKind;
  po_id?: string; expected?: number; note?: string; at?: string;
}
/** Udhaar book line. give = the owner gave goods/money on credit (they owe him); got = they paid back. */
export interface KhataEntry { id: string; name: string; phone?: string; date: string; amount_paise: number; kind: 'give' | 'got'; note?: string }
/** Scheme money a supplier actually paid (credit note, cash, cheque). */
export interface ClaimPay { id: string; supplier_id: string; amount_paise: number; date: string; note?: string }
export interface ShopInfo { license_no?: string; license_expiry?: string; dry_days: string[] }
/** One scheme benefit earned on a saved PO. */
export interface Owed {
  supplier_id: string; po_id: string; po_no?: number; po_date: string; scheme: string;
  amount_paise: number | null; free?: { qty: number; unit: string; product_id: string }; text?: string;
}
export interface ShopData { moves: Move[]; khata: KhataEntry[]; claims: ClaimPay[]; info: ShopInfo; owed: Owed[]; received: string[] }

/**
 * Stock rows for a PO's delivery: the ordered bottles plus the scheme's free goods
 * (from the PO's saved copy). Web app and WhatsApp both use this.
 */
export function poDelivery(po: PO, date: string, productOf: (id: string) => Product | undefined): Omit<Move, 'id' | 'at'>[] {
  const rows: Omit<Move, 'id' | 'at'>[] = po.lines.filter(l => l.product_id)
    .map(l => ({ date, product_id: l.product_id, units: l.cases * l.case_size + l.loose, kind: 'buy' as const, po_id: po.id }));
  const snap = po.snapshot as { lines?: { chosen?: { free?: { qty: number; unit: string; product_id: string } | null } | null; product?: { id: string } }[] } | undefined;
  for (const l of snap?.lines ?? []) {
    const f = l.chosen?.free;
    if (!f?.qty) continue;
    const pid = f.product_id === 'same' ? l.product?.id : f.product_id;
    const p = pid ? productOf(pid) : undefined;
    if (!p) continue;
    rows.push({ date, product_id: p.id, units: f.unit === 'CASE' ? f.qty * (p.case_sizes[0] ?? 12) : f.qty, kind: 'buy', po_id: po.id, note: 'free' });
  }
  return rows;
}

export const iso = (d = new Date()) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60_000); // local date, not UTC
  return z.toISOString().slice(0, 10);
};
export const addDays = (date: string, n: number) => iso(new Date(new Date(date + 'T12:00:00').getTime() + n * 86_400_000));

/** Bottles on hand per product (only products that ever moved). */
export function stockOf(moves: Move[], upto?: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of moves) if (!upto || x.date <= upto) m.set(x.product_id, (m.get(x.product_id) ?? 0) + x.units);
  return m;
}

/** A product is low when under one case (or `min` bottles). */
export function lowStock(moves: Move[], products: Product[], min?: number) {
  const st = stockOf(moves), byId = new Map(products.map(p => [p.id, p]));
  return [...st.entries()]
    .map(([id, n]) => ({ p: byId.get(id)!, n }))
    .filter(x => x.p && x.n < (min ?? x.p.case_sizes[0] ?? 12))
    .sort((a, b) => a.n - b.n);
}

/** Bottle rate to value sales: central price, smallest case size with a bottle price. */
export function bottleRate(prices: Price[], product_id: string, supplier_id = 'central'): number | null {
  const own = prices.filter(p => p.product_id === product_id && p.supplier_id === supplier_id && p.bottle_paise != null);
  const rows = own.length ? own : prices.filter(p => p.product_id === product_id && p.supplier_id === 'central' && p.bottle_paise != null);
  return rows.length ? rows.sort((a, b) => a.case_size - b.case_size)[0].bottle_paise : null;
}

export function salesOn(moves: Move[], date: string) {
  const m = new Map<string, number>();
  for (const x of moves) if (x.kind === 'sale' && x.date === date) m.set(x.product_id, (m.get(x.product_id) ?? 0) - x.units);
  return m;
}
export const salesValue = (sold: Map<string, number>, prices: Price[]) =>
  [...sold.entries()].reduce((s, [id, n]) => s + n * (bottleRate(prices, id) ?? 0), 0);

/** Excise-style daily stock register: opening, received, sold, correction, closing, per product. */
export function register(moves: Move[], products: Product[], date: string) {
  const byId = new Map(products.map(p => [p.id, p]));
  const rows = new Map<string, { p: Product; open: number; recd: number; sold: number; fix: number; close: number }>();
  for (const x of moves) {
    if (x.date > date || !byId.has(x.product_id)) continue;
    const r = rows.get(x.product_id) ?? { p: byId.get(x.product_id)!, open: 0, recd: 0, sold: 0, fix: 0, close: 0 };
    if (x.date < date || x.kind === 'open') r.open += x.units; // first count of a product = its opening stock
    else if (x.kind === 'sale') r.sold -= x.units;
    else if (x.kind === 'count') r.fix += x.units;
    else r.recd += x.units;
    r.close += x.units;
    rows.set(x.product_id, r);
  }
  return [...rows.values()].sort((a, b) => a.p.brand.localeCompare(b.p.brand) || a.p.name.localeCompare(b.p.name));
}

/** Count corrections that went down (bottles missing) within the last `days`. */
export function shortages(moves: Move[], products: Product[], days = 30) {
  const from = addDays(iso(), -days), byId = new Map(products.map(p => [p.id, p]));
  return moves.filter(x => x.kind === 'count' && x.units < 0 && x.date >= from)
    .map(x => ({ ...x, p: byId.get(x.product_id) })).sort((a, b) => b.date.localeCompare(a.date));
}

/** Udhaar balance per person: + means they owe the owner. */
export function khataBalances(khata: KhataEntry[]) {
  const m = new Map<string, { name: string; phone?: string; due: number; last: string }>();
  for (const e of khata) {
    const k = e.name.trim().toLowerCase();
    const r = m.get(k) ?? { name: e.name.trim(), due: 0, last: e.date };
    r.due += e.kind === 'give' ? e.amount_paise : -e.amount_paise;
    if (e.phone) r.phone = e.phone;
    if (e.date > r.last) r.last = e.date;
    m.set(k, r);
  }
  return [...m.values()].sort((a, b) => b.due - a.due);
}

/** Scheme money per supplier: earned on POs minus what they already paid. */
export function claimSummary(owed: Owed[], claims: ClaimPay[]) {
  const m = new Map<string, { supplier_id: string; earned: number; paid: number; due: number; items: Owed[]; free: number }>();
  const row = (id: string) => m.get(id) ?? { supplier_id: id, earned: 0, paid: 0, due: 0, items: [], free: 0 };
  for (const o of owed) {
    const r = row(o.supplier_id);
    r.earned += o.amount_paise ?? 0; r.free += o.free?.qty ?? 0; r.items.push(o); m.set(o.supplier_id, r);
  }
  for (const c of claims) { const r = row(c.supplier_id); r.paid += c.amount_paise; m.set(c.supplier_id, r); }
  for (const r of m.values()) r.due = r.earned - r.paid;
  return [...m.values()].sort((a, b) => b.due - a.due);
}

/** Next dry day within `days`, and license expiry within `days`. */
export function reminders(info: ShopInfo, days = 7, today = iso()) {
  const last = addDays(today, days);
  const dry = [...info.dry_days].sort().find(d => d >= today && d <= last) ?? null;
  const lic = info.license_expiry && info.license_expiry <= addDays(today, 30) ? info.license_expiry : null;
  return { dry, lic };
}

export const dayWord = (date: string, today = iso()) => {
  const d = Math.round((new Date(date + 'T12:00:00').getTime() - new Date(today + 'T12:00:00').getTime()) / 86_400_000);
  return d < 0 ? `${-d} din pehle` : d === 0 ? 'aaj' : d === 1 ? 'kal' : d === 2 ? 'parso' : `${d} din mein`;
};
