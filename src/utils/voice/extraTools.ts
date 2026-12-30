// Voice tools: best scheme advice, expiry alerts, WhatsApp a PO, camera scheme photo, undo.
import { useStore, newLine, emptyPO, type CatalogData } from '../store';
import { matchProducts, whichProduct, notFound, nextAsk, buildScheme, type ProductDesc } from '../../domain/draft';
import { evaluateScheme, lineCost } from '../../domain/engine';
import { inr, toPaise } from '../../domain/money';
import { api } from '../api';
import { poCtx } from '../po';
import { expiring, whenWord } from '../alerts';
import { cameraReady, takePhoto } from '../camera';
import { readSchemeFile, describeFields } from '../schemeDoc';
import { undoLast, pushUndo } from './undo';
import type { PO, Product, Scheme } from '../../domain/types';
import { poPdfFile } from '../poPdf';
import { pointAt, pointScroll, find } from './pointer';

type Result = Record<string, unknown> & { say?: string | null };
const cat = () => useStore.getState().catalog as CatalogData;
const today = () => new Date().toISOString().slice(0, 10);
const rupees = (paise: number) => `${inr(Math.round(paise)).replace('₹', '')} rupaye`;
const short = (p: Product) => `${p.brand}${p.size_name ? ` ${p.size_name}` : p.volume_ml ? ` ${p.volume_ml}` : ''}${p.packing === 'Can' ? ' can' : ''}`;
const qtyWords = (units: number, cs: number) => {
  const c = cs ? Math.floor(units / cs) : 0, l = cs ? units % cs : units;
  return [c && `${c} case`, l && `${l} bottle`].filter(Boolean).join(' ') || '0';
};

export const EXTRA_ACTIVITY: Record<string, string> = {
  best_scheme: 'Hisaab laga raha hai…', expiring_schemes: 'Dekh raha hai…', share_po: 'WhatsApp tayyar kar raha hai…',
  camera: 'Camera…', undo: 'Wapas kar raha hai…', whatsapp_connect: 'WhatsApp…', app_control: 'Kar raha hai…', search_page: 'Search kar raha hai…', change_page: 'Page badal raha hai…', delete_rows: 'Hata raha hai…', call_contact: 'Call…',
};

export async function extraTool(name: string, a: any): Promise<Result | null> {
  switch (name) {
    case 'best_scheme': return bestScheme(a);
    case 'expiring_schemes': return expiringSchemes(a);
    case 'share_po': return await sharePO(a);
    case 'camera': return await camera(a);
    case 'undo': return await undoLast();
    case 'whatsapp_connect': {
      // Open the window and start the QR at once: the owner only scans.
      await pointAt(find('.wa-top'));
      useStore.setState({ waOpen: true });
      let s = await api.wa.status().catch(() => null);
      if (s?.state === 'open') return { ok: true, say: `WhatsApp pehle se connected hai${s.me ? `, +${s.me}` : ''}.` };
      // Answer at once; the window starts the QR itself and shows it in a second or two.
      return { ok: true, say: 'QR aa raha hai. Phone mein WhatsApp, Linked devices, Link a device, aur scan kijiye.' };
    }
    case 'app_control': return appControl(a);
    case 'search_page': return await searchPage(a);
    case 'change_page': return await changePage(a);
    case 'delete_rows': return await deleteRows(a);
    case 'call_contact': return await callContact(a);
    default: return null;
  }
}

