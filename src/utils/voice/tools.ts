import { useStore, newLine, emptyPO, type CatalogData, type PODraft } from '../store';
import { buildScheme, nextAsk, matchProducts, whichProduct, type ProductDesc } from '../../domain/draft';
import { evaluateLine, validatePO } from '../../domain/engine';
import { inr, toPaise } from '../../domain/money';
import { api, refreshData } from '../api';
import { poCtx, readyLines } from '../po';
import type { Product, Scheme, Packing } from '../../domain/types';

// Every tool answers with `say`: the exact short line the model speaks. Keeps talk minimal and fast.
type Result = Record<string, unknown> & { say?: string | null };

const EMPTY = { products: [], prices: [], shops: [], suppliers: [] };
const norm = (s?: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const rupees = (paise: number) => `${inr(paise).replace('₹', '')} rupaye`;
const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const short = (p: Product) => `${p.brand}${p.size_name ? ` ${p.size_name}` : p.volume_ml ? ` ${p.volume_ml}` : ''}${p.packing === 'Can' ? ' can' : ''}`;
const findNamed = <T extends { name: string }>(list: T[], name: string) => {
  const hit = pickNamed(list, name);
  return hit.length === 1 ? hit[0] : undefined;
};
/** Exact name, else every partial match: several matches means ask, never pick one silently. */
function pickNamed<T extends { name: string }>(list: T[], name: string): T[] {
  const exact = list.filter(x => norm(x.name) === norm(name));
  if (exact.length) return exact;
  return list.filter(x => norm(x.name).includes(norm(name)) || norm(name).includes(norm(x.name)));
}
/** "Kis shop ke liye: Demo Shop A ya Demo Shop B?" — options spoken when there are few. */
const choose = (q: string, list: { name: string }[]) =>
  list.length && list.length <= 3 ? `${q}: ${list.map(x => x.name).join(' ya ')}?` : `${q}?`;
const ALL = new Set(['all', 'sab', 'sabhi', 'sabke', 'every']);
const sentence = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
let lastPOSave = 0;
const cat = () => useStore.getState().catalog ?? ({ ...EMPTY, settings: undefined, targets: {} } as unknown as CatalogData);

// ---------- schemes: create ----------
/** What still blocks saving/activation, computed locally (no network) so tool replies are instant. */
export function missing() {
  const st = useStore.getState();
  return buildScheme(st.draft, st.catalog ?? EMPTY).blockers;
}
function schemeStatus() {
  const st = useStore.getState();
  const miss = missing();
  return { missing: miss, say: miss.length ? nextAsk(miss, st.draft, st.catalog ?? EMPTY) : 'Save karun?' };
}

// ---------- schemes: ask / change ----------
function matchSchemes(q: string): Scheme[] {
  const c = cat();
  const words = (q ?? '').toLowerCase().split(/\s+/).map(norm).filter(w => w && !['scheme', 'wala', 'ka', 'ki', 'pe', 'offer'].includes(w));
  return useStore.getState().schemes.filter(s => {
    const hay = norm(s.name + ' ' + s.given_by + ' ' + s.product_ids.map(id => c.products.find(p => p.id === id)?.name ?? '').join(' '));
    return words.every(w => hay.includes(w));
  });
}
function describe(s: Scheme) {
  let t = `${s.name}, ${day(s.end_date)} tak`;
  if (s.status !== 'active') t += ' (band hai)';
  if (s.kind === 'TARGET') {
    const top = Math.max(...s.levels.map(l => l.target));
    t += `, ${cat().targets[s.id] ?? 0} / ${top} ho gaya`;
  }
  return t;
}
function findSchemes(a: { query?: string }): Result {
  useStore.getState().go('schemes');
  const today = new Date().toISOString().slice(0, 10);
  const list = matchSchemes(a.query ?? '').filter(s => s.end_date >= today);
  if (!list.length) return { found: 0, say: a.query ? `${a.query} pe koi scheme nahi chal raha.` : 'Abhi koi scheme nahi chal raha.' };
  return { found: list.length, say: `${list.length} scheme: ${list.slice(0, 3).map(describe).join('; ')}${list.length > 3 ? `; aur ${list.length - 3}` : ''}.` };
}
async function changeScheme(a: { query?: string; action?: 'pause' | 'activate' | 'delete'; start_date?: string; end_date?: string; confirm?: boolean }): Promise<Result> {
  useStore.getState().go('schemes');
  const list = matchSchemes(a.query ?? '');
  if (!list.length) return { ok: false, say: 'Wo scheme nahi mila, naam ya product boliye?' };
  if (list.length > 1) return { ok: false, say: `Kaunsa: ${list.slice(0, 3).map(s => s.name).join(', ')}?` };
  const s = list[0];
  try {
    if (a.action === 'delete') {
      if (!a.confirm) return { ok: false, say: `Pakka delete karun: ${s.name}?` };
      await api.removeScheme(s.id);
      await refreshData();
      return { ok: true, say: `${s.name} delete ho gaya.` };
    }
    const patch: { status?: 'draft' | 'active'; start_date?: string; end_date?: string } = {};
    if (a.start_date) patch.start_date = a.start_date;
    if (a.end_date) patch.end_date = a.end_date;
    if (a.action === 'pause') patch.status = 'draft';
    if (a.action === 'activate') patch.status = 'active';
    if (!Object.keys(patch).length) return { ok: false, say: `${s.name} mein kya badalna hai?` };
    await api.patchScheme(s.id, patch);
    await refreshData();
    const what = [patch.start_date && `${day(patch.start_date)} se`, patch.end_date && `${day(patch.end_date)} tak`,
      patch.status === 'draft' && 'band kiya', patch.status === 'active' && 'chalu kiya'].filter(Boolean).join(', ');
    return { ok: true, say: `Ho gaya: ${s.name}, ${what}.` };
  } catch (e) {
    return { ok: false, say: `Nahi ho paya: ${(e as Error).message}` };
  }
}

// ---------- purchase order ----------
const said = { supplier: false, shop: false }; // a new voice PO asks these once instead of using the page default

interface POLineIn { product?: ProductDesc; cases?: number; loose?: number; scheme?: string }
function updatePO(a: { supplier?: string; shop?: string; date?: string; lines?: POLineIn[]; remove?: ProductDesc[] }): Result {
  const st = useStore.getState();
  const c = cat();
  st.go('po');
  const asks: string[] = [];
  const patch: Partial<PODraft> = {};
  if (!st.po.lines.some(l => l.product_id)) { said.supplier = false; said.shop = false; }

  if (a.supplier) {
    const m = ALL.has(norm(a.supplier)) ? [] : pickNamed(c.suppliers, a.supplier);
    if (m.length === 1) { patch.supplier = m[0].id; said.supplier = true; }
    else if (m.length > 1) asks.push(choose('Kaunsa supplier', m));
    else if (ALL.has(norm(a.supplier))) asks.push(choose('PO ek supplier ka hota hai. Kaunsa', c.suppliers));
    else asks.push(choose(`${a.supplier} list mein nahi hai. Kaunsa supplier`, c.suppliers));
  }
  if (a.shop) {
    const m = ALL.has(norm(a.shop)) ? [] : pickNamed(c.shops, a.shop);
    if (m.length === 1) { patch.shop = m[0].id; said.shop = true; }
    else if (m.length > 1) asks.push(choose('Kaunsi shop', m));
    else if (ALL.has(norm(a.shop))) asks.push(choose('PO ek shop ka hota hai. Kaunsi', c.shops));
    else asks.push(choose(`${a.shop} list mein nahi hai. Kaunsi shop`, c.shops));
  }
  if (a.date) patch.date = a.date;

  let lines = st.po.lines.filter(l => l.product_id).map(l => ({ ...l }));
  const texts = { ...st.po.texts };
  for (const r of a.remove ?? []) {
    const m = matchProducts(r, c.products);
    lines = lines.filter(l => !m.some(p => p.id === l.product_id));
  }
  const touched = new Map<string, string | undefined>(); // line key -> scheme asked for
  for (const x of a.lines ?? []) {
    const m = matchProducts(x.product ?? {}, c.products);
    const onPO = m.filter(p => lines.some(l => l.product_id === p.id));
    const pick = onPO.length === 1 ? onPO : m;
    if (pick.length !== 1) { asks.push(pick.length ? whichProduct(pick) : `${x.product?.brand ?? 'Ye product'} list mein nahi mila.`); continue; }
    const p = pick[0];
    let l = lines.find(y => y.product_id === p.id);
    if (!l) { l = { ...newLine(), product_id: p.id, case_size: p.case_sizes[0] ?? 0 }; lines.push(l); texts[l.key] = p.name; }
    if (x.cases != null) l.cases = Math.max(0, Math.floor(Number(x.cases) || 0));
    if (x.loose != null) l.loose = Math.max(0, Math.floor(Number(x.loose) || 0));
    touched.set(l.key, x.scheme);
  }
  patch.lines = lines.length ? lines : [newLine()];
  patch.texts = texts;
  st.setPO(patch);

  // Recommend and pick the best scheme per changed line (the owner can name another).
  const po = useStore.getState().po;
  const ctx = poCtx(c, po);
  const parts: string[] = [];
  const chosen: Record<string, string | null> = {};
  for (const l of readyLines(po)) {
    if (!touched.has(l.key) || l.cases + l.loose === 0) continue;
    const p = c.products.find(x => x.id === l.product_id)!;
    const res = evaluateLine(st.schemes, l, ctx);
    const can = res.evals.filter(e => ['recommended', 'qualifies', 'tie'].includes(e.status));
    const want = touched.get(l.key);
    let pickId: string | null = null;
    if (want) {
      const w = can.find(e => norm(e.scheme.name).includes(norm(want)));
      if (w) pickId = w.scheme.id; else parts.push(`${short(p)} pe ${want} nahi lagta`);
    } else if (res.recommended) pickId = res.recommended;
    else if (res.tie.length > 1) parts.push(`${short(p)}: ${res.evals.filter(e => res.tie.includes(e.scheme.id)).map(e => e.scheme.name).join(' ya ')}, dono barabar, kaunsa?`);
    chosen[l.key] = pickId;
    const e = res.evals.find(x => x.scheme.id === pickId);
    if (e) parts.push(`${short(p)} pe ${e.scheme.name} lagaya${e.benefit ? `, ${rupees(toPaise(e.benefit))} bachat` : ''}`);
    else if (!want && res.tie.length < 2) {
      const near = res.nearest ? res.evals.find(x => x.scheme.id === res.nearest) : null;
      parts.push(near?.more?.qty ? `${short(p)}: ${near.more.qty} ${near.more.unit} aur lo to ${near.scheme.name} milega, add karun?`
        : `${short(p)} pe koi scheme nahi`);
    }
  }
  if (Object.keys(chosen).length) st.setPO(p => ({ lines: p.lines.map(l => (l.key in chosen ? { ...l, chosen_scheme_id: chosen[l.key] } : l)) }));

  const now = useStore.getState().po;
  const hasLines = readyLines(now).some(l => l.cases + l.loose > 0);
  if (!asks.length && hasLines) {
    if (!said.supplier && c.suppliers.length > 1) asks.push(choose('Kis supplier se', c.suppliers));
    else if (!said.shop && c.shops.length > 1) asks.push(choose('Kis shop ke liye', c.shops));
  }
  const tail = asks[0] ?? (hasLines ? 'Aur kuch?' : 'Kaunsa product, kitne case?');
  return { ok: true, say: [...parts.map(sentence), tail].join(' ') };
}

async function savePO(): Promise<Result> {
  const st = useStore.getState();
  const c = cat();
  const po = st.po;
  const ready = readyLines(po).filter(l => l.cases + l.loose > 0);
  if (!ready.length) return { ok: false, say: Date.now() - lastPOSave < 20_000 ? 'PO save ho chuka hai.' : 'PO mein koi product nahi hai.' };
  const ctx = poCtx(c, { ...po, lines: ready });
  const errs = validatePO(st.schemes, ctx);
  if (errs.length) return { ok: false, errors: errs, say: errs[0] };
  try {
    await api.savePO({ shop_id: po.shop, supplier_id: po.supplier, po_date: po.date, lines: ready }, po.editing ?? undefined);
    let total = 0;
    const noPrice: string[] = [];
    for (const l of ready) {
      const cost = evaluateLine(st.schemes, l, ctx).normal_cost;
      if (cost) total += toPaise(cost);
      else noPrice.push(short(c.products.find(p => p.id === l.product_id)!));
    }
    st.setPO({ ...emptyPO(), shop: po.shop, supplier: po.supplier });
    st.bumpPOSaved();
    said.supplier = said.shop = false;
    lastPOSave = Date.now();
    refreshData().catch(() => {});
    const warn = noPrice.length ? ` ${noPrice.join(', ')} ka rate catalog mein nahi hai.` : '';
    return { ok: true, say: `PO save ho gaya${total ? `, total ${rupees(total)}` : ''}.${warn}` };
  } catch (e) {
    return { ok: false, say: `Save nahi hua: ${(e as Error).message}` };
  }
}

// ---------- catalogue ----------
interface CatalogIn {
  action?: 'set_price' | 'add_supplier' | 'add_shop' | 'add_product';
  product?: ProductDesc; supplier?: string; case_price?: number; bottle_price?: number; case_size?: number;
  name?: string; company?: string; brand?: string; category?: string; size_name?: string; volume_ml?: number; packing?: Packing; case_sizes?: number[];
}
async function updateCatalog(a: CatalogIn): Promise<Result> {
  const st = useStore.getState();
  const c = cat();
  st.go('catalog');
  try {
    if (a.action === 'add_supplier' || a.action === 'add_shop') {
      const kind = a.action === 'add_supplier' ? 'suppliers' : 'shops';
      if (!a.name) return { ok: false, say: 'Naam boliye?' };
      if (findNamed(kind === 'suppliers' ? c.suppliers : c.shops, a.name)?.name.toLowerCase() === a.name.toLowerCase()) return { ok: true, say: `${a.name} pehle se hai.` };
      await api.addNamed(kind, a.name.trim());
      await refreshData();
      return { ok: true, say: `${a.name} add ho gaya.` };
    }
    if (a.action === 'set_price') {
      const m = matchProducts(a.product ?? {}, c.products);
      if (m.length !== 1) return { ok: false, say: m.length ? whichProduct(m) : 'Ye product list mein nahi mila.' };
      const p = m[0];
      let supplier_id = 'central';
      if (a.supplier && !['all', 'sab', 'sabhi'].includes(norm(a.supplier))) {
        const s = findNamed(c.suppliers, a.supplier);
        if (!s) return { ok: false, say: `${a.supplier} supplier list mein nahi hai, kaunsa supplier?` };
        supplier_id = s.id;
      }
      if (a.case_price == null && a.bottle_price == null) return { ok: false, say: 'Case ka rate kitna?' };
      const case_size = Number(a.case_size) || p.case_sizes[0];
      const cur = c.prices.find(x => x.product_id === p.id && x.supplier_id === supplier_id && x.case_size === case_size);
      await api.savePrice({ product_id: p.id, supplier_id, case_size,
        case_paise: a.case_price != null ? Math.round(Number(a.case_price) * 100) : cur?.case_paise ?? null,
        bottle_paise: a.bottle_price != null ? Math.round(Number(a.bottle_price) * 100) : cur?.bottle_paise ?? null });
      await refreshData();
      const who = supplier_id === 'central' ? 'sab suppliers ke liye' : `${c.suppliers.find(s => s.id === supplier_id)?.name} ke liye`;
      const what = [a.case_price != null && `case ${a.case_price}`, a.bottle_price != null && `bottle ${a.bottle_price}`].filter(Boolean).join(', ');
      return { ok: true, say: `${short(p)} ka rate set: ${what}, ${who}.` };
    }
    if (a.action === 'add_product') {
      const need = [!a.brand && 'brand', !a.category && 'category', !a.volume_ml && 'ml', !a.case_sizes?.length && 'case mein kitni bottle'].filter(Boolean);
      if (need.length) return { ok: false, say: `${need.join(', ')} boliye?` };
      const packing: Packing = a.packing === 'Can' ? 'Can' : 'Bottle';
      const name = `${a.brand}${a.size_name ? ` ${a.size_name}` : ''} ${a.volume_ml} ml${a.category === 'Beer' || packing === 'Can' ? ` ${packing}` : ''}`;
      if (c.products.some(p => norm(p.name) === norm(name))) return { ok: true, say: `${name} pehle se hai.` };
      await api.saveProduct({ brand: a.brand, category: a.category, company: a.company ?? '', name, size_name: a.size_name ?? null,
        volume_ml: Number(a.volume_ml), packing, type: null, case_sizes: a.case_sizes!.map(Number), sku: '' });
      await refreshData();
      return { ok: true, say: `${name} add ho gaya.` };
    }
    return { ok: false, say: 'Catalog mein kya karna hai?' };
  } catch (e) {
    return { ok: false, say: `Nahi ho paya: ${(e as Error).message}` };
  }
}

/** Shared tool handler for both providers. Returns the JSON result sent back to the model. */
export async function runTool(name: string, args: any, onSave: (() => Promise<string>) | null): Promise<Result> {
  const st = useStore.getState();
  try {
    switch (name) {
      case 'update_scheme':
        st.go('create');
        st.setDraft(args?.fields || {});
        return { ok: true, ...schemeStatus() };
      case 'save_scheme': {
        const s = schemeStatus();
        if (s.missing.length) return { ok: false, ...s };
        if (!onSave) return { ok: false, error: 'Record page is closed; nothing saved', say: 'Save nahi hua, Record page kholiye.' };
        const id = await onSave();
        return { ok: true, id, say: 'Saved. Aur kuch?' };
      }
      case 'find_schemes': return findSchemes(args ?? {});
      case 'change_scheme': return await changeScheme(args ?? {});
      case 'update_po': return updatePO(args ?? {});
      case 'save_po': return await savePO();
      case 'update_catalog': return await updateCatalog(args ?? {});
      default: return { ok: false, error: 'unknown tool' };
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message, say: `Nahi ho paya: ${(e as Error).message}` };
  }
}
