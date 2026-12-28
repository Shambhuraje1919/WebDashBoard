// Tests T1–T16 from Part 3 of the spec, plus the complete worked example. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLine, evaluateScheme, fetchSchemes, validatePO, type Ctx } from '../src/domain/engine';
import { inr, toPaise } from '../src/domain/money';
import { DEFAULT_SETTINGS } from '../src/domain/settings';
import type { Product, Scheme, POLine, FreeGoodsScheme, RateScheme, TargetScheme } from '../src/domain/types';

// Defaults from the spec: bottle ₹720, case ₹8,400, 12 in a case.
const WQ: Product = { id: 'wq', sku: 'T-WQ', company: 'Co X', brand: 'Test Whiskey', category: 'Whiskey', name: 'Test Whiskey Quarter',
  size_name: 'Quarter', volume_ml: 750, type: 'Regular', packing: 'Bottle', case_sizes: [12] };
const R100: Product = { ...WQ, id: 'r100', name: 'Rate product' };

const common = { given_by: 'Co X', given_by_kind: 'company' as const, start_date: '2026-12-01', end_date: '2026-12-31',
  suppliers: ['*'], shops: ['*'], combine: null, status: 'active' as const };

const A: FreeGoodsScheme = { ...common, id: 'A', name: 'Buy 10 get 2', kind: 'FREE_GOODS', product_ids: ['wq'],
  buy_unit: 'UNIT', buy_qty: 10, free_qty: 2, free_unit: 'UNIT', free_product_id: 'same', case_size: null };
const B: FreeGoodsScheme = { ...common, id: 'B', name: 'Buy 2 cases get 6 bottles', kind: 'FREE_GOODS', product_ids: ['wq'],
  buy_unit: 'CASE', buy_qty: 2, free_qty: 6, free_unit: 'UNIT', free_product_id: 'same', case_size: 12 };
const B3: FreeGoodsScheme = { ...B, id: 'B3', name: 'Buy 2 cases get 3rd free', free_qty: 1, free_unit: 'CASE' };
const C: RateScheme = { ...common, id: 'C', name: '₹30 off from 48', kind: 'RATE', product_ids: ['wq'], method: 'WHOLE',
  slabs: [{ min_qty: 48, price_kind: 'AMOUNT_OFF', value: 3000 }], upto: null, above_last: null, below_first: 'normal' };
const D: TargetScheme = { ...common, id: 'D', name: 'December target', kind: 'TARGET', product_ids: ['wq'], unit: 'UNIT', case_size: null,
  levels: [{ target: 400, benefit_text: 'Supplier reward' }] };
const slabs = [
  { min_qty: 0, price_kind: 'FIXED_PRICE' as const, value: 10000 },
  { min_qty: 500, price_kind: 'FIXED_PRICE' as const, value: 9000 },
  { min_qty: 750, price_kind: 'FIXED_PRICE' as const, value: 8000 },
];
const STEP: RateScheme = { ...common, id: 'STEP', name: 'Step', kind: 'RATE', product_ids: ['r100'], method: 'STEP', slabs, upto: 1000, above_last: 'normal', below_first: 'normal' };
const WHOLE: RateScheme = { ...STEP, id: 'WHOLE', name: 'Whole', method: 'WHOLE',
  slabs: [{ min_qty: 0, price_kind: 'FIXED_PRICE', value: 10000 }, { min_qty: 750, price_kind: 'FIXED_PRICE', value: 9000 }, { min_qty: 1000, price_kind: 'FIXED_PRICE', value: 8000 }] };

function ctx(lines: POLine[], opts: Partial<{ noBottlePrice: boolean; counted: number; date: string }> = {}): Ctx {
  return {
    po_date: opts.date ?? '2026-12-15', shop_id: 'shopA', supplier_id: 'supY', lines,
    product: id => [WQ, R100].find(p => p.id === id),
    price: id => (id === 'r100' ? { bottle_paise: 10000, case_paise: null } : { bottle_paise: opts.noBottlePrice ? null : 72000, case_paise: 840000 }),
    targetCounted: () => opts.counted ?? 0,
    settings: DEFAULT_SETTINGS,
  };
}
const line = (cases: number, loose: number, product_id = 'wq', chosen: string | null = null): POLine =>
  ({ key: '1', product_id, case_size: 12, cases, loose, chosen_scheme_id: chosen });
const one = (s: Scheme, l: POLine, c = ctx([l])) => evaluateScheme(s, l, c);
const rupees = (e: { benefit: any }) => (e.benefit ? toPaise(e.benefit) / 100 : null);

test('T1 buy 10 get 2; 9 bottles → not reached, 1 more', () => {
  const e = one(A, line(0, 9));
  assert.equal(e.status, 'not_reached');
  assert.equal(e.more!.qty, 1);
});

test('T2 buy 10 get 2; 25 bottles → 4 free, ₹2,880, 5 more', () => {
  const e = one(A, line(0, 25));
  assert.equal(e.free!.qty, 4);
  assert.equal(rupees(e), 2880);
  assert.equal(e.more!.qty, 5);
});

test('T3 buy 2 cases get 6 bottles; 2 cases → 6 free, ₹4,320', () => {
  const e = one(B, line(2, 0));
  assert.equal(e.free!.qty, 6);
  assert.equal(rupees(e), 4320);
});

test('T4 buy 2 cases get 3rd free; 2 cases → 1 case free, ₹8,400', () => {
  const e = one(B3, line(2, 0));
  assert.deepEqual([e.free!.qty, e.free!.unit], [1, 'CASE']);
  assert.equal(rupees(e), 8400);
});

