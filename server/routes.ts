import express from 'express';
import { products, prices, shops, suppliers, schemes, pos, settings, targetCounts, priceId, ctxFor, profile } from './data.js';
import { mergeProfile } from '../src/domain/profile.js';
import { betaProfile, setBetaProfile } from './auth.js';
import { evaluateLine, fetchSchemes, validatePO, lineCost } from '../src/domain/engine.js';
import { toPaise } from '../src/domain/money.js';
import { buildScheme, type SchemeDraft } from '../src/domain/draft.js';
import type { Scheme, PO, POLine, Product } from '../src/domain/types.js';

export const routes = express.Router();
const bad = (res: express.Response, error: string | string[], code = 400) =>
  res.status(code).json({ error: Array.isArray(error) ? error.join('; ') : error, errors: Array.isArray(error) ? error : [error] });

// ---------- owner profile, language, orb look ----------
routes.get('/profile', (req, res) => { const p = betaProfile(req) ?? profile.get(); res.json({ ...p, orb: { ...p.orb } }); });
routes.patch('/profile', (req, res) => {
  const beta = betaProfile(req); // beta preview: its own copy, the real shop stays as it is
  if (beta) { const p = mergeProfile(beta, req.body); setBetaProfile(req, p); return res.json(p); }
  res.json(profile.set(mergeProfile(profile.get(), req.body)));
});

// ---------- catalogue ----------
// Staff logins get no prices (costs) and only supplier names (no phones); sale values are worked out for the owner.
const isStaffReq = (req: express.Request) => (req as any).user?.role === 'Staff';
routes.get('/catalog', (req, res) => res.json({
  products: products.all(), prices: isStaffReq(req) ? [] : prices.all(), shops: shops.all(),
  suppliers: isStaffReq(req) ? suppliers.all().map(s => ({ id: s.id, name: s.name })) : suppliers.all(),
  settings: settings.get(), targets: Object.fromEntries(Object.entries(targetCounts.get()).map(([k, v]) => [k, v.total])),
}));

function cleanProduct(b: any): Omit<Product, 'id'> | string {
  if (!b.brand || !b.category || !b.name || !b.packing) return 'brand, category, name and packing are required';
  const case_sizes = (Array.isArray(b.case_sizes) ? b.case_sizes : String(b.case_sizes ?? '').split(','))
    .map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0);
  if (!case_sizes.length) return 'at least one case size';
  return { sku: String(b.sku ?? ''), company: String(b.company ?? ''), brand: String(b.brand), category: String(b.category), name: String(b.name),
    size_name: b.size_name || null, volume_ml: b.volume_ml ? Number(b.volume_ml) : null, type: b.type || null,
    packing: b.packing === 'Can' ? 'Can' : 'Bottle', case_sizes };
}
routes.post('/products', (req, res) => { const p = cleanProduct(req.body); typeof p === 'string' ? bad(res, p) : res.json(products.insert(p)); });
routes.put('/products/:id', (req, res) => { const p = cleanProduct(req.body); typeof p === 'string' ? bad(res, p) : res.json(products.update(req.params.id, p)); });
routes.post('/products/delete-many', (req, res) => {
  const ids = new Set<string>(Array.isArray(req.body?.ids) ? req.body.ids.map(String) : []);
  const all = products.all();
  const removed = all.map((p, at) => ({ at, row: p })).filter(x => ids.has(x.row.id));
  products.replace(all.filter(p => !ids.has(p.id)));
  res.json({ removed });
});
routes.post('/products/restore-many', (req, res) => {
  const back: { at: number; row: { id: string } }[] = Array.isArray(req.body?.removed) ? req.body.removed : [];
  const rows = products.all().filter(p => !back.some(b => b.row?.id === p.id));
  for (const b of [...back].sort((x, y) => x.at - y.at)) if (b.row?.id) rows.splice(Math.min(b.at, rows.length), 0, b.row as never);
  products.replace(rows);
  res.json({ ok: true, count: back.length });
});
routes.delete('/products/:id', (req, res) => { products.remove(req.params.id); res.json({ ok: true }); });

routes.put('/prices', (req, res) => {
  const { product_id, supplier_id, case_size } = req.body ?? {};
  if (!product_id || !supplier_id || !case_size) return bad(res, 'product_id, supplier_id, case_size required');
  const money = (v: unknown) => (v === '' || v == null ? null : Math.round(Number(v)));
  const row = { id: priceId(req.body), product_id, supplier_id, case_size: Number(case_size),
    bottle_paise: money(req.body.bottle_paise), case_paise: money(req.body.case_paise) };
  res.json(prices.get(row.id) ? prices.update(row.id, row) : prices.insert(row));
});

