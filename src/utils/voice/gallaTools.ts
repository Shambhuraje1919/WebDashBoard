// Voice tool for the Galla page (daily cash book): write money lines, opening, note count, Extra reason,
// say totals, open a line, delete, Excel, close the day. Opens the Galla page so the speaker sees it written.
import { useStore } from '../store';
import { api, refreshGalla } from '../api';
import { pushUndo } from './undo';
import { pointAt, find } from './pointer';
import { HEADS, HEAD_KEYS, statement, inr, type Head, type GallaData } from '../../domain/galla';

type Result = Record<string, unknown> & { say?: string | null };
type Item = { head?: string; text?: string; amount?: number };
const rs = (p: number) => `${p < 0 ? 'minus ' : ''}${inr(Math.abs(p))}`; // spoken: the minus must be heard
// The same add twice within this time is one entry heard twice (the owner repeated it while she was slow).
const SAME_ADD_MS = 20_000;
// Gemini sometimes sends one sentence as two calls worded differently ("Counter sale" / "Dedh lakh counter"):
// same lines and amounts this soon is the same entry, but only when neither names a real particular
// (the text is just the line's name). "nashta 100" then "stationery bill 100" are two entries.
const SAME_AMOUNT_MS = 8_000;
let lastAdd: { key: string; amounts: string | null; at: number } | null = null;
const headOf = (k?: string): Head | null => (k ? (HEAD_KEYS as Record<string, Head>)[k.trim().toLowerCase()] ?? (Number(k) >= 1 && Number(k) <= 8 ? Number(k) as Head : null) : null);

async function open(head?: Head) {
  const st = useStore.getState();
  if (st.screen !== 'galla') { await pointAt(find('.rail-item', 'Cash Book')); st.go('galla'); await new Promise(r => setTimeout(r, 150)); }
  // adding to / showing a line opens its group (B receipts 1-4, C payments 5-8) and its entries
  if (head) useStore.setState({ gallaHead: head, gallaCount: false });
}
async function data(): Promise<GallaData> {
  const g = useStore.getState().galla;
  return g && g.date === useStore.getState().gallaDate ? g : refreshGalla();
}
// The line names as the page shows them (the T on the Cash Book page).
const LABEL: Record<Head, string> = { 1: 'Wholesale', 2: 'Countersale', 3: 'Receipt', 4: 'Receipt', 5: 'Expense', 6: 'Card/Online', 7: 'O/S', 8: 'Cash' };
/** Only when asked ("kitna hona chahiye / closing / extra?"): "Hona chahiye 26,614. 16,761 extra." No questions back. */
function tail(g: GallaData) {
  const s = statement(g);
  if (s.diff == null || !s.diff) return `Hona chahiye ${rs(s.closing)}.${s.diff === 0 ? ' Barabar.' : ''}`;
  return `Hona chahiye ${rs(s.closing)}. ${s.diff > 0 ? `${rs(s.diff)} extra.` : `${rs(-s.diff)} kam.`}`;
}
/** "Counter mein 10,000" / "chai 139 (Expense)": what was written, in the page's words. */
const said = (r: { head: Head; text: string; amount_paise: number }) =>
  r.text.toLowerCase() === LABEL[r.head].toLowerCase() || r.text === HEADS[r.head] || r.text.toLowerCase() === (Object.entries(HEAD_KEYS).find(([, h]) => h === r.head)?.[0] ?? '')
    ? `${LABEL[r.head]} mein ${rs(r.amount_paise)}` : `${r.text} ${rs(r.amount_paise)}`;

