import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poDelivery, iso } from '../src/domain/shop';
import { clean } from '../src/utils/voice/clean';
import type { Product, PO } from '../src/domain/types';

const P = (id: string, cs = 12): Product => ({ id, sku: '', company: '', brand: id, category: 'Beer', name: id, size_name: null, volume_ml: null, type: null, packing: 'Bottle', case_sizes: [cs] });
const cat = new Map([['kf', P('kf', 12)], ['rs', P('rs', 48)]]);

test('PO delivery: ordered bottles + free goods (same product and other product, case and bottles)', () => {
  const po = {
    id: 'po1', no: 7,
    lines: [{ product_id: 'kf', cases: 2, case_size: 12, loose: 3 }, { product_id: 'rs', cases: 1, case_size: 48, loose: 0 }],
    snapshot: { lines: [
      { product: { id: 'kf' }, chosen: { free: { qty: 6, unit: 'UNIT', product_id: 'same' } } },
      { product: { id: 'rs' }, chosen: { free: { qty: 1, unit: 'CASE', product_id: 'kf' } } },
      { product: { id: 'rs' }, chosen: { free: { qty: 5, unit: 'UNIT', product_id: 'gone' } } }, // unknown product: skipped
      { product: { id: 'kf' }, chosen: null },
    ] },
  } as unknown as PO;
  const rows = poDelivery(po, '2026-12-30', id => cat.get(id));
  assert.deepEqual(rows.map(r => [r.product_id, r.units, r.note ?? '']), [['kf', 27, ''], ['rs', 48, ''], ['kf', 6, 'free'], ['kf', 12, 'free']]);
  assert.ok(rows.every(r => r.po_id === 'po1' && r.kind === 'buy' && r.date === '2026-12-30'));
});

test('iso() gives the Indian date when the server runs with TZ=Asia/Kolkata', () => {
  const was = process.env.TZ;
  process.env.TZ = 'Asia/Kolkata';
  try {
    assert.equal(iso(new Date('2026-12-30T20:00:00Z')), '2026-12-31'); // 01:30 IST next day
    assert.equal(iso(new Date('2026-12-30T18:29:00Z')), '2026-12-30'); // 23:59 IST
  } finally { process.env.TZ = was; }
});

test('captions keep Hindi / Marathi (Devanagari), drop tags and other scripts', () => {
  assert.equal(clean('PO 10 की PDF खुल गई।'), 'PO 10 की PDF खुल गई।');
  assert.equal(clean('माल आला आहे, ₹5,000 बाकी'), 'माल आला आहे, ₹5,000 बाकी');
  assert.equal(clean('<noise> Theek hai <think>x</think> 你好 ji'), 'Theek hai ji');
});
