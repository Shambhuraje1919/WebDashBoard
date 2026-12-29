// Shop book API: stock moves, udhaar book, scheme money received, shop info (license, dry days).
import express from 'express';
import { collection, kv } from './store.js';
import { pos, products, suppliers } from './data.js';
import { waSendText } from './whatsapp.js';
import type { Move, KhataEntry, ClaimPay, ShopInfo, Owed } from '../src/domain/shop.js';

export const moves = collection<Move>('moves');
export const khata = collection<KhataEntry>('khata');
export const claims = collection<ClaimPay>('claims');
export const shopInfo = kv<ShopInfo>('shop_info', { dry_days: [] });

const bad = (res: express.Response, error: string, code = 400) => res.status(code).json({ error });
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const id8 = () => crypto.randomUUID().slice(0, 8);
const now = () => new Date().toISOString();

/** Scheme benefits earned on saved POs, from each PO's saved copy (never recalculated). */
function owedList(): Owed[] {
  const out: Owed[] = [];
  for (const po of pos.all()) {
    const snap = po.snapshot as { lines?: { chosen?: { scheme: { name: string; kind: string; levels?: { benefit_text: string }[] }; free: Owed['free'] | null; benefit_paise: number | null } | null }[] } | undefined;
    for (const l of snap?.lines ?? []) {
      const c = l.chosen;
      if (!c) continue;
      if (c.scheme.kind === 'TARGET') continue; // target benefit is only text, claimed once at the end
      if (!c.benefit_paise && !c.free?.qty) continue;
      out.push({ supplier_id: po.supplier_id, po_id: po.id, po_no: po.no, po_date: po.po_date, scheme: c.scheme.name,
        amount_paise: c.benefit_paise ?? null, ...(c.free?.qty ? { free: c.free } : {}) });
    }
  }
  return out;
}