export async function gallaTool(a: { action?: string; items?: Item[]; amount?: number; change?: number; notes?: { note?: number; qty?: number }[]; text?: string; head?: string; date?: string; again?: boolean }): Promise<Result> {
  if (a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && a.date !== useStore.getState().gallaDate) useStore.setState({ gallaDate: a.date, galla: null });
  const date = useStore.getState().gallaDate;
  switch (a.action) {
    case 'add': {
      const rows: { head: Head; text: string; amount_paise: number }[] = [];
      for (const it of a.items ?? []) {
        const h = headOf(it.head), amt = Math.round(Number(it.amount) * 100);
        if (!h) return { ok: false, say: `${it.text ?? 'Ye'} kis line mein?` };
        if (!(amt > 0)) return { ok: false, say: `${it.text ?? LABEL[h]} kitna?` };
        rows.push({ head: h, text: (it.text ?? '').trim() || HEADS[h], amount_paise: amt });
      }
      if (!rows.length) return { ok: false, say: 'Kitna likhun?' };
      const key = date + JSON.stringify(rows.map(r => [r.head, r.amount_paise, r.text.toLowerCase()]).sort());
      const generic = rows.every(r => said(r).includes(' mein '));
      const amounts = generic ? date + JSON.stringify(rows.map(r => [LABEL[r.head], r.amount_paise]).sort()) : null;
      const since = lastAdd ? Date.now() - lastAdd.at : Infinity;
      if (!a.again && lastAdd && ((lastAdd.key === key && since < SAME_ADD_MS) || (amounts != null && lastAdd.amounts === amounts && since < SAME_AMOUNT_MS))) {
        await open(rows[rows.length - 1].head);
        return { ok: true, say: 'Ye pehle hi likh diya.' };
      }
      lastAdd = { key, amounts, at: Date.now() };
      await open(rows[rows.length - 1].head);
      const { rows: saved } = await api.galla.add(date, rows);
      pushUndo(`Galla: ${rows.map(r => r.text).join(', ')} hata`, () => Promise.all(saved.map(e => api.galla.del(e.id))).then(() => refreshGalla(date)));
      await refreshGalla(date);
      return { ok: true, say: rows.length === 1 && said(rows[0]).includes(' mein ') ? `${said(rows[0])} likh diya.` : `Likh diya: ${rows.map(said).join(', ')}.` };
    }
    case 'opening': {
      const g0 = await data();
      // "opening 500 badhao / 300 kam karo" changes it by that much
      const v = a.change != null && a.amount == null ? statement(g0).opening + Math.round(Number(a.change) * 100) : Math.round(Number(a.amount) * 100);
      if (!(v >= 0) || (a.amount == null && a.change == null)) return { ok: false, say: 'Opening kitna hai?' };
      const before = g0.day.opening_paise ?? null;
      await open();
      const g = await api.galla.day(date, { opening_paise: v }); useStore.setState({ galla: g });
      pushUndo('Opening wapas', () => api.galla.day(date, { opening_paise: before }).then(d => useStore.setState({ galla: d })));
      return { ok: true, say: `Opening ${rs(v)} likh diya.` };
    }
    case 'count': {
      const notes: Record<string, number> = {};
      for (const n of a.notes ?? []) if (n.note && n.qty != null) notes[String(n.note)] = Math.round(Number(n.qty));
      useStore.setState({ gallaCount: true, gallaHead: null });
      if (!Object.keys(notes).length && a.amount == null && a.change == null) { await open(); return { ok: false, say: 'Kitne note?' }; }
      await open();
      const g0 = await data(), s0 = statement(g0), before = { counted_paise: g0.day.counted_paise ?? null };
      // "closing mein se 300 kam karo": the closing balance (counted, else the book's) changed by that much
      const amount = a.amount == null && a.change != null ? (s0.counted ?? s0.closing) / 100 + Number(a.change) : a.amount;
      if (amount != null && !(amount >= 0)) return { ok: false, say: 'Closing minus nahi ho sakta.' };
      const g = await api.galla.day(date, Object.keys(notes).length ? { notes, ...(amount != null ? { counted_paise: Math.round(amount * 100) } : {}) } : { counted_paise: Math.round(Number(amount) * 100) });
      useStore.setState({ galla: g });
      if (!Object.keys(notes).length) pushUndo('Closing wapas', () => api.galla.day(date, before).then(d => useStore.setState({ galla: d })));
      return { ok: true, say: `Closing balance ${rs(statement(g).counted ?? 0)} likh diya.` };
    }
    case 'reason': {
      if (!a.text?.trim()) return { ok: false, say: 'Kya likhun?' };
      await open();
      const g = await api.galla.day(date, { extra_note: a.text.trim() }); useStore.setState({ galla: g });
      return { ok: true, say: 'Likh diya.' };
    }
    case 'total': {
      const g = await data(), s = statement(g);
      const h = headOf(a.head);
      if (h) { const hs = h === 3 || h === 4 ? [3, 4] as Head[] : [h]; return { ok: true, say: `${LABEL[h]}: ${rs(hs.reduce((t, x) => t + (s.heads[x] ?? 0), 0))}.` }; }
      return { ok: true, say: tail(g) };
    }
    case 'show': {
      if (a.head === 'closing') { await open(); useStore.setState({ gallaCount: true, gallaHead: null }); return { ok: true, say: 'Closing balance khul gaya.' }; }
      const h = headOf(a.head) ?? undefined;
      await open(h);
      if (h) await pointAt(find('.gx-r.tap', LABEL[h]));
      return { ok: true, say: h ? `${LABEL[h]} khul gaya.` : 'Cash book khul gayi.' };
    }
    case 'delete': {
      const g = await data();
      const q = (a.text ?? '').trim().toLowerCase();
      // "opening hatao": back to yesterday's closing. "closing / galla / note count hatao": the count is cleared.
      if (/^opening( balance)?$/.test(q)) {
        const before = g.day.opening_paise ?? null;
        await open();
        const d = await api.galla.day(date, { opening_paise: null }); useStore.setState({ galla: d });
        pushUndo('Opening wapas', () => api.galla.day(date, { opening_paise: before }).then(x => useStore.setState({ galla: x })));
        return { ok: true, say: `Opening hata diya. Ab ${rs(statement(d).opening)}.` };
      }
      if (/^(closing( balance)?|galla|note( count)?|notes|ginti|count)$/.test(q)) {
        const before = { notes: g.day.notes ?? null, counted_paise: g.day.counted_paise ?? null, coins_paise: g.day.coins_paise ?? null };
        await open();
        const d = await api.galla.day(date, { notes: null, counted_paise: null, coins_paise: null }); useStore.setState({ galla: d });
        pushUndo('Closing wapas', () => api.galla.day(date, { ...before, notes: before.notes ?? null }).then(x => useStore.setState({ galla: x })));
        return { ok: true, say: 'Closing ki ginti hata di.' };
      }
      const cashOnly = q === 'cash' && !g.entries.some(e => e.text.toLowerCase().includes('cash'));
      const pool = cashOnly ? g.entries.filter(e => e.head === 8) : q ? g.entries.filter(e => e.text.toLowerCase().includes(q)) : g.entries;
      const e = [...pool].sort((x, y) => x.at.localeCompare(y.at)).pop();
      if (!e) return { ok: false, say: q ? `${a.text} ki entry nahi mili.` : 'Aaj koi entry nahi hai.' };
      await open(e.head);
      await api.galla.del(e.id);
      pushUndo(`${e.text} ${inr(e.amount_paise)} hata`, () => api.galla.add(date, [{ head: e.head, text: e.text, amount_paise: e.amount_paise }]).then(() => refreshGalla(date)));
      await refreshGalla(date);
      return { ok: true, say: `${said(e)} hata diya.` };
    }
    case 'excel': {
      await open();
      await api.galla.xlsx(date);
      return { ok: true, say: 'Excel download ho gaya.' };
    }
    case 'close': {
      await open();
      const g = await api.galla.day(date, { closed: true }); useStore.setState({ galla: g });
      const s = statement(g);
      return { ok: true, say: `Din band. Closing ${rs(s.counted ?? s.closing)}.` };
    }
  }
  return { ok: false, say: 'Phir se boliye?' };
}