// ---------- best scheme: cheapest price per bottle among running schemes ----------
interface Option { s: Scheme; p: Product; supplier: string; units: number; cs: number; per: number; normalPer: number }
function bestScheme(a: { product?: ProductDesc; cases?: number; detail?: boolean }): Result {
  const c = cat(), st = useStore.getState(), on = today();
  const m = matchProducts(a.product ?? {}, c.products);
  if (!m.length) return { ok: false, say: notFound(a.product ?? {}, c.products) };
  const ids = new Set(m.map(p => p.id));
  const pool = st.schemes.filter(s => s.status === 'active' && s.start_date <= on && s.end_date >= on && s.kind !== 'TARGET' && s.product_ids.some(id => ids.has(id)));
  if (!pool.length) {
    const brands = [...new Set(m.map(p => p.brand))];
    const what = m.length === 1 ? short(m[0]) : brands.length === 1 ? brands[0] : 'In products';
    return { ok: true, say: `${what} pe abhi koi scheme nahi chal raha.` };
  }
  const opts: Option[] = [];
  let noPrice = false;
  for (const s of pool) {
    for (const pid of s.product_ids.filter(id => ids.has(id))) {
      const p = c.products.find(x => x.id === pid)!;
      const cs = (s.kind === 'FREE_GOODS' && s.case_size) || p.case_sizes[0] || 0;
      // Quantity: what the owner said, else the smallest quantity that earns the scheme.
      let units = a.cases ? a.cases * cs : 0;
      if (!units && s.kind === 'FREE_GOODS') units = s.buy_unit === 'CASE' ? s.buy_qty * cs : s.buy_qty;
      if (!units && s.kind === 'RATE') { const sl = [...s.slabs].sort((x, y) => x.min_qty - y.min_qty); units = (sl.find(x => x.min_qty > 0) ?? sl[0])?.min_qty || cs; }
      if (!units) continue;
      const sups = s.suppliers.includes('*') ? c.suppliers.map(x => x.id) : s.suppliers;
      const shop = s.shops.includes('*') ? c.shops[0]?.id ?? '' : s.shops[0];
      for (const sup of sups.length ? sups : ['central']) {
        const line = { ...newLine(), product_id: pid, case_size: cs, cases: cs ? Math.floor(units / cs) : 0, loose: cs ? units % cs : units };
        const ctx = poCtx(c, { ...emptyPO(), supplier: sup, shop, date: on, lines: [line] });
        const normal = lineCost(line, ctx.price(pid, cs));
        if (!normal) { noPrice = true; continue; }
        const e = evaluateScheme(s, line, ctx);
        if (e.status !== 'qualifies' || !e.benefit) continue;
        const freeUnits = e.free && (e.free.product_id === pid || e.free.product_id === 'same') ? (e.free.unit === 'CASE' ? e.free.qty * cs : e.free.qty) : 0;
        const net = toPaise(normal) - (freeUnits ? 0 : toPaise(e.benefit));
        opts.push({ s, p, supplier: sup, units, cs, per: net / (units + freeUnits), normalPer: toPaise(normal) / units });
      }
    }
  }
  if (!opts.length) return { ok: true, say: noPrice ? 'Scheme chal raha hai, par catalog mein rate nahi hai, isliye hisaab nahi ho paya. Rate boliye?' : 'Kisi scheme ka fayda nahi nikal raha.' };
  // Best supplier per scheme, then cheapest per bottle first.
  const best = new Map<string, Option>();
  for (const o of opts) { const k = o.s.id + o.p.id; if (!best.has(k) || best.get(k)!.per > o.per) best.set(k, o); }
  const list = [...best.values()].sort((x, y) => x.per - y.per);
  const sup = (o: Option) => c.suppliers.find(x => x.id === o.supplier)?.name;
  const line = (o: Option) => `${o.s.name}${sup(o) && c.suppliers.length > 1 ? `, ${sup(o)} se` : ''}: ${qtyWords(o.units, o.cs)} lene pe ${o.p.volume_ml ? 'bottle' : 'piece'} ${rupees(o.per)} padegi, normal ${rupees(o.normalPer)}`;
  if (a.detail) return { ok: true, count: list.length, say: list.slice(0, 4).map((o, i) => `${i + 1}. ${line(o)}`).join('. ') + '.' };
  return { ok: true, count: list.length, say: `Sabse sasta: ${line(list[0])}.${list.length > 1 ? ` ${list.length - 1} aur scheme hain, sunaun?` : ''}` };
}