export function shopRoutes() {
  const r = express.Router();

  r.get('/', (_req, res) => res.json({
    moves: moves.all(), khata: khata.all(), claims: claims.all(), info: shopInfo.get(), owed: owedList(),
    received: [...new Set(moves.all().filter(m => m.po_id).map(m => m.po_id!))],
  }));

  // Stock moves (sales, counts, opening stock). Many in one write.
  r.post('/moves', (req, res) => {
    const rows: Move[] = [];
    for (const m of Array.isArray(req.body?.rows) ? req.body.rows : []) {
      if (!products.get(m.product_id) || !Number.isFinite(Number(m.units)) || !isDate(m.date)) return bad(res, 'product_id, units, date needed');
      if (!['open', 'buy', 'sale', 'count'].includes(m.kind)) return bad(res, 'kind');
      rows.push({ id: m.id ?? id8(), date: m.date, product_id: m.product_id, units: Math.round(Number(m.units)), kind: m.kind,
        ...(m.expected != null ? { expected: Number(m.expected) } : {}), ...(m.po_id ? { po_id: m.po_id } : {}), ...(m.note ? { note: String(m.note) } : {}), at: m.at ?? now() });
    }
    if (!rows.length) return bad(res, 'no rows');
    moves.replace([...moves.all(), ...rows]);
    res.json({ rows });
  });
  r.post('/moves/delete', (req, res) => {
    const ids = new Set((req.body?.ids ?? []).map(String));
    moves.replace(moves.all().filter(m => !ids.has(m.id)));
    res.json({ ok: true });
  });

  // "Maal aa gaya": a PO's bottles (and free goods) go into stock once.
  r.post('/receive-po/:id', (req, res) => {
    const po = pos.get(req.params.id);
    if (!po) return bad(res, 'PO nahi mila', 404);
    if (moves.all().some(m => m.po_id === po.id)) return bad(res, `PO ${po.no} ka maal pehle hi stock mein hai`, 409);
    const date = isDate(req.body?.date) ? req.body.date : new Date().toISOString().slice(0, 10);
    const rows: Move[] = po.lines.filter(l => l.product_id).map(l => ({ id: id8(), date, product_id: l.product_id, units: l.cases * l.case_size + l.loose, kind: 'buy', po_id: po.id, at: now() }));
    const snap = po.snapshot as { lines?: { chosen?: { free?: { qty: number; unit: string; product_id: string } | null } | null; product?: { id: string; case_sizes: number[] } }[] } | undefined;
    for (const l of snap?.lines ?? []) {
      const f = l.chosen?.free;
      if (!f?.qty) continue;
      const pid = f.product_id === 'same' ? l.product?.id : f.product_id;
      if (!pid || !products.get(pid)) continue;
      const cs = products.get(pid)!.case_sizes[0] ?? 12;
      rows.push({ id: id8(), date, product_id: pid, units: f.unit === 'CASE' ? f.qty * cs : f.qty, kind: 'buy', po_id: po.id, note: 'free', at: now() });
    }
    moves.replace([...moves.all(), ...rows]);
    res.json({ rows });
  });

  // Udhaar book
  r.post('/khata', (req, res) => {
    const b = req.body ?? {};
    const amount = Math.round(Number(b.amount_paise));
    if (!String(b.name ?? '').trim() || !(amount > 0) || !['give', 'got'].includes(b.kind)) return bad(res, 'name, amount, kind needed');
    const phone = String(b.phone ?? '').replace(/\D/g, '').replace(/^0+/, '');
    res.json(khata.insert({ ...(b.id ? { id: b.id } : {}), name: String(b.name).trim(), date: isDate(b.date) ? b.date : new Date().toISOString().slice(0, 10),
      amount_paise: amount, kind: b.kind, ...(phone ? { phone: phone.length === 10 ? `91${phone}` : phone } : {}), ...(b.note ? { note: String(b.note) } : {}) }));
  });
  r.post('/khata/phone', (req, res) => {
    const name = String(req.body?.name ?? '').trim().toLowerCase(), d = String(req.body?.phone ?? '').replace(/\D/g, '');
    if (!name || !/^[6-9]\d{9}$/.test(d)) return bad(res, 'name and 10-digit phone needed');
    const rows = khata.all().filter(e => e.name.trim().toLowerCase() === name);
    if (!rows.length) return bad(res, 'not found', 404);
    const before = rows.map(e => ({ id: e.id, phone: e.phone ?? '' }));
    for (const e of rows) khata.update(e.id, { phone: `91${d}` });
    res.json({ before });
  });
  r.delete('/khata/:id', (req, res) => { khata.remove(req.params.id); res.json({ ok: true }); });

  // Scheme money received from a supplier
  r.post('/claims', (req, res) => {
    const b = req.body ?? {};
    const amount = Math.round(Number(b.amount_paise));
    if (!suppliers.get(b.supplier_id) || !(amount > 0)) return bad(res, 'supplier and amount needed');
    res.json(claims.insert({ ...(b.id ? { id: b.id } : {}), supplier_id: b.supplier_id, amount_paise: amount, date: isDate(b.date) ? b.date : new Date().toISOString().slice(0, 10), ...(b.note ? { note: String(b.note) } : {}) }));
  });
  r.delete('/claims/:id', (req, res) => { claims.remove(req.params.id); res.json({ ok: true }); });

  // License and dry days
  r.patch('/info', (req, res) => {
    const b = req.body ?? {}, cur = shopInfo.get();
    const next: ShopInfo = { ...cur };
    if (b.license_no !== undefined) next.license_no = String(b.license_no);
    if (b.license_expiry !== undefined) { if (b.license_expiry && !isDate(b.license_expiry)) return bad(res, 'date YYYY-MM-DD'); next.license_expiry = b.license_expiry || undefined; }
    if (Array.isArray(b.dry_days)) next.dry_days = [...new Set<string>(b.dry_days.filter(isDate))].sort();
    shopInfo.set(next);
    res.json(next);
  });

  // WhatsApp a payment reminder to someone in the udhaar book.
  r.post('/remind', async (req, res) => {
    const phone = String(req.body?.phone ?? ''), text = String(req.body?.text ?? '').slice(0, 1000);
    if (!/^\d{11,13}$/.test(phone) || !text) return bad(res, 'phone and text needed');
    try { await waSendText(phone, text); res.json({ ok: true }); }
    catch (e) { bad(res, (e as Error).message, 502); }
  });

  return r;
}
