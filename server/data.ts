import { collection, kv } from './store.js';
import { DEFAULT_SETTINGS, type Settings } from '../src/domain/settings.js';
import type { Product, Price, Shop, Supplier, Scheme, PO } from '../src/domain/types.js';
import type { Ctx, PriceIn } from '../src/domain/engine.js';
import { DEFAULT_PROFILE, type Profile } from '../src/domain/profile.js';

export const products = collection<Product>('products');
export const prices = collection<Price & { id: string }>('prices');
export const shops = collection<Shop>('shops');
export const suppliers = collection<Supplier>('suppliers');
export const schemes = collection<Scheme>('schemes');
export const pos = collection<PO>('pos');
export const settings = kv<Settings>('settings', DEFAULT_SETTINGS);
export const profile = kv<Profile>('profile', DEFAULT_PROFILE);
/** Date-range targets: one shared total from all shops; an order counts once, when created. */
export const targetCounts = kv<Record<string, { total: number; by_po: Record<string, number> }>>('target_counts', {});

export const priceId = (p: Pick<Price, 'product_id' | 'supplier_id' | 'case_size'>) => `${p.supplier_id}|${p.product_id}|${p.case_size}`;

/** Supplier price, each field falling back to the central price (Part 3, "Information the system needs"). */
export function priceFor(supplier_id: string) {
  return (product_id: string, case_size: number): PriceIn => {
    const s = prices.get(priceId({ supplier_id, product_id, case_size }));
    const c = prices.get(priceId({ supplier_id: 'central', product_id, case_size }));
    return { bottle_paise: s?.bottle_paise ?? c?.bottle_paise ?? null, case_paise: s?.case_paise ?? c?.case_paise ?? null };
  };
}

export function ctxFor(po: Pick<PO, 'po_date' | 'shop_id' | 'supplier_id' | 'lines'>): Ctx {
  const counts = targetCounts.get();
  return {
    po_date: po.po_date, shop_id: po.shop_id, supplier_id: po.supplier_id, lines: po.lines,
    price: priceFor(po.supplier_id),
    product: id => products.get(id),
    targetCounted: id => counts[id]?.total ?? 0,
    settings: settings.get(),
  };
}

// ---------- demo seed (clearly labelled; turn off with SEED_DEMO=false) ----------
export function seedDemo() {
  if (process.env.SEED_DEMO === 'false' || products.size) return;
  const today = new Date();
  const ym = today.toISOString().slice(0, 7);
  const last = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const start = `${ym}-01`, end = `${ym}-${String(last).padStart(2, '0')}`;

  shops.insert({ id: 'shop-a', name: 'Patil Wines' });
  shops.insert({ id: 'shop-b', name: 'Sharma Wine Shop' });
  suppliers.insert({ id: 'sup-y', name: 'Kulkarni Distributors' });
  suppliers.insert({ id: 'sup-z', name: 'Deshmukh Traders' });

  const P = (p: Omit<Product, 'company'>) => products.insert({ company: 'Rajwada Distillers', ...p });
  P({ id: 'demo-wq', sku: 'RJW-Q750', brand: 'Rajwada Whiskey', category: 'Whiskey', name: 'Rajwada Whiskey Quarter 750 ml', size_name: 'Quarter', volume_ml: 750, type: 'Regular', packing: 'Bottle', case_sizes: [12] });
  P({ id: 'demo-wp', sku: 'RJW-P375', brand: 'Rajwada Whiskey', category: 'Whiskey', name: 'Rajwada Whiskey Pint 375 ml', size_name: 'Pint', volume_ml: 375, type: 'Regular', packing: 'Bottle', case_sizes: [24] });
  P({ id: 'demo-vq', sku: 'SHV-Q750', brand: 'Sahyadri Vodka', category: 'Vodka', name: 'Sahyadri Vodka Quarter 750 ml', size_name: 'Quarter', volume_ml: 750, type: 'Regular', packing: 'Bottle', case_sizes: [12] });
  P({ id: 'demo-bc', sku: 'SHB-500C', brand: 'Sher Beer', category: 'Beer', name: 'Sher Beer 500 ml Can', size_name: null, volume_ml: 500, type: null, packing: 'Can', case_sizes: [24] });
  P({ id: 'demo-bb', sku: 'SHB-650B', brand: 'Sher Beer', category: 'Beer', name: 'Sher Beer 650 ml Bottle', size_name: null, volume_ml: 650, type: null, packing: 'Bottle', case_sizes: [12] });

  const pr = (product_id: string, supplier_id: string, case_size: number, b: number, c: number) =>
    prices.insert({ id: priceId({ product_id, supplier_id, case_size }), product_id, supplier_id, case_size, bottle_paise: b * 100, case_paise: c * 100 });
  pr('demo-wq', 'sup-y', 12, 720, 8400);
  pr('demo-wq', 'central', 12, 740, 8600);
  pr('demo-wp', 'central', 24, 370, 8500);
  pr('demo-vq', 'central', 12, 650, 7600);
  pr('demo-bc', 'central', 24, 140, 3200);
  pr('demo-bb', 'central', 12, 180, 2050);

  const common = { given_by: 'Rajwada Distillers', given_by_kind: 'company' as const, start_date: start, end_date: end, suppliers: ['*'], shops: ['*'], combine: null, status: 'active' as const, notes: 'Sample data' };
  schemes.insert({ ...common, id: 'demo-a', name: 'Rajwada Whiskey: Buy 10 get 2', kind: 'FREE_GOODS', product_ids: ['demo-wq'], buy_unit: 'UNIT', buy_qty: 10, free_qty: 2, free_unit: 'UNIT', free_product_id: 'same', case_size: null });
  schemes.insert({ ...common, id: 'demo-b', name: 'Rajwada Whiskey: Buy 2 cases get 6 bottles', kind: 'FREE_GOODS', product_ids: ['demo-wq'], buy_unit: 'CASE', buy_qty: 2, free_qty: 6, free_unit: 'UNIT', free_product_id: 'same', case_size: 12 });
  schemes.insert({ ...common, id: 'demo-c', name: 'Rajwada Whiskey: ₹30 off every bottle from 48', kind: 'RATE', product_ids: ['demo-wq'], method: 'WHOLE', slabs: [{ min_qty: 48, price_kind: 'AMOUNT_OFF', value: 3000 }], upto: null, above_last: null, below_first: 'normal' });
  schemes.insert({ ...common, id: 'demo-d', name: 'Rajwada Whiskey: Monthly target', kind: 'TARGET', product_ids: ['demo-wq'], unit: 'UNIT', case_size: null, levels: [{ target: 200, benefit_text: 'Level 1 reward (supplier to confirm)' }, { target: 400, benefit_text: 'Level 2 reward (supplier to confirm)' }] });
  targetCounts.set({ 'demo-d': { total: 170, by_po: { 'demo-earlier': 170 } } });
  console.log('[seed] demo catalogue, prices and schemes created');
}