/** WhatsApp needs digits with country code: 10-digit Indian numbers get 91. */
const cleanPhone = (v: unknown) => { const d = String(v ?? '').replace(/\D/g, '').replace(/^0+/, ''); return d.length === 10 ? `91${d}` : d; };

// Undo: put back a row exactly as it was (same id, so prices and schemes that point to it keep working).
const RESTORE = { products, schemes, suppliers, shops, prices } as const;
routes.post('/restore/:col', (req, res) => {
  const col = RESTORE[req.params.col as keyof typeof RESTORE] as unknown as { get(id: string): unknown; insert(v: object): unknown; update(id: string, v: object): unknown };
  const row = req.body;
  if (!col || !row?.id) return bad(res, 'collection and row with id required');
  res.json(col.get(row.id) ? col.update(row.id, row) : col.insert(row));
});

for (const [path, col] of [['shops', shops], ['suppliers', suppliers]] as const) {
  routes.post(`/${path}`, (req, res) => (req.body?.name ? res.json(col.insert({ name: String(req.body.name).trim(), ...(req.body.phone ? { phone: cleanPhone(req.body.phone) } : {}) })) : bad(res, 'name required')));
  routes.patch(`/${path}/:id`, (req, res) => {
    if (!col.get(req.params.id)) return bad(res, 'not found', 404);
    const patch: { name?: string; phone?: string } = {};
    if (req.body?.name) patch.name = String(req.body.name).trim();
    if (req.body?.phone !== undefined) patch.phone = cleanPhone(req.body.phone);
    res.json(col.update(req.params.id, patch));
  });
  routes.delete(`/${path}/:id`, (req, res) => { col.remove(req.params.id); res.json({ ok: true }); });
}

// ---------- schemes ----------
routes.get('/schemes', (_req, res) => res.json(schemes.all()));

const catalog = () => ({ products: products.all(), prices: prices.all(), shops: shops.all(), suppliers: suppliers.all() });

// Body: { draft, status: 'draft' | 'active', documents? }. The server rebuilds and re-checks the draft itself.
routes.post('/schemes', (req, res) => {
  const { draft, status, documents } = req.body ?? {};
  if (!draft) return bad(res, 'draft required');
  const { scheme, blockers } = buildScheme(draft as SchemeDraft, catalog());
  if (!scheme.name) return bad(res, 'name required'); // auto-named from product + offer when not given
  if (status === 'active' && blockers.length) return bad(res, blockers.map(b => `Cannot activate: ${b}`));
  res.json(schemes.insert({ ...scheme, status: status === 'active' ? 'active' : 'draft', documents: documents ?? [],
    draft, created_at: new Date().toISOString() } as unknown as Scheme));
});
routes.patch('/schemes/:id', (req, res) => {
  const cur = schemes.get(req.params.id) as Scheme & { draft?: SchemeDraft };
  if (!cur) return bad(res, 'not found', 404);
  const b = req.body ?? {};
  const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const patch: Record<string, unknown> = {};
  if (b.start_date !== undefined) { if (!date(b.start_date)) return bad(res, 'start_date must be YYYY-MM-DD'); patch.start_date = b.start_date; }
  if (b.end_date !== undefined) { if (!date(b.end_date)) return bad(res, 'end_date must be YYYY-MM-DD'); patch.end_date = b.end_date; }
  if (typeof b.given_by === 'string' && b.given_by.trim()) patch.given_by = b.given_by.trim();
  if (b.given_by_kind === 'company' || b.given_by_kind === 'supplier') patch.given_by_kind = b.given_by_kind;
  const start = (patch.start_date ?? cur.start_date) as string, end = (patch.end_date ?? cur.end_date) as string;
  if (start > end) return bad(res, 'start_date is after end_date');
  const draft = cur.draft ? { ...cur.draft, ...patch } : undefined;
  if (b.status === 'active') {
    const { blockers } = draft ? buildScheme(draft, catalog()) : { blockers: [] };
    if (blockers.length) return bad(res, blockers.map(x => `Cannot activate: ${x}`));
  }
  if (b.status !== undefined) patch.status = b.status === 'active' ? 'active' : 'draft';
  res.json(schemes.update(cur.id, { ...patch, ...(draft ? { draft } : {}) } as Partial<Scheme>));
});
routes.delete('/schemes/:id', (req, res) => { schemes.remove(req.params.id); res.json({ ok: true }); });

