// Voice tools for the Dukaan page: sales, stock and counts, udhaar book, scheme money, briefing,
// cheapest supplier, dry days / license, excise register. Every write can be undone.
import { useStore, type CatalogData, type ShopTab } from '../store';
import { api, refreshShop } from '../api';
import { matchProducts, whichProduct, notFound, type ProductDesc } from '../../domain/draft';
import { inr } from '../../domain/money';
import { stockOf, lowStock, salesOn, salesValue, khataBalances, claimSummary, reminders, dayWord, iso, addDays, bottleRate } from '../../domain/shop';
import { expiring, whenWord } from '../alerts';
import { pushUndo } from './undo';
import { pointAt, find } from './pointer';
import { gallaTool } from './gallaTools';
import type { Product } from '../../domain/types';

type Result = Record<string, unknown> & { say?: string | null };
const cat = () => useStore.getState().catalog as CatalogData;
const book = async () => useStore.getState().shop ?? (await refreshShop(), useStore.getState().shop!);
const rs = (paise: number) => inr(Math.round(paise)).replace('₹', '') + ' rupaye';
const cs0 = (p: Product) => p.case_sizes[0] ?? 12;
const peti = (n: number, p: Product) => {
  const c = Math.trunc(n / cs0(p)), l = n % cs0(p);
  return [c && `${c} peti`, l && `${l} bottle`].filter(Boolean).join(' ') || '0';
};
const norm = (s?: string) => (s ?? '').trim().toLowerCase();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2027-08-15" -> "15 August" (year only when not this year), as people say it. */
const spoken = (d: string) => { const [y, m, day] = d.split('-').map(Number); return `${day} ${MONTHS[m - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ''}`; };

export const SHOP_ACTIVITY: Record<string, string> = {
  record_sale: 'Bikri likh raha hai…', stock: 'Stock dekh raha hai…', udhaar: 'Udhaar khata…', galla: 'Cash book likh rahi hai…', scheme_money: 'Scheme ka hisaab…',
  briefing: 'Report bana raha hai…', settings: 'Settings…', cheapest_supplier: 'Rate dekh raha hai…', shop_info: 'Likh raha hai…', show_register: 'Register khol raha hai…',
};

/** Open the Dukaan page on a tab, with the pointer, without stealing focus from other work. */
export async function openShop(tab: ShopTab) {
  const st = useStore.getState();
  if (st.screen !== 'shop') { await pointAt(find('.rail-item', 'Dukaan')); st.go('shop'); await new Promise(r => setTimeout(r, 150)); }
  if (st.shopTab !== tab) { await pointAt(find('[role="tab"]', tab)); useStore.setState({ shopTab: tab }); }
}

function product(d: ProductDesc | undefined): Product | string {
  let m = matchProducts(d ?? {}, cat().products);
  if (!m.length && d && (d.type || d.category)) m = matchProducts({ ...d, type: undefined, category: undefined }, cat().products);
  // "Old Monk full" can arrive as Quarter + 750 ml: the ml number is what was said, the size name a guess.
  if (!m.length && d && d.size_name && d.volume_ml) m = matchProducts({ ...d, type: undefined, category: undefined, size_name: undefined }, cat().products);
  if (m.length === 1) return m[0];
  return m.length ? whichProduct(m) : notFound(d ?? {}, cat().products);
}
const units = (p: Product, a: { cases?: number; bottles?: number }) => Math.round((Number(a.cases) || 0) * cs0(p) + (Number(a.bottles) || 0));

export async function shopTool(name: string, a: any): Promise<Result | null> {
  switch (name) {
    case 'record_sale': return recordSale(a);
    case 'stock': return stock(a);
    case 'udhaar': return udhaar(a);
    case 'galla': return gallaTool(a);
    case 'scheme_money': return schemeMoney(a);
    case 'briefing': await openShop('Aaj'); return { ok: true, say: await briefingText(true) };
    case 'cheapest_supplier': return cheapest(a);
    case 'rate_sales': return rateSales(a);
    case 'shop_info': return shopInfo(a);
    case 'settings': return settingsTool(a);
    case 'staff': return staffTool(a);
    case 'show_register': {
      const date = a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : iso();
      useStore.setState({ registerDate: date });
      await openShop('Register');
      if (a.print) { const { registerPdf } = await import('../shopPdf'); await registerPdf(date); }
      return { ok: true, say: `${date === iso() ? 'Aaj' : spoken(date)} ka register ${a.print ? 'PDF download ho gaya.' : 'khul gaya.'}` };
    }
  }
  return null;
}