test('T5 buy 2 cases get 3rd free; 3 cases → 1 free, 1 more case', () => {
  const e = one(B3, line(3, 0));
  assert.equal(e.free!.qty, 1);
  assert.equal(e.more!.qty, 1);
  assert.equal(e.more!.unit, 'case');
});

test('T6 step rates; 600 loose @ ₹100 → cost ₹59,000, benefit ₹1,000', () => {
  const e = one(STEP, line(0, 600, 'r100'));
  assert.equal(rupees(e), 1000);
  assert.match(e.calc, /₹59,000/);
});

test('T7 whole rates; 600 loose → cost ₹60,000, benefit ₹0, 150 more', () => {
  const e = one(WHOLE, line(0, 600, 'r100'));
  assert.equal(rupees(e), 0);
  assert.match(e.calc, /₹60,000/);
  assert.equal(e.status, 'not_reached');
  assert.equal(e.more!.qty, 150);
});

test('T8 step rates; 750 loose → cost ₹72,500, benefit ₹2,500', () => {
  const e = one(STEP, line(0, 750, 'r100'));
  assert.equal(rupees(e), 2500);
  assert.match(e.calc, /₹72,500/);
});

test('T9 whole rates; 750 loose → cost ₹67,500, benefit ₹7,500', () => {
  const e = one(WHOLE, line(0, 750, 'r100'));
  assert.equal(rupees(e), 7500);
  assert.match(e.calc, /₹67,500/);
});

test('T10 A and B; 3 cases + 4 bottles → A recommended, ₹5,760', () => {
  const l = line(3, 4);
  const res = evaluateLine([A, B], l, ctx([l]));
  assert.equal(res.recommended, 'A');
  assert.equal(rupees(res.evals[0]), 5760);
});

test('T11 A and B; 4 cases + 4 bottles → B recommended, ₹8,640', () => {
  const l = line(4, 4);
  const res = evaluateLine([A, B], l, ctx([l]));
  assert.equal(res.recommended, 'B');
  assert.equal(rupees(res.evals[0]), 8640);
});

test('T12 A and B; 2 cases + 6 bottles → both ₹4,320, no recommendation', () => {
  const l = line(2, 6);
  const res = evaluateLine([A, B], l, ctx([l]));
  assert.equal(res.recommended, null);
  assert.deepEqual(res.tie.sort(), ['A', 'B']);
  for (const e of res.evals) assert.equal(rupees(e), 4320);
});

test('T13 scheme ended the day before the PO date → not shown', () => {
  const ended = { ...A, end_date: '2026-12-14' };
  assert.equal(fetchSchemes([ended], line(0, 20), ctx([])).length, 0);
});

test('T14 bottle price missing; buy 10 get 2; 10 bottles → 2 free, cannot calculate, not ranked', () => {
  const l = line(0, 10);
  const res = evaluateLine([A], l, ctx([l], { noBottlePrice: true }));
  const e = res.evals[0];
  assert.equal(e.free!.qty, 2);
  assert.equal(e.benefit, null);
  assert.match(e.benefit_note, /Cannot be calculated/);
  assert.equal(res.recommended, null);
});

test('T15 employee picks B when A is recommended → B is saved', () => {
  const l = line(3, 4, 'wq', 'B');
  const c = ctx([l]);
  assert.equal(evaluateLine([A, B], l, c).recommended, 'A');
  assert.deepEqual(validatePO([A, B], c), []);
  assert.equal(l.chosen_scheme_id, 'B');
});

test('T16 two schemes on one product → not allowed', () => {
  const l1 = { ...line(3, 4, 'wq', 'A'), key: '1' };
  const l2 = { ...line(2, 0, 'wq', 'B'), key: '2' };
  const errs = validatePO([A, B], ctx([l1, l2]));
  assert.ok(errs.some(e => /one scheme/i.test(e)));
});

test('Worked example: 3c+4 → A ₹5,760 rec, B ₹4,320, C not reached (8 more), D 210 / 190 more', () => {
  const l = line(3, 4);
  const res = evaluateLine([A, B, C, D], l, ctx([l], { counted: 170 }));
  const by = Object.fromEntries(res.evals.map(e => [e.scheme.id, e]));
  assert.equal(res.recommended, 'A');
  assert.equal(rupees(by.A), 5760);
  assert.equal(rupees(by.B), 4320);
  assert.equal(by.C.status, 'not_reached');
  assert.equal(by.C.more!.qty, 8);
  assert.equal(by.D.counted.qty, 210);
  assert.equal(by.D.more!.qty, 190);
  assert.equal(inr(res.normal_cost), '₹28,080');
});

test('Worked example after adding 1 case: B ₹8,640 rec, A ₹7,200, C ₹1,560, D 178 more', () => {
  const l = line(4, 4);
  const res = evaluateLine([A, B, C, D], l, ctx([l], { counted: 170 }));
  const by = Object.fromEntries(res.evals.map(e => [e.scheme.id, e]));
  assert.equal(res.recommended, 'B');
  assert.equal(rupees(by.B), 8640);
  assert.equal(rupees(by.A), 7200);
  assert.equal(rupees(by.C), 1560);
  assert.equal(by.D.more!.qty, 178);
  assert.equal(inr(res.normal_cost), '₹36,480');
});

test('Never mixes paid and free: 25 paid + 4 free, extra 5 earn nothing', () => {
  const e = one(A, line(0, 25));
  assert.equal(e.counted.qty, 25);
  assert.equal(e.free!.qty, 4);
});

test('Percent off is exact (no float error): 12.5% of ₹720 × 7', () => {
  const s: RateScheme = { ...C, slabs: [{ min_qty: 1, price_kind: 'PERCENT_OFF', value: 12.5 }] };
  const e = one(s, line(0, 7));
  assert.equal(rupees(e), 630);
});
