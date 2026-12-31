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
// same lines and amounts this soon is the same entry, whatever the text.
const SAME_AMOUNT_MS = 8_000;
let lastAdd: { key: string; amounts: string; at: number } | null = null;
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

export async function gallaTool(a: { action?: string; items?: Item[]; amount?: number; notes?: { note?: number; qty?: number }[]; text?: string; head?: string; date?: string; again?: boolean }): Promise<Result> {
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
      const amounts = date + JSON.stringify(rows.map(r => [LABEL[r.head], r.amount_paise]).sort());
      const since = lastAdd ? Date.now() - lastAdd.at : Infinity;
      if (!a.again && lastAdd && ((lastAdd.key === key && since < SAME_ADD_MS) || (lastAdd.amounts === amounts && since < SAME_AMOUNT_MS))) {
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
      const v = Math.round(Number(a.amount) * 100);
      if (!(v >= 0) || a.amount == null) return { ok: false, say: 'Opening kitna hai?' };
      const before = (await data()).day.opening_paise ?? null;
      await open();
      const g = await api.galla.day(date, { opening_paise: v }); useStore.setState({ galla: g });
      pushUndo('Opening wapas', () => api.galla.day(date, { opening_paise: before }).then(d => useStore.setState({ galla: d })));
      return { ok: true, say: `Opening ${rs(v)} likh diya.` };
    }
    case 'count': {
      const notes: Record<string, number> = {};
      for (const n of a.notes ?? []) if (n.note && n.qty != null) notes[String(n.note)] = Math.round(Number(n.qty));
      useStore.setState({ gallaCount: true, gallaHead: null });
      if (!Object.keys(notes).length && a.amount == null) { await open(); return { ok: false, say: 'Kitne note?' }; }
      await open();
      const g = await api.galla.day(date, Object.keys(notes).length ? { notes, ...(a.amount != null ? { counted_paise: Math.round(a.amount * 100) } : {}) } : { counted_paise: Math.round(Number(a.amount) * 100) });
      useStore.setState({ galla: g });
      return { ok: true, say: `Galla mein ${rs(statement(g).counted ?? 0)} likh diya.` };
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
      const h = headOf(a.head) ?? undefined;
      if (h === 8) { await open(); useStore.setState({ gallaCount: true, gallaHead: null }); return { ok: true, say: 'Cash khul gaya.' }; }
      await open(h);
      if (h) await pointAt(find('.gx-r.tap', LABEL[h]));
      return { ok: true, say: h ? `${LABEL[h]} khul gaya.` : 'Cash book khul gayi.' };
    }
    case 'delete': {
      const g = await data();
      const q = (a.text ?? '').trim().toLowerCase();
      const pool = q ? g.entries.filter(e => e.text.toLowerCase().includes(q)) : g.entries;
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
      return { ok: true, say: `Din band. Kal ka opening ${rs(s.counted ?? s.closing)}.` };
    }
  }
  return { ok: false, say: 'Phir se boliye?' };
}
