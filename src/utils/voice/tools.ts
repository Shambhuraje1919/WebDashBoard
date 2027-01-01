import { fillProfile } from '../onboard';
import { useStore, newLine, emptyPO, type CatalogData, type PODraft } from '../store';
import { buildScheme, nextAsk, matchProducts, whichProduct, notFound, type ProductDesc } from '../../domain/draft';
import { evaluateLine, validatePO } from '../../domain/engine';
import { inr, toPaise } from '../../domain/money';
import { api, refreshData } from '../api';
import { poCtx, readyLines } from '../po';
import { snapshot, animate } from './typeFx';
import { sfx } from './sfx';
import { downloadPOPdf } from '../poPdf';
import { pushUndo } from './undo';
import { nextTurnNo } from './turn';
import { pointAt, find } from './pointer';
/** The Open / PDF / WhatsApp button on a saved PO row, when that row is on screen. */
const poRowBtn = (no: number | undefined, label: string) => {
  const row = [...document.querySelectorAll('tr')].find(r => r.querySelector('td')?.textContent?.trim() === `PO ${no}`);
  return (row?.querySelector(`button[aria-label="${label}"]`) as HTMLElement) ?? null;
};
import { extraTool, EXTRA_ACTIVITY } from './extraTools';
import { shopTool, SHOP_ACTIVITY, openShop } from './shopTools';
import { CATEGORIES, type Product, type Scheme, type Packing } from '../../domain/types';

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
  // "pehla supplier" / "first one" / "doosra": pick by position in the spoken list.
  const ORD: [RegExp, number][] = [[/^(first|pehl|pahl|1st|ek$|one$)/, 0], [/^(second|dusr|doosr|2nd|do$|two$)/, 1], [/^(third|teesr|tisr|3rd|teen$|three$)/, 2]];
  const o = ORD.find(([re]) => re.test(norm(name)));
  if (o && list[o[1]] && !list.some(x => norm(x.name).includes(norm(name)))) return [list[o[1]]];
  const exact = list.filter(x => norm(x.name) === norm(name));
  if (exact.length) return exact;
  return list.filter(x => norm(x.name).includes(norm(name)) || norm(name).includes(norm(x.name)));
}
/** "Kis shop ke liye: Patil Wines ya Sharma Wine Shop?" — options spoken when there are few. */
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
let pendingDelete: string | null = null;
let pendingProductDelete: string | null = null;
let lastSaved: string | null = null; // scheme saved in this call, for "ye wali scheme dikhao"
function matchSchemes(q: string): Scheme[] {
  const c = cat();
  const words = (q ?? '').toLowerCase().split(/\s+/).map(norm).filter(w => w && !['scheme', 'wala', 'wali', 'wale', 'ka', 'ki', 'pe', 'offer', 'first', 'pehli', 'pahli', 'pehla', 'pahla'].includes(w));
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
function findSchemes(a: { query?: string; detail?: boolean }): Result {
  const today = new Date().toISOString().slice(0, 10);
  const list = matchSchemes(a.query ?? '').filter(s => s.end_date >= today);
  if (!list.length) return { found: 0, say: a.query ? `${a.query} pe koi scheme nahi chal raha.` : 'Abhi koi scheme nahi chal raha.' };
  // Detail only when asked: names + dates + target progress for all.
  if (a.detail) return { found: list.length, say: `${list.length} scheme: ${list.slice(0, 6).map(describe).join('; ')}${list.length > 6 ? `; aur ${list.length - 6}` : ''}.` };
  // Short: one or two = just the names; more = the count, and offer the names.
  if (list.length <= 2) return { found: list.length, say: `${list.map(s => s.name).join('; ')}.` };
  return { found: list.length, say: `${list.length} scheme chal rahe hain. Naam sunaun?` };
}
async function changeScheme(a: { query?: string; action?: 'pause' | 'activate' | 'delete'; start_date?: string; end_date?: string; confirm?: boolean }): Promise<Result> {
  const list = matchSchemes(a.query ?? '');
  if (!list.length) return { ok: false, say: 'Wo scheme nahi mila, naam ya product boliye?' };
  if (list.length > 1) return { ok: false, say: `Kaunsa: ${list.slice(0, 3).map(s => s.name).join(', ')}?` };
  const s = list[0];
  try {
    if (a.action === 'delete') {
      // Two steps, enforced here (not by the model): first name the exact scheme, delete only on the
      // confirming call for that same scheme. A bare "pakka" can never delete something unnamed.
      if (!a.confirm || pendingDelete !== s.id) { pendingDelete = s.id; return { ok: false, say: `Pakka delete karun: ${s.name}?` }; }
      pendingDelete = null;
      await api.removeScheme(s.id);
      pushUndo(`${s.name} delete`, () => api.restore('schemes', s));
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
    const prev = Object.fromEntries(Object.keys(patch).map(k => [k, (s as any)[k]]));
    pushUndo(`${s.name} ka badlav`, () => api.patchScheme(s.id, prev));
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
function updatePO(a: { supplier?: string; shop?: string; date?: string; lines?: POLineIn[]; remove?: ProductDesc[]; from_schemes?: string }): Result {
  const st = useStore.getState();
  const c = cat();
  const asks: string[] = [];
  const patch: Partial<PODraft> = {};
  const prevPO = st.po;
  pushUndo('PO ki pichli baat', () => useStore.getState().setPO(prevPO));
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
  // "Mohan wali sab scheme ka order": one line per running scheme, at the qty that earns it.
  if (a.from_schemes) {
    const today = new Date().toISOString().slice(0, 10);
    const q = ALL.has(norm(a.from_schemes)) ? '' : a.from_schemes;
    const sup = q ? findNamed(c.suppliers, q) : undefined;
    const on = st.po.date || today;
    const pool = st.schemes.filter(s => s.status === 'active' && s.start_date <= on && s.end_date >= on && s.kind !== 'TARGET');
    const hits = q ? pool.filter(s => matchSchemes(q).includes(s) || (sup && s.suppliers.includes(sup.id))) : pool;
    const supId = patch.supplier ?? st.po.supplier;
    const ok = hits.filter(s => !supId || s.suppliers.includes('*') || s.suppliers.includes(supId));
    if (!ok.length) asks.push(hits.length ? 'Ye schemes is supplier pe nahi lagte. Kaunsa supplier?' : `${a.from_schemes} wala koi scheme nahi chal raha.`);
    if (!supId && sup && ok.some(s => s.suppliers.includes(sup.id))) { patch.supplier = sup.id; said.supplier = true; }
    for (const s of ok) {
      const p = c.products.find(x => x.id === s.product_ids[0]);
      if (!p) continue;
      const cs = p.case_sizes[0] ?? 0;
      const bottles = s.kind === 'FREE_GOODS' ? (s.buy_unit === 'CASE' ? s.buy_qty * (s.case_size ?? cs) : s.buy_qty) : s.kind === 'RATE' ? s.slabs[0]?.min_qty ?? 0 : 0;
      let l = lines.find(y => y.product_id === p.id);
      if (!l) { l = { ...newLine(), product_id: p.id, case_size: cs }; lines.push(l); texts[l.key] = p.name; }
      if (l.cases * (l.case_size || 0) + l.loose < bottles) {
        l.cases = cs ? Math.floor(bottles / cs) : 0;
        l.loose = cs ? bottles % cs : bottles;
      }
      touched.set(l.key, s.name);
    }
  }
  for (const x of a.lines ?? []) {
    const m = matchProducts(x.product ?? {}, c.products);
    const onPO = m.filter(p => lines.some(l => l.product_id === p.id));
    const pick = onPO.length === 1 ? onPO : m;
    if (pick.length !== 1) { asks.push(pick.length ? whichProduct(pick) : notFound(x.product ?? {}, c.products)); continue; }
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
  if (a.from_schemes && !a.lines?.length) {
    // Many lines at once: one short sentence, not a scheme-by-scheme speech.
    const added = readyLines(now).filter(l => touched.has(l.key) && l.cases + l.loose > 0)
      .map(l => { const p = c.products.find(x => x.id === l.product_id)!; return `${short(p)} ${l.cases ? `${l.cases} case` : ''}${l.loose ? ` ${l.loose} bottle` : ''}`.trim(); });
    if (added.length) return { ok: true, say: `${added.length} scheme products add kiye: ${added.slice(0, 4).join(', ')}${added.length > 4 ? `, aur ${added.length - 4}` : ''}. ${tail}` };
  }
  return { ok: true, say: [...parts.map(sentence), tail].join(' ') };
}

/** "PO 2 kholo", "PO 1 aur 2 ki PDF download karo": by the permanent number shown in Saved POs. */
async function poAction(a: { numbers?: number[]; last?: boolean; action?: 'open' | 'pdf' }): Promise<Result> {
  const c = cat();
  const all = await api.pos();
  if (!all.length) return { ok: false, say: 'Abhi koi PO save nahi hai.' };
  const nos = a.last ? [Math.max(...all.map(p => p.no ?? 0))] : (a.numbers ?? []).map(Number).filter(n => n > 0);
  if (!nos.length) return { ok: false, say: `Kaunsa PO? PO 1 se PO ${Math.max(...all.map(p => p.no ?? 0))} tak hain.` };
  const found = nos.map(n => all.find(p => p.no === n));
  const missing = nos.filter((_, i) => !found[i]);
  const list = found.filter(Boolean) as typeof all;
  if (!list.length) return { ok: false, say: `PO ${missing.join(', ')} nahi mila.` };
  const names = (p: (typeof all)[number]) => ({
    shop: c.shops.find(s => s.id === p.shop_id)?.name ?? p.shop_id,
    supplier: c.suppliers.find(s => s.id === p.supplier_id)?.name ?? p.supplier_id,
  });
  const which = list.map(p => `PO ${p.no}`).join(' aur ');
  const miss = missing.length ? ` PO ${missing.join(', ')} nahi mila.` : '';
  if (a.action === 'pdf') {
    for (const p of list) { await pointAt(poRowBtn(p.no, 'Download PDF')); await downloadPOPdf(p, names(p)); await new Promise(r => setTimeout(r, 400)); }
    return { ok: true, say: `${which} ki PDF download ho gayi.${miss}` };
  }
  // open: load into the PO form for viewing / editing (one at a time)
  const p = list[0];
  await pointAt(poRowBtn(p.no, 'Open'));
  const ls = p.lines.map(l => ({ ...l, key: newLine().key }));
  useStore.getState().setPO({ editing: p.id, shop: p.shop_id, supplier: p.supplier_id, date: p.po_date, lines: ls,
    texts: Object.fromEntries(ls.map(l => [l.key, c.products.find(x => x.id === l.product_id)?.name ?? ''])) });
  said.supplier = said.shop = true;
  useStore.getState().go('po');
  const n = names(p);
  return { ok: true, say: `PO ${p.no} khul gaya: ${n.supplier}, ${n.shop}, ${p.lines.length} product.${list.length > 1 ? ' Ek baar mein ek PO khulta hai.' : ''}${miss}` };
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
    const old = po.editing ? (await api.pos()).find(x => x.id === po.editing) : undefined;
    const saved = await api.savePO({ shop_id: po.shop, supplier_id: po.supplier, po_date: po.date, lines: ready }, po.editing ?? undefined);
    pushUndo(`PO ${saved.no ?? ''} save`.replace('  ', ' '), async () => {
      if (old) await api.savePO({ shop_id: old.shop_id, supplier_id: old.supplier_id, po_date: old.po_date, lines: old.lines }, old.id);
      else await api.removePO(saved.id);
      useStore.getState().setPO(po);
      useStore.getState().bumpPOSaved();
    });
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
  action?: 'set_price' | 'set_phone' | 'add_supplier' | 'add_shop' | 'add_product' | 'delete_product' | 'edit_product' | 'remove_supplier' | 'remove_shop';
  set?: { name?: string; brand?: string; category?: string; company?: string; size_name?: string; volume_ml?: number; packing?: string; case_sizes?: number[] };
  product?: ProductDesc; supplier?: string; case_price?: number; bottle_price?: number; case_size?: number;
  name?: string; phone?: string; company?: string; brand?: string; category?: string; size_name?: string; volume_ml?: number; packing?: Packing; case_sizes?: number[];
  confirm_new?: boolean; confirm?: boolean;
}
let pending: CatalogIn = {}; // product being added over several turns
async function updateCatalog(a: CatalogIn): Promise<Result> {
  const st = useStore.getState();
  const c = cat();
  try {
    if (a.action === 'add_supplier' || a.action === 'add_shop') {
      const kind = a.action === 'add_supplier' ? 'suppliers' : 'shops';
      if (!a.name) return { ok: false, say: 'Naam boliye?' };
      if (findNamed(kind === 'suppliers' ? c.suppliers : c.shops, a.name)?.name.toLowerCase() === a.name.toLowerCase()) return { ok: true, say: `${a.name} pehle se hai.` };
      const made = await api.addNamed(kind, a.name.trim());
      pushUndo(`${a.name} add`, () => api.removeNamed(kind, made.id));
      await refreshData();
      // New supplier: get the WhatsApp number in the same flow (POs are sent there).
      if (kind === 'suppliers') {
        const d = String(a.phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
        if (d.length === 10 && /^[6-9]/.test(d) && !/(\d)\1{4,}$/.test(d)) {
          await api.patchNamed('suppliers', made.id, { phone: d }); await refreshData();
          return { ok: true, say: `${a.name} add ho gaya, number ${d.replace(/(\d{5})(\d{5})/, '$1 $2')}.` };
        }
        return { ok: true, say: `${a.name} add ho gaya. Unka WhatsApp number boliye?` };
      }
      return { ok: true, say: `${a.name} add ho gaya.` };
    }
    if (a.action === 'set_phone') {
      // "Kulkarni ka number 98…": WhatsApp number of a supplier (or shop), for sending POs.
      const isShop = !!a.name && !findNamed(c.suppliers, a.name) && !!findNamed(c.shops, a.name);
      const kind = isShop ? 'shops' : 'suppliers';
      const m = pickNamed(c[kind], a.name ?? '');
      if (m.length !== 1) return { ok: false, say: choose(m.length ? 'Kiska number' : 'Kis supplier ka number', m.length ? m : c.suppliers) };
      const digits = String(a.phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if (digits.length !== 10) return { ok: false, say: `${m[0].name} ka poora 10 digit number boliye?` };
      // A run of the same digit at the end means the number was filled in, not spoken: ask again.
      if (/(\d)\1{4,}$/.test(digits) || !/^[6-9]/.test(digits)) return { ok: false, say: `Ye number sahi nahi lag raha. ${m[0].name} ka poora number ek baar mein boliye?` };
      const before = m[0];
      await api.patchNamed(kind, before.id, { phone: digits });
      pushUndo(`${before.name} ka number`, () => api.patchNamed(kind, before.id, { phone: (before as { phone?: string }).phone ?? '' }));
      await refreshData();
      return { ok: true, say: `${before.name} ka number save: ${digits.slice(-10).replace(/(\d{5})(\d{5})/, '$1 $2')}.` };
    }
    if (a.action === 'remove_supplier' || a.action === 'remove_shop') {
      const kind = a.action === 'remove_supplier' ? 'suppliers' : 'shops';
      const m = pickNamed(c[kind], a.name ?? '');
      if (m.length !== 1) return { ok: false, say: choose(m.length ? 'Kaunsa' : `${a.name ?? 'Wo'} list mein nahi hai. Kaunsa`, m.length ? m : c[kind]) };
      const x = m[0];
      if (!a.confirm || pendingProductDelete !== x.id) { pendingProductDelete = x.id; return { ok: false, say: `Pakka hataun: ${x.name}?` }; }
      pendingProductDelete = null;
      await api.removeNamed(kind, x.id);
      pushUndo(`${x.name} hatana`, () => api.restore(kind, x));
      await refreshData();
      return { ok: true, say: `${x.name} hata diya.` };
    }
    if (a.action === 'edit_product') {
      // Change cells of one product row: category, company, name, size, ml, packing, case sizes.
      const m = matchProducts(a.product ?? {}, c.products);
      if (m.length !== 1) return { ok: false, say: m.length ? whichProduct(m) : notFound(a.product ?? {}, c.products) };
      const p = m[0] as Product & { id: string };
      const s = a.set ?? {};
      const next: Product & { id: string } = { ...p };
      const said: string[] = [];
      if (s.category) { next.category = CATEGORIES.find(x => norm(x) === norm(s.category) || norm(x) === norm(s.category).replace(/s$/, '')) ?? s.category; said.push(`category ${next.category}`); }
      if (s.company != null) { next.company = s.company; said.push(`company ${s.company || 'khali'}`); }
      if (s.brand) { next.brand = s.brand; said.push(`brand ${s.brand}`); }
      if (s.size_name !== undefined) { next.size_name = s.size_name || null; said.push(`size ${s.size_name || 'khali'}`); }
      if (s.volume_ml) { next.volume_ml = Number(s.volume_ml); said.push(`${s.volume_ml} ml`); }
      if (s.packing) { next.packing = norm(s.packing) === 'can' ? 'Can' : 'Bottle'; said.push(next.packing); }
      if (s.case_sizes?.length) { next.case_sizes = s.case_sizes.map(Number).filter(n => n > 0); said.push(`case ${next.case_sizes.join(', ')}`); }
      const auto = (x: Product) => [x.brand, x.size_name, x.volume_ml && `${x.volume_ml} ml`, x.packing === 'Can' ? 'Can' : ''].filter(Boolean).join(' ');
      if (s.name) { next.name = s.name; said.push(`naam ${s.name}`); }
      else if (p.name === auto(p) && (s.brand || s.size_name !== undefined || s.volume_ml || s.packing)) next.name = auto(next);
      if (!said.length) return { ok: false, say: `${short(p)} mein kya badalna hai?` };
      const { id, ...body } = next;
      await api.saveProduct(body, id);
      pushUndo(`${short(p)} ka badlav`, () => api.restore('products', p));
      await refreshData();
      return { ok: true, say: `${short(next)}: ${said.join(', ')} kar diya.` };
    }
    if (a.action === 'delete_product') {
      // Two steps like scheme delete: name the exact product, remove only on the confirming call.
      const m = matchProducts(a.product ?? {}, c.products);
      if (m.length !== 1) return { ok: false, say: m.length ? whichProduct(m) : `${a.product?.brand ?? 'Wo product'} catalog mein nahi hai.` };
      const p = m[0];
      const used = useStore.getState().schemes.filter(s => s.product_ids.includes(p.id));
      if (used.length) return { ok: false, say: `${short(p)} scheme mein hai: ${used[0].name}. Pehle wo scheme hatao.` };
      if (!a.confirm || pendingProductDelete !== p.id) { pendingProductDelete = p.id; return { ok: false, say: `Pakka delete karun: ${p.name}?` }; }
      pendingProductDelete = null;
      const { removed } = await api.removeProducts([p.id]);
      pushUndo(`${p.name} delete`, () => api.restoreProducts(removed));
      await refreshData();
      return { ok: true, say: `${p.name} catalog se hata diya.` };
    }
    if (a.action === 'set_price') {
      const m = matchProducts(a.product ?? {}, c.products);
      if (m.length !== 1) return { ok: false, say: m.length ? whichProduct(m) : notFound(a.product ?? {}, c.products) };
      const p = m[0];
      let supplier_id = 'central';
      if (a.supplier && !['all', 'sab', 'sabhi'].includes(norm(a.supplier))) {
        const s = findNamed(c.suppliers, a.supplier);
        if (!s) return { ok: false, say: `${a.supplier} supplier list mein nahi hai, kaunsa supplier?` };
        supplier_id = s.id;
      }
      const case_size = Number(a.case_size) || p.case_sizes[0];
      // "Case 12 karo": the product's case size changes too, not only the price row.
      let caseNote = '';
      if (!p.case_sizes.includes(case_size)) {
        const { id, ...rest } = p as Product & { id: string };
        await api.saveProduct({ ...rest, case_sizes: [case_size, ...p.case_sizes] }, id);
        pushUndo(`${short(p)} ka case size`, () => api.restore('products', p));
        await refreshData();
        caseNote = `${short(p)} ka case ab ${case_size} ka. `;
      }
      if (a.case_price == null && a.bottle_price == null) return { ok: !!caseNote, say: `${caseNote}Case ka rate kitna?` };
      const cur = c.prices.find(x => x.product_id === p.id && x.supplier_id === supplier_id && x.case_size === case_size);
      pushUndo(`${short(p)} ka rate`, () => api.savePrice(cur ?? { product_id: p.id, supplier_id, case_size, case_paise: null, bottle_paise: null }));
      await api.savePrice({ product_id: p.id, supplier_id, case_size,
        case_paise: a.case_price != null ? Math.round(Number(a.case_price) * 100) : cur?.case_paise ?? null,
        bottle_paise: a.bottle_price != null ? Math.round(Number(a.bottle_price) * 100) : cur?.bottle_paise ?? null });
      await refreshData();
      const who = supplier_id === 'central' ? 'sab suppliers ke liye' : `${c.suppliers.find(s => s.id === supplier_id)?.name} ke liye`;
      const what = [a.case_price != null && `case ${a.case_price}`, a.bottle_price != null && `bottle ${a.bottle_price}`].filter(Boolean).join(', ');
      return { ok: true, say: `${caseNote}${short(p)} ka rate set: ${what}, ${who}.` };
    }
    if (a.action === 'add_product') {
      // The model may send details at the top level or inside `product`: accept both, and remember
      // what was said across turns ("Beer", then "650 ml", then "Kingfisher").
      pending = {
        ...pending,
        ...Object.fromEntries(Object.entries({ ...a.product, ...a }).filter(([k, v]) => v != null && v !== '' && k !== 'product' && k !== 'action')),
      } as CatalogIn;
      const n = pending;
      const brand = n.brand?.trim(), ml = Number(n.volume_ml), packing: Packing = n.packing === 'Can' ? 'Can' : 'Bottle';
      if (!brand) return { ok: false, say: 'Brand ka naam?' };
      if (!(ml > 0)) return { ok: false, say: `${brand} kitne ml?` };
      // Already there? (brand + ml + packing) — never add a duplicate.
      const same = c.products.filter(p => norm(p.brand) === norm(brand) && p.volume_ml === ml && p.packing === packing);
      if (same.length) { pending = {}; return { ok: true, say: `${short(same[0])} pehle se catalog mein hai.` }; }
      const close = matchProducts({ brand, volume_ml: ml, packing }, c.products);
      if (close.length && !n.confirm_new) return { ok: false, say: `${whichProduct(close).replace(/\?$/, '')}, ya naya ${brand}?` };
      if (!n.category) return { ok: false, say: `${brand} ${ml} ml: beer, whiskey, rum, vodka, wine ya kya?` };
      const category = CATEGORIES.find(x => norm(x) === norm(n.category) || norm(x) === norm(n.category).replace(/s$/, '')) ?? n.category;
      const SPIRIT = ['Whiskey', 'Rum', 'Vodka', 'Gin', 'Brandy'].includes(category);
      const size_name = n.size_name ?? (SPIRIT ? ({ 90: 'Nip', 180: 'Quarter', 375: 'Pint', 750: 'Full', 1000: 'Litre' } as Record<number, string>)[ml] ?? null : null);
      const cases = n.case_sizes?.length ? n.case_sizes.map(Number) : [ml <= 100 ? 96 : ml <= 200 ? 48 : ml <= 500 ? 24 : ml <= 750 ? 12 : 9];
      const name = `${brand}${size_name ? ` ${size_name}` : ''} ${ml} ml${category === 'Beer' || packing === 'Can' ? ` ${packing}` : ''}`;
      const made = await api.saveProduct({ brand, category, company: n.company ?? '', name, size_name, volume_ml: ml, packing, type: null, case_sizes: cases, sku: '' });
      pushUndo(`${name} add`, () => api.removeProduct(made.id));
      pending = {};
      await refreshData();
      return { ok: true, say: `${name} add ho gaya, case ${cases[0]} ka.` };
    }
    return { ok: false, say: 'Catalog mein kya karna hai?' };
  } catch (e) {
    return { ok: false, say: `Nahi ho paya: ${(e as Error).message}` };
  }
}

// ---------- catalogue counts ("kitne SKU / products / brands hain?") ----------
// Short answer by default (one line); the full breakdown only when the owner asks for detail.
function catalogStats(a: { brand?: string; category?: string; about?: 'suppliers' | 'shops'; detail?: boolean }): Result {
  const c = cat();
  const n = (x: number) => x.toLocaleString('en-IN');
  const priced = (ids: Set<string>) => new Set(c.prices.filter(p => ids.has(p.product_id) && (p.bottle_paise != null || p.case_paise != null)).map(p => p.product_id)).size;
  if (a.about) {
    const xs = c[a.about];
    const word = a.about === 'suppliers' ? 'supplier' : 'shop';
    if (!xs.length) return { ok: true, say: `Koi ${word} nahi hai.` };
    return { ok: true, say: xs.length <= 5 || a.detail ? `${xs.length} ${word}: ${xs.map(x => x.name).join(', ')}.` : `${xs.length} ${word} hain. Naam sunaun?` };
  }
  if (a.brand) {
    const m = matchProducts({ brand: a.brand }, c.products);
    if (!m.length) return { ok: true, say: `${a.brand} catalog mein nahi hai.` };
    const sizes = [...new Set(m.map(p => p.volume_ml).filter(Boolean))].sort((x, y) => (x ?? 0) - (y ?? 0));
    if (!a.detail) return { ok: true, say: `${a.brand} ke ${n(m.length)} products${sizes.length > 1 ? `, ${sizes[0]} se ${sizes[sizes.length - 1]} ml` : ''}.` };
    const brands = [...new Set(m.map(p => p.brand))];
    return { ok: true, say: `${a.brand}: ${n(m.length)} products${brands.length > 1 ? `, ${brands.length} brands` : ''}, sizes ${sizes.join(', ')} ml. ${n(priced(new Set(m.map(p => p.id))))} ka rate hai.` };
  }
  const list = a.category ? c.products.filter(p => norm(p.category) === norm(a.category) || norm(p.category) === norm(a.category).replace(/s$/, '')) : c.products;
  if (a.category && !list.length) return { ok: true, say: `${a.category} mein koi product nahi hai.` };
  const brands = new Set(list.map(p => p.brand)).size;
  if (!a.detail) return { ok: true, say: a.category ? `${a.category} ke ${n(list.length)} products hain.` : `Catalog mein ${n(list.length)} products hain, ${n(brands)} brands.` };
  const p = priced(new Set(list.map(x => x.id)));
  if (a.category) return { ok: true, say: `${a.category}: ${n(list.length)} products, ${n(brands)} brands. ${n(p)} ka rate hai.` };
  const top = Object.entries(list.reduce<Record<string, number>>((m, x) => ({ ...m, [x.category]: (m[x.category] ?? 0) + 1 }), {}))
    .sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, v]) => `${k} ${n(v)}`).join(', ');
  return { ok: true, say: `Catalog mein ${n(list.length)} products, ${n(brands)} brands. ${top}. ${n(p)} ka rate hai. ${c.suppliers.length} suppliers, ${c.shops.length} shops.` };
}

const OWNER_TOOLS = new Set(['rate_sales', 'scheme_money', 'briefing', 'cheapest_supplier', 'shop_info', 'show_register', 'best_scheme', 'share_po', 'settings', 'staff', 'whatsapp_connect', 'update_scheme', 'save_scheme', 'change_scheme', 'update_catalog', 'delete_rows', 'update_po', 'save_po', 'po_action']);
const OWNER_SAY = 'Ye sirf maalik kar sakte hain.';

// These shift whole rows; the typing effect would chase every moved cell and scroll the sheet away.
const MOVES_ROWS = new Set(['delete_rows', 'undo', 'change_page', 'search_page', 'change_scheme']);

/** Shared tool handler for both providers. Returns the JSON result sent back to the model. */
export async function runTool(name: string, args: any, onSave: (() => Promise<string>) | null): Promise<Result> {
  // Show what the voice filled in: a cursor types each changed field (visual only, not awaited).
  // The model sometimes sends the same call twice in a row: run it once, keep the second one silent.
  const sig = name + stable(args ?? {}); // same content in any key order counts as the same call
  if (sig === lastCall.sig && Date.now() - lastCall.at < 6000) {
    lastCall.at = Date.now(); // repeats keep the window open, so a burst of retries never runs twice
    // Tell her what the first call already did, or she keeps "retrying" (13 scrolls in a row).
    // Not the words again (she said them twice: "Night mode on. Night mode on."); the note stops her retrying.
    return { ok: true, duplicate: true, say: '', note: `Duplicate call ignored: the first call already did it${lastCall.say ? ` and its reply ("${lastCall.say}") is already being said` : ''}. Do not say it again and call no tool. Wait for the owner.` };
  }
  lastCall = { sig, at: Date.now(), say: '' };
  const before = snapshot(useStore.getState().screen);
  const act = ACTIVITY[name === 'update_catalog' && args?.action === 'set_price' ? 'set_price' : name];
  if (act) useStore.setState({ activity: act });
  // Staff logins: owner decisions answer at once (the server refuses them too).
  // Staff: no prices / suppliers / branches tabs, no PO page, no Dukaan money tabs.
  const staffNo = name === 'show_page' && (args?.page === 'po' || ['prices', 'suppliers', 'shops', 'scheme_money', 'register', 'details'].includes(String(args?.tab ?? '')));
  if (useStore.getState().role === 'Staff' && (OWNER_TOOLS.has(name) || staffNo)) { lastCall.say = OWNER_SAY; return { ok: false, say: OWNER_SAY }; }
  const r = await runToolInner(name, args, onSave);
  lastCall.say = r.say ?? '';
  if (r.ok) sfx.done();
  if (typeof requestAnimationFrame !== 'undefined')
    requestAnimationFrame(() => requestAnimationFrame(async () => {
      if (!MOVES_ROWS.has(name) && !/^(delete_product|remove_)/.test(args?.action ?? '')) await animate(before, useStore.getState().screen);
      setTimeout(() => { if (useStore.getState().activity === act) useStore.setState({ activity: null }); }, 600);
    }));
  return r;
}
let lastCall = { sig: '', at: 0, say: '' };

/**
 * One sentence can come back as several calls in any order ("chai 150 karo, nashta likho, kharcha kitna?" arrived
 * as total, add, edit). Run the changes first, then din band / din kholo, and questions last, so every answer
 * already includes the changes. Calls of the same kind keep the model's order.
 */
const READS = new Set(['total', 'show', 'excel']);
const rank = (name: string, args: any) => name !== 'galla' ? 1 : READS.has(args?.action) ? 4 : args?.action === 'close' ? 2 : args?.action === 'reopen' ? 3 : 0;
export function inOrder<T>(calls: T[], get: (c: T) => { name?: string; args?: any }): T[] {
  return calls.map((c, i) => ({ c, i, r: rank(get(c).name ?? '', get(c).args) })).sort((x, y) => x.r - y.r || x.i - y.i).map(x => x.c);
}

/** The owner spoke again: the same request may run again ("scroll down" twice is two scrolls). Only the model's own retries are blocked. */
export function newTurn() { lastCall.sig = ''; nextTurnNo(); }
/** JSON with object keys sorted, so {a,b} and {b,a} give the same text. */
export const stable = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(v) ?? 'null';
/** Orb label while a tool works: says what the voice is doing. */
const ACTIVITY: Record<string, string> = {
  update_scheme: 'Scheme bhar raha hai…', save_scheme: 'Save kar raha hai…', discard_scheme: 'Hata raha hai…',
  update_po: 'PO bana raha hai…', save_po: 'PO save kar raha hai…', po_action: 'PO nikal raha hai…', update_catalog: 'Catalog badal raha hai…',
  set_price: 'Rate likh raha hai…', find_schemes: 'Schemes dhoondh raha hai…', change_scheme: 'Scheme badal raha hai…',
  catalog_stats: 'Gin raha hai…', show_page: 'Page khol raha hai…', show_letter: 'Letter khol raha hai…', ...EXTRA_ACTIVITY, ...SHOP_ACTIVITY,
};

async function runToolInner(name: string, args: any, onSave: (() => Promise<string>) | null): Promise<Result> {
  const st = useStore.getState();
  try {
    switch (name) {
      case 'fill_profile': return await fillProfile(args ?? {});
      case 'update_scheme': {
        { const prev = st.draft; pushUndo('scheme ki pichli baat', () => useStore.setState({ draft: prev })); }
        // "Company ne diya" / "supplier ne diya" without a name: fill the real one, or ask.
        const g = args?.fields?.given_by;
        if (g && ['company', 'kampani', 'kampni', 'supplier', 'distributor'].includes(norm(g))) {
          const isSup = norm(g) === 'supplier' || norm(g) === 'distributor' || args.fields.given_by_kind === 'supplier';
          const { given_by: _g, given_by_kind: _k, ...rest } = args.fields;
          st.setDraft(rest);
          const d = useStore.getState().draft as any, c = cat();
          if (isSup) {
            const sups = (d.suppliers ?? []).filter((x: string) => !ALL.has(norm(x)));
            if (sups.length === 1) st.setDraft({ given_by: findNamed(c.suppliers, sups[0])?.name ?? sups[0], given_by_kind: 'supplier' });
            else return { ok: false, ...schemeStatus(), say: choose('Kaunse supplier ne diya', c.suppliers) };
          } else {
            // Company of the product; when the size is still open, the brand's company if all sizes share it.
            const cos = new Set<string>((d.products ?? []).flatMap((x: ProductDesc) => matchProducts(x, c.products).map(p => p.company)).filter(Boolean));
            if (cos.size === 1) st.setDraft({ given_by: [...cos][0], given_by_kind: 'company' });
            // Unknown: leave it; the normal questions ask "Scheme kisne diya" later.
          }
          return { ok: true, ...schemeStatus() };
        }
        st.setDraft(args?.fields || {});
      }
        const s = schemeStatus();
        // Only the tile changed ("Rate wale column par jao"): confirm it, then the next question.
        const f = args?.fields ?? {};
        const KIND = { FREE_GOODS: 'Free goods', RATE: 'Rate', TARGET: 'Target' } as Record<string, string>;
        if (f.kind && Object.keys(f).length === 1 && KIND[f.kind]) {
          st.go('create'); // "Rate open karo" = show that tile, so bring up the Record page
          return { ok: true, ...s, say: `${KIND[f.kind]} select kiya. ${s.say ?? ''}`.trim() };
        }
        return { ok: true, ...s };
      case 'save_scheme': {
        const s = schemeStatus();
        if (s.missing.length) return { ok: false, ...s };
        if (!onSave) return { ok: false, error: 'Record page is closed; nothing saved', say: 'Save nahi hua, Record page kholiye.' };
        const prevDraft = st.draft, prevDocs = st.documents;
        const id = await onSave();
        lastSaved = id;
        pushUndo('scheme save', async () => { await api.removeScheme(id); useStore.setState({ draft: prevDraft, documents: prevDocs }); });
        return { ok: true, id, say: 'Saved. Aur kuch?' };
      }
      case 'discard_scheme': {
        // Throw away the unsaved scheme being recorded. Never touches saved schemes.
        const had = Object.keys(st.draft).length > 0;
        if (had) { const prev = st.draft, docs = st.documents; pushUndo('naya scheme hatana', () => useStore.setState({ draft: prev, documents: docs })); }
        useStore.setState({ draft: {}, flash: {}, documents: [] });
        return { ok: true, say: had ? 'Theek, ye naya scheme hata diya. Aur kuch?' : 'Abhi koi naya scheme nahi chal raha. Aur kuch?' };
      }
      case 'catalog_stats': return catalogStats(args ?? {});
      case 'show_page': {
        // Pages change only when the owner asks to see one ("dikhao", "show me").
        const PAGES = { record: 'create', schemes: 'schemes', po: 'po', catalog: 'catalog', shop: 'shop', galla: 'galla', settings: 'settings' } as const;
        const NAMES = { record: 'Record', schemes: 'Schemes', po: 'PO', catalog: 'Catalog', shop: 'Dukaan', galla: 'Cash Book', settings: 'Settings' } as const;
        const p = args?.page as keyof typeof PAGES;
        if (!PAGES[p]) return { ok: false, say: 'Kaunsa page: Record, Schemes, PO, Catalog ya Dukaan?' };
        // Dukaan tabs: aaj, stock, udhaar, scheme paisa, register, dukaan (license, dry days).
        const SHOP_TABS = { today: 'Aaj', stock: 'Stock', udhaar: 'Udhaar', schememoney: 'Scheme paisa', register: 'Register', details: 'License' } as const;
        const stab = SHOP_TABS[norm(args?.tab) as keyof typeof SHOP_TABS];
        if (p === 'shop' || stab) { await openShop(stab ?? useStore.getState().shopTab); return { ok: true, say: `Dukaan mein ${stab ?? useStore.getState().shopTab} khul gaya.` }; }
        if (args?.scheme) {
          // One scheme: "last" = the one just saved, else match by its words.
          const sc = norm(args.scheme) === 'last' || /^(ye|yeh|wo|woh|this|that)/.test(norm(args.scheme))
            ? st.schemes.find(x => x.id === lastSaved) ?? st.schemes[st.schemes.length - 1]
            : matchSchemes(args.scheme)[0];
          if (!sc) return { ok: false, say: `${args.scheme} wala scheme nahi mila. ${choose('Kaunsa', st.schemes.slice(-3).reverse())}` };
          if (st.screen !== 'schemes') await pointAt(find('.rail-item', 'Schemes'));
          useStore.setState({ schemeQuery: sc.name });
          st.go('schemes');
          return { ok: true, say: `${sc.name} dikha diya.` };
        }
        // Catalog tab: "suppliers dikhao", "prices kholo".
        const TABS = { products: 'Products', prices: 'Prices', shops: 'Branches', suppliers: 'Suppliers' } as const;
        const tab = TABS[norm(args?.tab) as keyof typeof TABS];
        if (tab) {
          if (st.screen !== 'catalog') { await pointAt(find('.rail-item', 'Catalog')); st.go('catalog'); await new Promise(r => setTimeout(r, 120)); }
          await pointAt(find('[role="tab"]', tab));
          useStore.setState({ catalogTab: tab });
          return { ok: true, say: `Catalog mein ${tab} khul gaya.` };
        }
        if (st.screen !== PAGES[p]) await pointAt(find('.rail-item', NAMES[p]));
        st.go(PAGES[p]);
        return { ok: true, say: `${NAMES[p]} page khul gaya.` };
      }
      case 'show_letter': {
        // "Rajwada scheme ka letter dikhao"; no name = the letter of the scheme being recorded, else the one just saved.
        const q = String(args?.query ?? '').trim();
        const cur = st.documents[st.documents.length - 1];
        if (!q && cur) { useStore.setState({ viewDoc: cur }); return { ok: true, say: 'Letter khul gaya.' }; }
        const sc = !q || /^(ye|yeh|wo|woh|this|that|last)/.test(norm(q)) ? st.schemes.find(x => x.id === lastSaved) : matchSchemes(q)[0];
        if (!sc) return { ok: false, say: q ? `${q} wala scheme nahi mila.` : 'Kis scheme ka letter?' };
        if (!sc.documents?.length) return { ok: false, say: `${sc.name} ka koi letter save nahi hai.` };
        useStore.setState({ viewDoc: sc.documents[0] });
        return { ok: true, say: `${sc.name} ka letter khul gaya.` };
      }
      case 'find_schemes': return findSchemes(args ?? {});
      case 'change_scheme': return await changeScheme(args ?? {});
      case 'update_po': return updatePO(args ?? {});
      case 'save_po': return await savePO();
      case 'po_action': return await poAction(args ?? {});
      case 'update_catalog': return await updateCatalog(args ?? {});
      default: return (await extraTool(name, args ?? {})) ?? (await shopTool(name, args ?? {})) ?? { ok: false, error: 'unknown tool' };
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message, say: `Nahi ho paya: ${(e as Error).message}` };
  }
}