// ---------- app controls: theme, sound, close windows ----------
let autoRaf = 0;
const stopAuto = () => { if (autoRaf) cancelAnimationFrame(autoRaf); autoRaf = 0; };
/** What to scroll: an open window first, then the catalog sheet, then the page. */
function scrollArea(): HTMLElement {
  const cands = ['.sheet-back .card', '.share-text', '.sheet-scroll', 'main.content'].flatMap(q => [...document.querySelectorAll<HTMLElement>(q)]);
  return cands.find(e => e.scrollHeight > e.clientHeight + 8) ?? (document.scrollingElement as HTMLElement);
}
async function appControl(a: { action?: string }): Promise<Result> {
  switch (a.action) {
    case 'dark': case 'light': case 'toggle_theme': {
      const { setTheme } = await import('../../components/ThemeToggle');
      const t = a.action === 'toggle_theme' ? (document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark') : a.action;
      await pointAt(find('.topbar .theme-btn, .login-theme'));
      setTheme(t);
      return { ok: true, say: t === 'dark' ? 'Night mode on.' : 'Day mode on.' };
    }
    case 'scroll_auto': case 'scroll_auto_up': {
      // "Scroll karna shuru karo": keep scrolling slowly (down, or up for scroll_auto_up) until "ruko / bas" or the end.
      const el = scrollArea(), dir = a.action === 'scroll_auto_up' ? -1 : 1;
      stopAuto();
      await pointScroll(el, dir, () => {});
      let last = -1;
      const step = () => {
        const end = dir > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 2 : el.scrollTop <= 0;
        if (el.scrollTop === last || end) { autoRaf = 0; return; }
        last = el.scrollTop; el.scrollTop += 2.2 * dir; autoRaf = requestAnimationFrame(step);
      };
      autoRaf = requestAnimationFrame(step);
      for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(ev, stopAuto, { once: true, passive: true });
      return { ok: true, say: `${dir > 0 ? 'Neeche' : 'Upar'} scroll kar rahi hoon. Rokna ho to "ruko" boliye.` };
    }
    case 'scroll_stop':
      stopAuto();
      return { ok: true, say: 'Ruk gaya.' };
    case 'scroll_down': case 'scroll_up': case 'scroll_top': case 'scroll_bottom': {
      stopAuto();
      const el = scrollArea();
      const step = Math.round(el.clientHeight * 0.8);
      const top = a.action === 'scroll_top' ? 0 : a.action === 'scroll_bottom' ? el.scrollHeight : el.scrollTop + (a.action === 'scroll_down' ? step : -step);
      await pointScroll(el, top < el.scrollTop ? -1 : 1, () => el.scrollTo({ top, behavior: 'smooth' }));
      // A short reply ends the turn; an empty one made the model keep scrolling on its own.
      return { ok: true, say: a.action === 'scroll_top' ? 'Upar aa gaya.' : a.action === 'scroll_bottom' ? 'Neeche aa gaya.' : a.action === 'scroll_down' ? 'Neeche kar diya.' : 'Upar kar diya.', done: 'scrolled once; wait for the owner' };
    }
    case 'sound_on': case 'sound_off': {
      await pointAt(find('.orb-sound'));
      localStorage.setItem('sfx', a.action === 'sound_on' ? 'on' : 'off');
      window.dispatchEvent(new Event('sfxchange'));
      return { ok: true, say: a.action === 'sound_on' ? 'Sound on.' : 'Sound band.' };
    }
    case 'close':
      await pointAt(find('.sheet-back [aria-label="Close"], .cam-close, .doc-view [aria-label="Close"]'));
      useStore.setState({ share: null, waOpen: false, camera: 'off', viewDoc: null, call: null });
      return { ok: true, say: 'Band kar diya.' };
    case 'expiry': {
      localStorage.removeItem('expiry-hide');
      await pointAt(find('.expiry-text') ?? find('.rail-item', 'Schemes'));
      useStore.setState({ schemeQuery: '' }); useStore.getState().go('schemes');
      return expiringSchemes({});
    }
    default: return { ok: false, say: 'Kya kholun?' };
  }
}

// ---------- search box: type what the owner said into the page's search ----------
async function searchPage(a: { text?: string; page?: 'schemes' | 'catalog' }): Promise<Result> {
  const text = String(a.text ?? '').trim();
  if (!text) return { ok: false, say: 'Kya search karun?' };
  const st = useStore.getState();
  // Search lives on Schemes and Catalog (products). Stay where the owner is if it has a search box.
  const lc = text.toLowerCase();
  const schemeHits = st.schemes.filter(s => (s.name + ' ' + s.given_by).toLowerCase().includes(lc)).length;
  const productHits = cat().products.filter(p => `${p.name} ${p.brand} ${p.company}`.toLowerCase().includes(lc)).length;
  // Where to search: the page asked for, unless it has nothing and the other page does.
  let want: 'schemes' | 'catalog' = a.page ?? (st.screen === 'schemes' ? 'schemes' : 'catalog');
  if (want === 'schemes' && !schemeHits && productHits) want = 'catalog';
  if (want === 'catalog' && !productHits && schemeHits) want = 'schemes';
  if (st.screen !== want) { await pointAt(find('.rail-item', want === 'schemes' ? 'Schemes' : 'Catalog')); st.go(want); }
  if (want === 'catalog' && !['Products', 'Prices'].includes(useStore.getState().catalogTab)) useStore.setState({ catalogTab: 'Products' });
  await new Promise(r => setTimeout(r, 150));
  const box = find('input.search') as HTMLInputElement | null;
  if (!box) return { ok: false, say: 'Search box nahi mila.' };
  await pointAt(box);
  box.focus();
  // React-controlled input: set through the native setter so onChange fires, one letter at a time.
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  set.call(box, ''); box.dispatchEvent(new Event('input', { bubbles: true }));
  for (let i = 1; i <= text.length; i++) {
    set.call(box, text.slice(0, i)); box.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, Math.min(55, 700 / text.length)));
  }
  box.blur();
  if (want === 'schemes') return { ok: true, say: schemeHits ? `${text}: ${schemeHits} scheme mile.` : `${text} ka koi scheme nahi mila.` };
  return { ok: true, say: productHits ? `${text}: catalog mein ${productHits} products mile.` : `${text} catalog mein nahi mila.` };
}