// ---------- purchase orders ----------
function cleanPO(b: any): Omit<PO, 'id'> | string {
  if (!b?.shop_id || !b?.supplier_id || !b?.po_date) return 'shop, supplier and date are required';
  if (!Array.isArray(b.lines) || !b.lines.length) return 'add at least one product';
  const lines: POLine[] = b.lines.map((l: any, i: number) => ({
    key: String(l.key ?? i + 1), product_id: String(l.product_id), case_size: Number(l.case_size),
    cases: Number(l.cases) || 0, loose: Number(l.loose) || 0, chosen_scheme_id: l.chosen_scheme_id || null,
  }));
  return { shop_id: b.shop_id, supplier_id: b.supplier_id, po_date: b.po_date, lines };
}

/** Server-side truth: recompute everything and keep a copy of terms, prices and result. */
function snapshot(po: Omit<PO, 'id'>) {
  const ctx = ctxFor(po);
  const all = schemes.all();
  return {
    at: new Date().toISOString(),
    lines: po.lines.map(l => {
      const res = evaluateLine(all, l, ctx);
      const chosen = res.evals.find(e => e.scheme.id === l.chosen_scheme_id);
      return {
        key: l.key,
        product: products.get(l.product_id),
        price: ctx.price(l.product_id, l.case_size),
        cost_paise: (() => { const c = lineCost(l, ctx.price(l.product_id, l.case_size)); return c ? toPaise(c) : null; })(),
        recommended: res.recommended, tie: res.tie,
        chosen: chosen ? { scheme: chosen.scheme, free: chosen.free, benefit_paise: chosen.benefit ? toPaise(chosen.benefit) : null, calc: chosen.calc } : null,
      };
    }),
  };
}

/** Every PO gets a permanent number (oldest = 1). Older POs without one are numbered once, in order. */
function numberPOs() {
  const all = pos.all();
  if (all.every(p => p.no)) return all;
  let next = Math.max(0, ...all.map(p => p.no ?? 0));
  pos.replace(all.map(p => (p.no ? p : { ...p, no: ++next })));
  return pos.all();
}

// Staff see POs only to mark a delivery received: no costs or scheme money (snapshot).
routes.get('/pos', (req, res) => res.json([...numberPOs()].reverse().map(po => (isStaffReq(req) ? { ...po, snapshot: undefined } : po))));

routes.post('/pos', (req, res) => {
  const po = cleanPO(req.body);
  if (typeof po === 'string') return bad(res, po);
  const errors = validatePO(schemes.all(), ctxFor(po));
  if (errors.length) return bad(res, errors);
  const now = new Date().toISOString();
  const no = Math.max(0, ...numberPOs().map(p => p.no ?? 0)) + 1;
  const saved = pos.insert({ ...po, no, created_at: now, snapshot: snapshot(po) });

  // Targets: count as soon as the order is created (all shops share one total).
  const counts = { ...targetCounts.get() };
  for (const l of po.lines) {
    for (const s of fetchSchemes(schemes.all(), l, po)) {
      if (s.kind !== 'TARGET') continue;
      const qty = s.unit === 'UNIT' ? l.cases * l.case_size + l.loose : l.cases;
      const c = counts[s.id] ?? { total: 0, by_po: {} };
      c.by_po[saved.id] = (c.by_po[saved.id] ?? 0) + qty;
      c.total += qty;
      counts[s.id] = c;
    }
  }
  targetCounts.set(counts);
  res.json(saved);
});

routes.put('/pos/:id', (req, res) => {
  const cur = pos.get(req.params.id);
  if (!cur) return bad(res, 'not found', 404);
  const po = cleanPO(req.body);
  if (typeof po === 'string') return bad(res, po);
  // A chosen scheme that no longer qualifies is never swapped silently: 409, employee chooses again.
  const errors = validatePO(schemes.all(), ctxFor(po));
  if (errors.length) return bad(res, errors, 409);
  // Target counts are not changed: the quantity first counted stays.
  res.json(pos.update(cur.id, { ...po, updated_at: new Date().toISOString(), snapshot: snapshot(po) }));
});

routes.delete('/pos/:id', (req, res) => {
  // A deleted order no longer counts towards targets.
  const id = req.params.id;
  const counts = { ...targetCounts.get() };
  for (const c of Object.values(counts)) if (c.by_po[id] != null) { c.total -= c.by_po[id]; delete c.by_po[id]; }
  targetCounts.set(counts);
  pos.remove(id);
  res.json({ ok: true });
});