// ---------- sales ----------
async function recordSale(a: { items?: { product?: ProductDesc; cases?: number; bottles?: number }[]; day?: 'today' | 'yesterday' }): Promise<Result> {
  const items = a.items ?? [];
  if (!items.length) return { ok: false, say: 'Kya bika aur kitna?' };
  const date = a.day === 'yesterday' ? addDays(iso(), -1) : iso();
  const rows: { product_id: string; units: number; kind: 'sale'; date: string }[] = [];
  const said: string[] = [];
  for (const it of items) {
    const p = product(it.product);
    if (typeof p === 'string') return { ok: false, say: p };
    const n = units(p, it);
    if (!n) return { ok: false, say: `${p.name} kitna bika: peti ya bottle?` };
    rows.push({ product_id: p.id, units: -n, kind: 'sale', date });
    said.push(`${p.name} ${peti(n, p)}`);
  }
  const { rows: made } = await api.shop.addMoves(rows);
  pushUndo('bikri', () => api.shop.delMoves(made.map(r => r.id)));
  await refreshShop();
  await openShop('Aaj');
  // Warn at once if something just went low.
  const low = lowStock(useStore.getState().shop!.moves, cat().products).filter(x => rows.some(r => r.product_id === x.p.id));
  const warn = !low.length ? '' : low[0].n <= 0 ? ` ${low[0].p.name} ka stock khatam dikh raha hai, ginti bata dijiye.` : ` ${low[0].p.name} sirf ${peti(low[0].n, low[0].p)} bacha, order karun?`;
  return { ok: true, say: `Likh liya: ${said.join(', ')}.${warn}` };
}

// ---------- stock ----------
/** Goods arrived without a PO ("50 peti Blenders Pride aaya, stock mein daalo"): add them to stock. */
async function receive(a: { product?: ProductDesc; cases?: number; bottles?: number; items?: { product?: ProductDesc; cases?: number; bottles?: number }[] }): Promise<Result> {
  const items = a.items?.length ? a.items : a.product ? [{ product: a.product, cases: a.cases, bottles: a.bottles }] : [];
  if (!items.length) return { ok: false, say: 'Kaunsa maal aaya, kitni peti?' };
  const rows: { product_id: string; units: number; kind: 'buy'; date: string; note: string }[] = [];
  const said: string[] = [];
  for (const it of items) {
    const p = product(it.product);
    if (typeof p === 'string') return { ok: false, say: p };
    const n = units(p, it);
    if (!n) return { ok: false, say: `${p.name} kitna aaya: peti ya bottle?` };
    rows.push({ product_id: p.id, units: n, kind: 'buy', date: iso(), note: 'bina PO' });
    said.push(`${p.name} ${peti(n, p)}`);
  }
  const { rows: made } = await api.shop.addMoves(rows);
  pushUndo('aaya maal hata', () => api.shop.delMoves(made.map(r => r.id)));
  await refreshShop(); await openShop('Stock');
  return { ok: true, say: `Stock mein daal diya: ${said.join(', ')}.` };
}