// ---------- pager: next / previous / page N / rows 51 to 100 ----------
async function changePage(a: { action?: 'next' | 'prev' | 'first' | 'last' | 'goto'; page?: number; row?: number }): Promise<Result> {
  const { pagers } = await import('../../components/Pager');
  const vis = [...pagers].filter(h => { const r = h.el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  if (!vis.length) return { ok: false, say: 'Is page pe aur pages nahi hain.' };
  // The pager nearest the bottom of the screen is the main list on this page.
  const h = vis.sort((x, y) => y.el.getBoundingClientRect().top - x.el.getBoundingClientRect().top)[0];
  let to = h.page;
  if (a.row) to = Math.floor((Number(a.row) - 1) / h.size);
  else if (a.action === 'next') to = h.page + 1;
  else if (a.action === 'prev') to = h.page - 1;
  else if (a.action === 'first') to = 0;
  else if (a.action === 'last') to = h.pages - 1;
  else if (a.page) to = Number(a.page) - 1;
  if (to < 0) return { ok: false, say: 'Ye pehla page hi hai.' };
  if (to > h.pages - 1) return { ok: false, say: `Sirf ${h.pages} page hain, ${h.total} items.` };
  if (to === h.page) return { ok: true, say: `Ye page ${to + 1} hi hai.` };
  // Click the real button when it is there (next / previous / that number), else jump straight.
  h.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  await new Promise(r => setTimeout(r, 200));
  const btn = to === h.page + 1 ? h.el.querySelector<HTMLElement>('[aria-label="Next page"]')
    : to === h.page - 1 ? h.el.querySelector<HTMLElement>('[aria-label="Previous page"]')
    : [...h.el.querySelectorAll<HTMLElement>('.pg')].find(b => b.textContent?.trim() === String(to + 1)) ?? h.el;
  await pointAt(btn);
  h.setPage(to);
  const from = to * h.size + 1, upto = Math.min(h.total, (to + 1) * h.size);
  return { ok: true, say: `Page ${to + 1}: ${from} se ${upto}.` };
}

// ---------- call a supplier / shop ----------
async function callContact(a: { name?: string }): Promise<Result> {
  const c = cat();
  const q = String(a.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!q) return { ok: false, say: 'Kisko call karun?' };
  const all = [...c.suppliers, ...c.shops] as { id: string; name: string; phone?: string }[];
  const hits = all.filter(x => x.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(q));
  if (!hits.length) return { ok: false, say: `${a.name} list mein nahi hai.` };
  if (hits.length > 1) return { ok: false, say: `Kaunsa: ${hits.slice(0, 3).map(x => x.name).join(' ya ')}?` };
  const x = hits[0];
  if (!x.phone) {
    useStore.setState({ catalogTab: 'Suppliers' }); useStore.getState().go('catalog');
    return { ok: false, say: `${x.name} ka number save nahi hai. Number boliye?` };
  }
  useStore.setState({ call: { name: x.name, phone: x.phone } });
  await new Promise(r => setTimeout(r, 150));
  await pointAt(find('.call-btn'), false);
  return { ok: true, say: `${x.name} ka number screen pe hai, hara Call button dabaiye.` };
}

// ---------- expiry ----------
function expiringSchemes(a: { days?: number; detail?: boolean }): Result {
  const days = Math.max(1, Math.min(60, Number(a.days) || 7));
  const list = expiring(days);
  if (!list.length) return { ok: true, say: days === 7 ? 'Is hafte koi scheme khatam nahi ho raha.' : `${days} din mein koi scheme khatam nahi ho raha.` };
  if (list.length <= 2 || a.detail) return { ok: true, say: list.slice(0, 6).map(s => `${s.name}, ${whenWord(s.end_date)}`).join('; ') + ' khatam.' };
  return { ok: true, say: `${list.length} scheme khatam ho rahe hain, sabse pehle ${list[0].name}, ${whenWord(list[0].end_date)}. Sab naam sunaun?` };
}

// ---------- WhatsApp a saved PO ----------
export function poMessage(po: PO, names: { shop: string; supplier: string }) {
  const c = cat();
  const snap = (po.snapshot?.lines ?? []) as { key: string; cost_paise: number | null; chosen: { scheme: { name: string } } | null }[];
  const rows = po.lines.map((l, i) => {
    const p = c.products.find(x => x.id === l.product_id);
    const q = [l.cases && `${l.cases} case`, l.loose && `${l.loose} ${p?.packing === 'Can' ? 'can' : 'btl'}`].filter(Boolean).join(' + ');
    const sc = snap.find(x => x.key === l.key)?.chosen?.scheme.name;
    return `${i + 1}. ${p?.name ?? l.product_id} - ${q}${sc ? ` (scheme: ${sc})` : ''}`;
  });
  const total = snap.reduce((t, x) => t + (x.cost_paise ?? 0), 0);
  const d = new Date(po.po_date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  return [`*Purchase Order - PO ${po.no}*`, `Date: ${d}`, `Shop: ${names.shop}`, `To: ${names.supplier}`, '', ...rows, '', total ? `Total: Rs. ${inr(total).replace('₹', '')}` : '', 'PDF attached. Please confirm.'].filter((x, i, arr) => x !== '' || arr[i - 1] !== '').join('\n').trim();
}

export async function openShare(po: PO) {
  const c = cat();
  const sup = c.suppliers.find(s => s.id === po.supplier_id);
  const names = { shop: c.shops.find(s => s.id === po.shop_id)?.name ?? po.shop_id, supplier: sup?.name ?? po.supplier_id };
  useStore.setState({ share: { po, names, phone: sup?.phone, text: poMessage(po, names) } });
  return { names, phone: sup?.phone };
}

/** WhatsApp button on the saved PO row, when it is on screen. */
const poRowWa = (no?: number) => {
  const row = [...document.querySelectorAll('tr')].find(r => r.querySelector('td')?.textContent?.trim() === `PO ${no}`);
  return (row?.querySelector('button[aria-label="Send on WhatsApp"]') as HTMLElement) ?? null;
};

async function sharePO(a: { numbers?: number[]; last?: boolean; phone?: string }): Promise<Result> {
  const all = await api.pos();
  if (!all.length) return { ok: false, say: 'Abhi koi PO save nahi hai.' };
  const top = Math.max(...all.map(p => p.no ?? 0));
  const no = a.last || !a.numbers?.length ? top : Number(a.numbers[0]);
  const po = all.find(p => p.no === no);
  if (!po) return { ok: false, say: `PO ${no} nahi mila. PO 1 se PO ${top} tak hain.` };
  // A number said with the request is saved on the supplier for next time.
  const digits = String(a.phone ?? '').replace(/\D/g, '');
  if (digits.length >= 10) {
    const sup = cat().suppliers.find(s => s.id === po.supplier_id);
    if (sup) {
      await api.patchNamed('suppliers', sup.id, { phone: digits });
      pushUndo(`${sup.name} ka number`, () => api.patchNamed('suppliers', sup.id, { phone: sup.phone ?? '' }));
      const { refreshData } = await import('../api'); await refreshData();
    }
  }
  const sup = cat().suppliers.find(s => s.id === po.supplier_id);
  // Linked WhatsApp + saved number: send straight away, fully automatic.
  const wa = await api.wa.status().catch(() => null);
  await pointAt(poRowWa(po.no));
  if (wa?.state === 'open' && sup?.phone) {
    const names = { shop: cat().shops.find(s => s.id === po.shop_id)?.name ?? po.shop_id, supplier: sup.name };
    try {
      await api.wa.sendPO(sup.id, await poPdfFile(po, names), poMessage(po, names));
      return { ok: true, say: `PO ${po.no} ${sup.name} ko WhatsApp pe bhej diya.` };
    } catch (e) {
      await openShare(po);
      return { ok: false, say: `Seedha nahi gaya: ${(e as Error).message}. Hara button dabake bhejiye.` };
    }
  }
  const { names, phone } = await openShare(po);
  if (wa?.state === 'open' && !phone) return { ok: false, say: `${names.supplier} ka WhatsApp number boliye, phir main seedha bhej dunga.` };
  const more = a.numbers && a.numbers.length > 1 ? ' Ek baar mein ek PO bhejte hain.' : '';
  return { ok: true, say: `PO ${po.no} ${names.supplier} ke liye tayyar. Hara WhatsApp button dabaiye.${phone ? '' : ' Unka number save nahi hai, chahen to boliye.'}${more}` };
}

// ---------- camera: photo of a scheme letter ----------
async function camera(a: { action?: 'open' | 'capture' | 'close' }): Promise<Result> {
  const st = useStore.getState();
  if (a.action === 'close') { useStore.setState({ camera: 'off' }); return { ok: true, say: 'Camera band.' }; }
  if (a.action !== 'capture') {
    await pointAt(find('.drop.cam'));
    const ok = await cameraReady();
    return ok ? { ok: true, say: 'Camera khul gaya. Letter dikhaiye, phir "photo lo" boliye.' } : { ok: false, say: 'Camera nahi khula. Permission dijiye.' };
  }
  if (!(await cameraReady())) return { ok: false, say: 'Camera nahi khula. Permission dijiye.' };
  if (st.camera === 'off') await new Promise(r => setTimeout(r, 900)); // just opened: let the lens settle
  try {
    const file = await takePhoto();
    useStore.setState({ camera: 'reading' });
    const prev = useStore.getState().draft, docs = useStore.getState().documents;
    const fields = await readSchemeFile(file);
    pushUndo('photo wali entry', () => useStore.setState({ draft: prev, documents: docs }));
    useStore.setState({ camera: 'off' });
    useStore.getState().go('create');
    const s = useStore.getState(), blockers = buildScheme(s.draft, s.catalog ?? { products: [], prices: [], shops: [], suppliers: [] }).blockers;
    const next = blockers.length ? nextAsk(blockers, s.draft, s.catalog!) : 'Save karun?';
    const got = describeFields(fields);
    return { ok: true, say: `${got ? `Photo se bhar diya: ${got}.` : 'Photo se jo mila, bhar diya.'} ${next ?? ''}`.trim() };
  } catch (e) {
    useStore.setState({ camera: 'on' });
    const none = /scheme nahi mila/.test((e as Error).message);
    return { ok: false, say: none ? 'Photo mein scheme nahi dikha. Letter frame mein laake phir "photo lo" boliye.' : 'Photo padh nahi paya. Thoda paas laake, roshni mein, phir "photo lo" boliye.', error: (e as Error).message };
  }
}

// Bulk delete by serial number ("3 se 2010 tak delete"). Two steps: ask with the count and the
// first and last names, delete only on the confirming call for the same range. Undo puts all back.
let pendingRows: string | null = null;
const MAX_DELETE = 10; // safety: a slip of the tongue can't wipe the catalog
async function deleteRows(a: { from?: number; to?: number; this_page?: boolean; confirm?: boolean }): Promise<Result> {
  const st = useStore.getState();
  const { shownProducts } = await import('../../screens/Catalog');
  const onSheet = st.screen === 'catalog' && st.catalogTab === 'Products' && shownProducts.rows;
  const list = onSheet ? shownProducts.rows! : cat().products;
  let from = Math.round(Number(a.from)), to = Math.round(Number(a.to ?? a.from));
  if (a.this_page && onSheet) {
    const { pagers } = await import('../../components/Pager');
    const h = [...pagers].find(x => x.el.getBoundingClientRect().height > 0);
    if (h) { from = h.page * h.size + 1; to = Math.min(h.total, from + h.size - 1); }
    if (to - from + 1 > MAX_DELETE) return { ok: false, say: `Ye page ${to - from + 1} ka hai. Main ek baar mein sirf ${MAX_DELETE} hi delete kar sakti hoon. Jaise ${from} se ${from + MAX_DELETE - 1}?` };
  }
  if (!from || !to) { pendingRows = null; return { ok: false, say: 'Kaunse number se kaunse number tak?' }; }
  if (from > to) [from, to] = [to, from];
  if (from < 1 || to > list.length) { pendingRows = null; return { ok: false, say: `Sirf 1 se ${list.length} tak number hain.` }; }
  if (to - from + 1 > MAX_DELETE) { pendingRows = null; return { ok: false, say: `Main ek baar mein sirf ${MAX_DELETE} hi delete kar sakti hoon. Jaise ${from} se ${from + MAX_DELETE - 1}?` }; }
  const pick = list.slice(from - 1, to);
  const inScheme = new Set(st.schemes.flatMap(s => s.product_ids));
  const go = pick.filter(p => !inScheme.has(p.id));
  if (!go.length) return { ok: false, say: 'Ye sab products kisi scheme mein hain. Pehle scheme hatao.' };
  const key = `${from}-${to}-${go.length}`;
  if (!a.confirm || pendingRows !== key) {
    pendingRows = key;
    if (!onSheet) { st.go('catalog'); useStore.setState({ catalogTab: 'Products' }); }
    const { pagers } = await import('../../components/Pager');
    const h = [...pagers].find(x => x.el.getBoundingClientRect().height > 0);
    if (h) h.setPage(Math.floor((from - 1) / h.size)); // show where the range starts
    markRows(from, to, new Set(pick.flatMap((x, i) => inScheme.has(x.id) ? [from + i] : [])));
    const held = pick.filter(x => inScheme.has(x.id));
    const keptSay = !held.length ? '' : held.length === 1
      ? ` ${held[0].name} scheme mein chal raha hai, wo nahi hatega.`
      : ` ${held.length} products scheme mein chal rahe hain, jaise ${held[0].name}. Wo nahi hatenge.`;
    const names = go.length === 1 ? go[0].name : `pehla ${go[0].name}, aakhri ${go[go.length - 1].name}`;
    return { ok: false, say: `Pakka delete karun: ${from} se ${to}, ${go.length} products? ${names}.${keptSay}` };
  }
  pendingRows = null;
  markRows(0, -1);
  const { removed } = await api.removeProducts(go.map(p => p.id));
  pushUndo(`${removed.length} products delete`, () => api.restoreProducts(removed));
  const { refreshData } = await import('../api'); await refreshData();
  return { ok: true, say: `${removed.length} products hata diye. Galti ho to undo boliye.` };
}

/** Tint the rows about to be deleted (by their serial number) and bring the first into view. */
function markRows(from: number, to: number, keep = new Set<number>()) {
  document.querySelectorAll('tr.vdel').forEach(r => r.classList.remove('vdel'));
  if (to < from) return;
  setTimeout(() => {
    const rows = [...document.querySelectorAll<HTMLTableRowElement>('main tr')].filter(r => {
      const n = Number(r.querySelector('.sr')?.textContent); return n >= from && n <= to && !keep.has(n);
    });
    rows.forEach(r => r.classList.add('vdel'));
    rows[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => rows.forEach(r => r.classList.remove('vdel')), 15_000);
  }, 150);
}
