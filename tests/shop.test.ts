import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockOf, lowStock, register, khataBalances, claimSummary, reminders, salesOn, salesValue, addDays, type Move } from '../src/domain/shop';
import type { Product, Price } from '../src/domain/types';

const P = (id: string, cs = 12): Product => ({ id, sku: '', company: '', brand: id, category: 'Beer', name: id, size_name: null, volume_ml: null, type: null, packing: 'Bottle', case_sizes: [cs] });
const m = (date: string, product_id: string, units: number, kind: Move['kind']): Move => ({ id: Math.random().toString(36).slice(2), date, product_id, units, kind });
const moves = [m('2026-12-01', 'kf', 48, 'open'), m('2026-12-02', 'kf', -30, 'sale'), m('2026-12-02', 'kf', 24, 'buy'), m('2026-12-03', 'kf', -2, 'count'), m('2026-12-01', 'rs', 5, 'open')];

test('stock adds every move; low = under one case', () => {
  assert.equal(stockOf(moves).get('kf'), 40);
  assert.deepEqual(lowStock(moves, [P('kf'), P('rs')]).map(x => x.p.id), ['rs']);
});

test('register: opening + received - sold + count = closing', () => {
  const r = register(moves, [P('kf')], '2026-12-02')[0];
  assert.deepEqual([r.open, r.recd, r.sold, r.fix, r.close], [48, 24, 30, 0, 42]);
  const first = register(moves, [P('kf')], '2026-12-01')[0];
  assert.deepEqual([first.open, first.recd], [48, 0]); // opening count is opening, not received
  assert.equal(register(moves, [P('kf')], '2026-12-03')[0].fix, -2);
});

test('sales value uses the bottle rate', () => {
  const prices: Price[] = [{ product_id: 'kf', supplier_id: 'central', case_size: 12, bottle_paise: 15000, case_paise: null }];
  assert.equal(salesValue(salesOn(moves, '2026-12-02'), prices), 30 * 15000);
});

test('udhaar balance: given minus paid, names match without case', () => {
  const k = khataBalances([
    { id: '1', name: 'Sharma ji', date: '2026-12-01', amount_paise: 500000, kind: 'give' },
    { id: '2', name: 'sharma ji', date: '2026-12-05', amount_paise: 200000, kind: 'got' }]);
  assert.equal(k.length, 1); assert.equal(k[0].due, 300000); assert.equal(k[0].last, '2026-12-05');
});

test('scheme money: earned on POs minus paid', () => {
  const s = claimSummary(
    [{ supplier_id: 'mohan', po_id: 'a', po_date: '2026-12-01', scheme: 'X', amount_paise: 100000 }, { supplier_id: 'mohan', po_id: 'b', po_date: '2026-12-02', scheme: 'Y', amount_paise: 50000 }],
    [{ id: 'c', supplier_id: 'mohan', amount_paise: 30000, date: '2026-12-03' }]);
  assert.equal(s[0].due, 120000);
});

test('reminders: dry day within a week, license within 30 days', () => {
  const today = '2026-12-29';
  assert.deepEqual(reminders({ dry_days: ['2027-01-26', addDays(today, 2)], license_expiry: '2027-01-20' }, 7, today), { dry: '2026-12-31', lic: '2027-01-20' });
  assert.deepEqual(reminders({ dry_days: ['2027-01-26'], license_expiry: '2027-06-01' }, 7, today), { dry: null, lic: null });
});