async function stock(a: { action?: string; product?: ProductDesc; cases?: number; bottles?: number; po_no?: number; items?: { product?: ProductDesc; cases?: number; bottles?: number }[] }): Promise<Result> {
  const shop = await book();
  const st = stockOf(shop.moves);
  switch (a.action) {
    case 'low': {
      await openShop('Stock');
      const low = lowStock(shop.moves, cat().products);
      if (!low.length) return { ok: true, say: 'Sab stock theek hai.' };
      return { ok: true, say: `${low.length} cheez kam hain: ${low.slice(0, 4).map(x => `${x.p.name} ${x.n <= 0 ? 'khatam' : peti(x.n, x.p)}`).join(', ')}.` };
    }
    case 'receive': return receive(a);
    case 'receive_po': {
      const pos = await api.pos();
      const po = a.po_no ? pos.find(p => p.no === Number(a.po_no)) : pos.find(p => !shop.received.includes(p.id));
      // "Maal aaya" with products named (no PO number): straight into stock unless the waiting PO has exactly those products.
      if (!a.po_no && (a.product || a.items?.length)) {
        const named = (a.items?.length ? a.items.map(i => i.product) : [a.product]).map(x => product(x));
        if (!po || named.some(x => typeof x === 'string' || !po.lines.some(l => l.product_id === x.id))) return receive(a);
      }
      if (!po) return { ok: false, say: a.po_no ? `PO ${a.po_no} nahi mila.` : 'Koi PO baaki nahi.' };
      try {
        const { rows } = await api.shop.receivePO(po.id);
        pushUndo(`PO ${po.no} ka maal hata`, () => api.shop.delMoves(rows.map(r => r.id)));
        await refreshShop(); await openShop('Stock');
        const free = rows.filter(r => r.note === 'free').reduce((s, r) => s + r.units, 0);
        return { ok: true, say: `PO ${po.no} ka maal stock mein: ${rows.reduce((s, r) => s + r.units, 0)} bottle${free ? `, ${free} free ke saath` : ''}.` };
      } catch (e) { return { ok: false, say: (e as Error).message }; }
    }
    case 'count': case 'opening': {
      const p = product(a.product);
      if (typeof p === 'string') return { ok: false, say: p };
      if (a.cases == null && a.bottles == null) return { ok: false, say: `${p.name} abhi kitna hai?` };
      const counted = units(p, a), expected = st.get(p.id) ?? 0, diff = counted - expected;
      const first = !st.has(p.id) || a.action === 'opening';
      const { rows } = await api.shop.addMoves([{ product_id: p.id, units: diff, kind: first ? 'open' : 'count', expected, date: iso() }]);
      pushUndo(`${p.name} ki ginti hata`, () => api.shop.delMoves(rows.map(r => r.id)));
      await refreshShop(); await openShop('Stock');
      if (first) return { ok: true, say: `${p.name}: ${peti(counted, p)} likh liya.` };
      if (diff < 0) return { ok: true, say: `Dhyan do: ${p.name} ${-diff} bottle kam hai. Hona tha ${peti(expected, p)}, mila ${peti(counted, p)}.` };
      if (diff > 0) return { ok: true, say: `${p.name} ${diff} bottle zyada mila. Stock theek kar diya.` };
      return { ok: true, say: `${p.name} ki ginti barabar hai: ${peti(counted, p)}.` };
    }
    default: { // check
      if (!a.product) { await openShop('Stock'); return { ok: true, say: `${st.size} products ka stock likha hai.` }; }
      const p = product(a.product);
      if (typeof p === 'string') return { ok: false, say: p };
      await openShop('Stock');
      if (!st.has(p.id)) return { ok: true, say: `${p.name} ka stock abhi likha nahi. Ginti bata dijiye.` };
      return { ok: true, say: `${p.name}: ${peti(Math.max(0, st.get(p.id)!), p)} hai.` };
    }
  }
}

