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
  camera: 'Camera…', undo: 'Wapas kar raha hai…',
};

export async function extraTool(name: string, a: any): Promise<Result | null> {
  switch (name) {
    case 'best_scheme': return bestScheme(a);
    case 'expiring_schemes': return expiringSchemes(a);
    case 'share_po': return await sharePO(a);
    case 'camera': return await camera(a);
    case 'undo': return await undoLast();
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
  const { names, phone } = await openShare(po);
  const more = a.numbers && a.numbers.length > 1 ? ' Ek baar mein ek PO bhejte hain.' : '';
  return { ok: true, say: `PO ${po.no} ${names.supplier} ke liye tayyar. Hara WhatsApp button dabaiye.${phone ? '' : ' Unka number save nahi hai, chahen to boliye.'}${more}` };
}

// ---------- camera: photo of a scheme letter ----------
async function camera(a: { action?: 'open' | 'capture' | 'close' }): Promise<Result> {
  const st = useStore.getState();
  if (a.action === 'close') { useStore.setState({ camera: 'off' }); return { ok: true, say: 'Camera band.' }; }
  if (a.action !== 'capture') {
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