// ---------- udhaar ----------
async function udhaar(a: { action?: string; name?: string; amount?: number; phone?: string }): Promise<Result> {
  const shop = await book();
  const list = khataBalances(shop.khata);
  const who = (n?: string) => list.find(k => norm(k.name) === norm(n)) ?? list.find(k => norm(k.name).includes(norm(n)) && norm(n).length > 2);
  switch (a.action) {
    case 'give': case 'got': {
      if (!a.name) return { ok: false, say: 'Kiska naam?' };
      const amt = Number(a.amount);
      if (!(amt > 0)) return { ok: false, say: 'Kitne rupaye?' };
      const name = who(a.name)?.name ?? a.name.trim();
      const phone = String(a.phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if (phone && !/^[6-9]\d{9}$/.test(phone)) return { ok: false, say: 'Number 10 digit ka chahiye.' };
      const e = await api.shop.addKhata({ name, amount_paise: Math.round(amt * 100), kind: a.action, ...(phone ? { phone } : {}) });
      pushUndo(`${name} ka udhaar hata`, () => api.shop.delKhata(e.id));
      await refreshShop(); await openShop('Udhaar');
      const due = khataBalances(useStore.getState().shop!.khata).find(k => norm(k.name) === norm(name))?.due ?? 0;
      return { ok: true, say: `${name}: ${a.action === 'give' ? 'udhaar' : 'jama'} ${rs(amt * 100)}. Ab baaki ${rs(Math.max(0, due))}.` };
    }
    case 'remind': {
      const k = who(a.name);
      if (!k) return { ok: false, say: `${a.name ?? 'Unka'} udhaar khata mein nahi hai.` };
      if (k.due <= 0) return { ok: true, say: `${k.name} ka kuch baaki nahi.` };
      if (a.phone) {
        const d = String(a.phone).replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
        // A run of the same digit at the end is almost always padding, not a real number.
        if (!/^[6-9]\d{9}$/.test(d) || /(\d)\1{4,}$/.test(d)) return { ok: false, say: `Number poora 10 digit ka boliye, ek ek karke.` };
        await api.shop.khataPhone(k.name, d);
        await refreshShop();
        k.phone = `91${d}`;
      }
      if (!k.phone) return { ok: false, say: `${k.name} ka number bataiye.` };
      const { reminderText } = await import('../../screens/Shop');
      try { await api.shop.remind(k.phone, reminderText(k.name, k.due)); return { ok: true, say: `${k.name} ko WhatsApp pe yaad dila diya.` }; }
      catch (e) { return { ok: false, say: `Nahi gaya: ${(e as Error).message}.` }; }
    }
    case 'statement': {
      const k = who(a.name);
      if (!k) return { ok: false, say: `${a.name ?? 'Kiska'} statement? Naam bataiye.` };
      await openShop('Udhaar');
      const { khataPdf } = await import('../shopPdf');
      await khataPdf(k.name);
      return { ok: true, say: `${k.name} ka statement PDF download ho gaya.` };
    }
    case 'balance': {
      if (!a.name?.trim()) return udhaar({ action: 'list' }); // "kitna udhaar baaki?" = everyone
      const k = who(a.name);
      await openShop('Udhaar');
      if (!k) return { ok: false, say: `${a.name ?? 'Unka'} udhaar khata mein nahi hai.` };
      return { ok: true, say: `${k.name} ka ${rs(Math.max(0, k.due))} baaki hai.` };
    }
    default: { // list
      await openShop('Udhaar');
      const due = list.filter(k => k.due > 0);
      if (!due.length) return { ok: true, say: 'Kisi ka udhaar baaki nahi.' };
      return { ok: true, say: `${due.length} logon ka ${rs(due.reduce((s, k) => s + k.due, 0))} baaki. Sabse zyada ${due[0].name} ${rs(due[0].due)}.` };
    }
  }
}

// ---------- scheme money ----------
function supplierId(name?: string) {
  const n = norm(name), list = cat().suppliers;
  return n ? (list.find(s => norm(s.name) === n) ?? list.find(s => norm(s.name).includes(n) || n.includes(norm(s.name).split(' ')[0])))?.id : undefined;
}
async function schemeMoney(a: { action?: string; supplier?: string; amount?: number }): Promise<Result> {
  const shop = await book();
  const rows = claimSummary(shop.owed, shop.claims);
  const name = (id: string) => cat().suppliers.find(s => s.id === id)?.name ?? id;
  if (a.action === 'received') {
    const id = supplierId(a.supplier);
    if (!id) return { ok: false, say: 'Kis supplier se mila?' };
    const amt = Number(a.amount);
    if (!(amt > 0)) return { ok: false, say: 'Kitne rupaye mile?' };
    const c = await api.shop.addClaim({ supplier_id: id, amount_paise: Math.round(amt * 100) });
    pushUndo(`${name(id)} ka scheme paisa hata`, () => api.shop.delClaim(c.id));
    await refreshShop(); await openShop('Scheme paisa');
    const due = claimSummary(useStore.getState().shop!.owed, useStore.getState().shop!.claims).find(r => r.supplier_id === id)?.due ?? 0;
    return { ok: true, say: `${name(id)} se ${rs(amt * 100)} mila. Ab ${due > 0 ? `${rs(due)} baaki` : 'kuch baaki nahi'}.` };
  }
  if (a.action === 'letter') {
    const id = supplierId(a.supplier);
    if (!id) return { ok: false, say: 'Kis supplier ka claim letter?' };
    await openShop('Scheme paisa');
    try { const { claimPdf } = await import('../shopPdf'); await claimPdf(id); }
    catch (e) { return { ok: false, say: (e as Error).message }; }
    return { ok: true, say: `${name(id)} ka claim letter PDF download ho gaya.` };
  }
  await openShop('Scheme paisa');
  if (a.supplier) {
    const id = supplierId(a.supplier);
    const r = rows.find(x => x.supplier_id === id);
    if (!id) return { ok: false, say: `${a.supplier} supplier nahi mila.` };
    if (!r || r.due <= 0) return { ok: true, say: `${name(id)} ka scheme ka kuch baaki nahi.` };
    return { ok: true, say: `${name(id)} ka ${rs(r.due)} baaki hai, ${r.items.length} scheme ka.${r.free ? ` ${r.free} free maal bhi.` : ''}` };
  }
  const due = rows.filter(r => r.due > 0);
  if (!due.length) return { ok: true, say: 'Kisi supplier ka scheme paisa baaki nahi.' };
  return { ok: true, say: `Kul ${rs(due.reduce((s, r) => s + r.due, 0))} scheme ka paisa baaki. Sabse zyada ${name(due[0].supplier_id)} ${rs(due[0].due)}.` };
}

// ---------- briefing ----------
/** Short spoken report: yesterday's sales, low stock, money due, schemes ending, dry day, license. */
export async function briefingText(full = false): Promise<string> {
  const shop = useStore.getState().shop ?? await api.shop.get().catch(() => null);
  const c = cat();
  if (!shop || !c) return 'Abhi report nahi bani.';
  const yday = salesOn(shop.moves, addDays(iso(), -1)), today = salesOn(shop.moves, iso());
  const low = lowStock(shop.moves, c.products);
  const claims = claimSummary(shop.owed, shop.claims).filter(r => r.due > 0);
  const khata = khataBalances(shop.khata).filter(k => k.due > 0);
  const { dry, lic } = reminders(shop.info);
  const soon = expiring(7);
  const parts = [
    yday.size && `Kal ${rs(salesValue(yday, c.prices))} ka maal bika.`,
    full && today.size && `Aaj abhi tak ${rs(salesValue(today, c.prices))}.`,
    dry && `${dayWord(dry) === 'aaj' ? 'Aaj' : dayWord(dry)[0].toUpperCase() + dayWord(dry).slice(1)} dry day hai, stock bhar lo.`,
    low.length && `${low[0].p.name} kam hai${low.length > 1 ? `, aur ${low.length - 1} cheez` : ''}.`,
    soon.length && `${soon.length} scheme ${whenWord(soon[0].end_date)} khatam.`,
    claims.length && `Scheme ka ${rs(claims.reduce((s, r) => s + r.due, 0))} lena baaki.`,
    (full || khata.length > 0) && khata.length && `Udhaar ${rs(khata.reduce((s, k) => s + k.due, 0))} baaki.`,
    lic && `License ${dayWord(lic)} khatam ho raha hai.`,
  ].filter(Boolean) as string[];
  return parts.length ? parts.slice(0, full ? 8 : 3).join(' ') : 'Sab theek hai, koi zaroori baat nahi.';
}

// ---------- rate / sales: say the number (owner) ----------
async function rateSales(a: { action?: string; product?: ProductDesc; date?: string }): Promise<Result> {
  const c = cat();
  if (a.action === 'rate') {
    const p = product(a.product);
    if (typeof p === 'string') return { ok: false, say: p };
    const rows = c.prices.filter(x => x.product_id === p.id && x.supplier_id === 'central').sort((x, y) => x.case_size - y.case_size);
    if (!rows.length) return { ok: true, say: `${p.name} ka rate catalog mein nahi hai. Rate boliye, likh deti hoon.` };
    const r = rows[0];
    const parts = [r.bottle_paise != null && `bottle ${rs(r.bottle_paise)}`, r.case_paise != null && `peti (${r.case_size}) ${rs(r.case_paise)}`].filter(Boolean);
    return { ok: true, say: `${p.name}: ${parts.join(', ')}.` };
  }
  const shop = useStore.getState().shop ?? await api.shop.get();
  const date = a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : iso();
  const sold = salesOn(shop.moves, date);
  const word = dayWord(date);
  const when = word === 'aaj' ? 'Aaj' : word === 'kal' ? 'Kal' : date;
  if (!sold.size) return { ok: true, say: `${when} ${word === 'aaj' ? 'abhi tak ' : ''}kuch nahi bika.` };
  const bottles = [...sold.values()].reduce((s, n) => s + n, 0);
  return { ok: true, say: `${when} ${bottles} bottle bika, ${rs(salesValue(sold, c.prices))} ka.` };
}

// ---------- cheapest supplier ----------
async function cheapest(a: { product?: ProductDesc }): Promise<Result> {
  const p = product(a.product);
  if (typeof p === 'string') return { ok: false, say: p };
  const c = cat();
  const offers = c.suppliers.map(s => ({ s, rate: bottleRate(c.prices.filter(x => x.supplier_id === s.id), p.id, s.id) })).filter(x => x.rate != null) as { s: { name: string }; rate: number }[];
  if (!offers.length) {
    const central = bottleRate(c.prices, p.id);
    return { ok: true, say: central ? `${p.name} ka sirf central rate hai: ${rs(central)} bottle. Supplier ke rate daal do to compare karungi.` : `${p.name} ka rate kisi supplier ka nahi hai.` };
  }
  offers.sort((x, y) => x.rate - y.rate);
  const best = offers[0], next = offers[1];
  return { ok: true, say: `${p.name} sabse sasta ${best.s.name} se: ${rs(best.rate)} bottle.${next ? ` ${next.s.name} ${rs(next.rate)}, ${rs(next.rate - best.rate)} mehenga.` : ''} Scheme ke saath dekhna ho to best scheme puchiye.` };
}

// ---------- license, dry days ----------
async function shopInfo(a: { action?: string; date?: string; license_no?: string }): Promise<Result> {
  const shop = await book();
  const ok = (d?: string) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const prev = shop.info;
  const save = async (p: Parameters<typeof api.shop.setInfo>[0], label: string) => {
    await api.shop.setInfo(p);
    pushUndo(label, () => api.shop.setInfo({ license_no: prev.license_no ?? '', license_expiry: prev.license_expiry ?? '', dry_days: prev.dry_days }));
    await refreshShop(); await openShop('License');
  };
  switch (a.action) {
    case 'add_dry_day':
      if (!ok(a.date)) return { ok: false, say: 'Kaunsi date?' };
      await save({ dry_days: [...prev.dry_days, a.date!] }, 'dry day');
      return { ok: true, say: `${spoken(a.date!)} dry day likh liya. Ek din pehle yaad dilaungi.` };
    case 'remove_dry_day':
      if (!ok(a.date) || !prev.dry_days.includes(a.date!)) return { ok: false, say: 'Ye dry day list mein nahi hai.' };
      await save({ dry_days: prev.dry_days.filter(d => d !== a.date) }, 'dry day hata');
      return { ok: true, say: `${spoken(a.date!)} hata diya.` };
    case 'set_license':
      if (!ok(a.date) && !a.license_no) return { ok: false, say: 'License kab khatam hota hai?' };
      await save({ ...(ok(a.date) ? { license_expiry: a.date } : {}), ...(a.license_no ? { license_no: a.license_no } : {}) }, 'license badlav');
      return { ok: true, say: `License likh liya${ok(a.date) ? `: ${spoken(a.date!)} tak` : ''}. 30 din pehle yaad dilaungi.` };
    default: { // dry_days: what's coming
      await openShop('License');
      const next = prev.dry_days.filter(d => d >= iso());
      const lic = prev.license_expiry ? ` License ${spoken(prev.license_expiry)} tak.` : '';
      return { ok: true, say: next.length ? `Agla dry day ${dayWord(next[0])}: ${spoken(next[0])}.${lic}` : `Koi dry day nahi likha.${lic}` };
    }
  }
}

// ---------- settings: profile, orb look, language, voice ----------
/** "Raju ko staff mein jodo, password ...", "Raju ko staff se hatao", "staff kaun kaun hai". Owner only. */
async function staffTool(a: { action?: string; name?: string; username?: string; password?: string }): Promise<Result> {
  const st = useStore.getState();
  if (st.screen !== 'settings') { await pointAt(find('.rail-item', 'Settings')); st.go('settings'); await new Promise(r => setTimeout(r, 150)); }
  if (useStore.getState().settingsTab !== 'Staff') await pointAt(find('[role="tab"]', 'Staff'));
  useStore.setState({ settingsTab: 'Staff' });
  const { auth } = await import('../api');
  const list = await auth.staff();
  const who = (n?: string) => { const v = norm(n); return v ? list.filter(s => norm(s.name).includes(v) || s.username === v.replace(/\s+/g, '')) : []; };
  const done = (l: typeof list) => { window.dispatchEvent(new Event('staff-changed')); return l; };
  switch (a.action) {
    case 'add': {
      const name = (a.name ?? '').trim();
      const username = (a.username || name).toLowerCase().replace(/\s+/g, '');
      if (!name) return { ok: false, say: 'Staff ka naam boliye.' };
      if (!a.password || a.password.length < 6) return { ok: false, say: `${name} ka password boliye, kam se kam 6 akshar.` };
      done(await auth.addStaff({ name, username, password: a.password }));
      return { ok: true, say: `${name} ko staff mein jod diya. Username ${username}. Woh mobile app se sign in karenge.` };
    }
    case 'remove': {
      const m = who(a.name || a.username);
      if (!m.length) return { ok: false, say: `${a.name || a.username || 'Ye'} staff list mein nahi hai.` };
      if (m.length > 1) return { ok: false, say: `Kaunsa: ${m.map(s => s.name).join(', ')}?` };
      done(await auth.removeStaff(m[0].username));
      return { ok: true, say: `${m[0].name} ko staff se hata diya.` };
    }
    default:
      return { ok: true, say: list.length ? `${list.length} staff: ${list.map(s => s.name).join(', ')}.` : 'Abhi koi staff nahi hai. Naam aur password boliye, jod deti hoon.' };
  }
}

export async function settingsTool(a: { action?: string; value?: string; phone?: string; role?: string }): Promise<Result> {
  const { LANGS, ORB_COLORS, VOICES } = await import('../../domain/profile');
  const st = useStore.getState(), pr = st.profile;
  const v = norm(a.value);
  const open = async (tab: 'Profile' | 'Orb' | 'Bhasha' | 'WhatsApp' | 'Uploads') => {
    if (st.screen !== 'settings') { await pointAt(find('.rail-item', 'Settings')); st.go('settings'); await new Promise(r => setTimeout(r, 150)); }
    if (useStore.getState().settingsTab !== tab) await pointAt(find('[role="tab"]', tab)); // the pointer clicks the tab too
    useStore.setState({ settingsTab: tab });
  };
  const set = async (p: Parameters<typeof api.profile.set>[0], label: string) => {
    const prev = { ...pr, orb: { ...pr.orb } };
    useStore.setState({ profile: await api.profile.set(p) });
    pushUndo(label, async () => useStore.setState({ profile: await api.profile.set(prev) }));
  };
  switch (a.action) {
    case 'language': {
      const l = LANGS.find(x => v.includes(x.id) || v.includes(x.native.toLowerCase()) || (x.id === 'marathi' && v.includes('मराठी')) || (x.id === 'hindi' && v.includes('हिंदी')));
      if (!l) return { ok: false, say: 'Kaunsi bhasha: Hinglish, Hindi ya Marathi?' };
      if (l.id === pr.lang) return { ok: true, say: `Bhasha pehle se ${l.label} hai.` };
      await open('Bhasha'); await set({ lang: l.id }, 'bhasha');
      restartVoice();
      return { ok: true, say: `Theek hai, ab ${l.label} mein baat karungi. Ek second.` };
    }
    case 'voice': {
      const x = VOICES.find(y => v.includes(y.id.toLowerCase())) ?? (/(aadmi|male|mard|ladka)/.test(v) ? VOICES.find(y => y.id === 'Puck') : /(aurat|female|ladki)/.test(v) ? VOICES.find(y => y.id === 'Aoede') : undefined);
      if (!x) return { ok: false, say: 'Aadmi ki awaaz ya aurat ki?' };
      await open('Orb'); await set({ voice: x.id }, 'awaaz');
      restartVoice();
      return { ok: true, say: 'Awaaz badal rahi hoon. Ek second.' };
    }
    case 'robot': {
      // "robot awaaz medium karo" / "thoda robot" / "normal awaaz": the robot colour on her voice, heard at once
      const lv = /(normal|saadi|sadi|band|off|insaan)/.test(v) ? 0 : /(strong|zyada|full|pura|poora|tez)/.test(v) ? 1
        : /(medium|beech|madhyam)/.test(v) ? 0.6 : /(light|thoda|halka|kam)/.test(v) ? 0.3 : null;
      if (lv == null) return { ok: false, say: 'Normal, light, medium ya strong?' };
      await set({ robot: lv }, 'robot awaaz');
      return { ok: true, say: lv ? `Robot awaaz ${['', 'light', 'medium', 'strong'][[0, 0.3, 0.6, 1].indexOf(lv)]} kar di.` : 'Normal awaaz kar di.' };
    }
    case 'orb_color': {
      const words: Record<string, string> = { hara: 'emerald', green: 'emerald', neela: 'ocean', blue: 'ocean', samundar: 'ocean', laal: 'sunset', red: 'sunset', orange: 'sunset', narangi: 'sunset', sham: 'sunset', sona: 'gold', sunehra: 'gold', gold: 'gold', peela: 'gold', yellow: 'gold', gulabi: 'rose', pink: 'rose', baingani: 'aurora', purple: 'aurora', aurora: 'aurora', pehle: 'aurora', default: 'aurora' };
      const id = Object.entries(words).find(([w]) => v.includes(w))?.[1] ?? ORB_COLORS.find(c => v.includes(c.id))?.id;
      if (!id) return { ok: false, say: `Kaunsa rang: ${ORB_COLORS.map(c => c.label).join(', ')}?` };
      await open('Orb'); await set({ orb: { color: id as never } }, 'orb ka rang');
      return { ok: true, say: `Orb ${ORB_COLORS.find(c => c.id === id)!.label} rang ka kar diya.` };
    }
    case 'orb_size': {
      const order = ['s', 'm', 'l'] as const, i = order.indexOf(pr.orb.size);
      const size = /(chhota|small|kam|chota)/.test(v) ? (/(aur|thoda)/.test(v) ? order[Math.max(0, i - 1)] : 's')
        : /(bada|big|large|zyada)/.test(v) ? (/(aur|thoda)/.test(v) ? order[Math.min(2, i + 1)] : 'l') : /(beech|medium|normal|pehle)/.test(v) ? 'm' : null;
      if (!size) return { ok: false, say: 'Chhota, beech ka ya bada?' };
      await open('Orb'); await set({ orb: { size } }, 'orb ka size');
      return { ok: true, say: `Orb ${size === 's' ? 'chhota' : size === 'm' ? 'beech ka' : 'bada'} kar diya.` };
    }
    case 'ring': {
      const on = !/(band|off|hatao|nahi)/.test(v);
      await open('Orb'); await set({ orb: { ring: on } }, 'orb ki lehar');
      return { ok: true, say: on ? 'Lehar chalu kar di.' : 'Lehar band kar di.' };
    }
    case 'wa_add': case 'wa_remove': {
      const d = String(a.phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if (a.action === 'wa_remove') {
        const x = pr.wa_allowed.find(u => (d && u.phone === d) || (v && norm(u.name) === v));
        if (!x) return { ok: false, say: 'Ye number WhatsApp AI list mein nahi hai.' };
        await set({ wa_allowed: pr.wa_allowed.filter(u => u !== x) }, 'WhatsApp AI list');
        return { ok: true, say: `${x.name} ko WhatsApp AI se hata diya.` };
      }
      if (!a.value?.trim()) return { ok: false, say: 'Unka naam?' };
      if (!/^[6-9]\d{9}$/.test(d) || /(\d)\1{4,}$/.test(d)) return { ok: false, say: 'Number poora 10 digit ka boliye.' };
      if (pr.wa_allowed.some(u => u.phone === d)) return { ok: true, say: 'Ye number pehle se list mein hai.' };
      useStore.setState({ settingsTab: 'WhatsApp' }); await open('WhatsApp' as never);
      await set({ wa_allowed: [...pr.wa_allowed, { name: a.value.trim(), phone: d, role: a.role === 'owner' ? 'owner' : 'staff' }] }, 'WhatsApp AI list');
      return { ok: true, say: `${a.value.trim()} ab WhatsApp pe FreeDive se baat kar sakte hain${a.role === 'owner' ? '' : ': bikri, stock aur maal'}.` };
    }
    case 'owner_name': case 'shop_name': case 'city': case 'phone': case 'whatsapp': case 'email': case 'address': case 'pincode':
    case 'state': case 'shop_type': case 'license_type': case 'gstin': case 'pan': case 'upi': case 'open_time': case 'close_time': {
      const val = a.value?.trim() ?? '';
      if (!val) return { ok: false, say: 'Kya likhun?' };
      const digits = val.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if ((a.action === 'phone' || a.action === 'whatsapp') && !/^[6-9]\d{9}$/.test(digits)) return { ok: false, say: 'Number 10 digit ka chahiye.' };
      if (a.action === 'pincode' && !/^\d{6}$/.test(digits)) return { ok: false, say: 'Pincode 6 digit ka hota hai.' };
      if (a.action === 'upi' && !/^[\w.-]+@[\w]+$/.test(val.replace(/\s/g, ''))) return { ok: false, say: 'UPI ID aise hota hai: naam@ybl. Phir se boliye.' };
      if (a.action === 'gstin' && !/^[0-9A-Z]{15}$/.test(val.toUpperCase().replace(/\s/g, ''))) return { ok: false, say: 'GSTIN 15 akshar ka hota hai. Phir se boliye.' };
      if ((a.action === 'open_time' || a.action === 'close_time') && !/^\d{2}:\d{2}$/.test(val)) return { ok: false, say: 'Kitne baje?' };
      await open('Profile'); await set({ [a.action]: val }, 'profile badlav');
      const what: Record<string, string> = { owner_name: 'Naam', shop_name: 'Dukaan ka naam', city: 'Shehar', phone: 'Mobile number', whatsapp: 'WhatsApp number', email: 'Email',
        address: 'Pata', pincode: 'Pincode', state: 'Rajya', shop_type: 'Dukaan ka prakar', license_type: 'License type', gstin: 'GSTIN', pan: 'PAN', upi: 'UPI ID', open_time: 'Khulne ka time', close_time: 'Band hone ka time' };
      return { ok: true, say: `${what[a.action]} likh liya: ${val}.` };
    }
    default: {
      const tab = /(upload|itihas|history|photo kisne|kisne upload)/.test(v) ? 'Uploads' : /whatsapp/.test(v) ? 'WhatsApp' : /(orb|rang|awaaz|voice|size|lehar)/.test(v) ? 'Orb' : /(bhasha|language|भाषा)/.test(v) ? 'Bhasha' : 'Profile';
      await open(tab);
      return { ok: true, say: v ? `${tab} khul gaya.` : 'Settings khul gaya.' };
    }
  }
}

/** Language / voice are fixed when a call starts: hang up once she has finished speaking, then call back. */
function restartVoice() {
  setTimeout(async () => {
    const { rt } = await import('../realtime');
    for (let i = 0; i < 50; i++) {
      const v = useStore.getState().voice;
      if (v !== 'speaking' && v !== 'thinking') break;
      await new Promise(r => setTimeout(r, 300));
    }
    void rt.switchVoice(); // same conversation on a new line with the new voice / language
  }, 300);
}
