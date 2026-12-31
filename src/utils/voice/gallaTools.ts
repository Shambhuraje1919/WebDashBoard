// Voice tool for the Galla page (daily cash book): write money lines, opening, note count, Extra reason,
// say totals, open a line, delete, Excel, close the day. Opens the Galla page so the speaker sees it written.
import { useStore } from '../store';
import { api, refreshGalla } from '../api';
import { pushUndo } from './undo';
import { pointAt, find } from './pointer';
import { HEADS, HEAD_KEYS, statement, inr, type Head, type GallaData } from '../../domain/galla';

type Result = Record<string, unknown> & { say?: string | null };
type Item = { head?: string; text?: string; amount?: number };
const rs = (p: number) => `${inr(Math.abs(p))}`;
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
/** "Closing 26,614. Gine 43,375: Extra 16,761, kahan se aaya?" */
function tail(g: GallaData) {
  const s = statement(g);
  if (s.diff == null) return `Closing ab ${rs(s.closing)}.`;
  if (!s.diff) return `Hona chahiye ${rs(s.closing)}, gine ${rs(s.counted!)}: barabar hai.`;
  return `Hona chahiye ${rs(s.closing)}, gine ${rs(s.counted!)}: ${s.diff > 0 ? `${rs(s.diff)} extra hai. Ye kahan se aaya?` : `${rs(s.diff)} kam hai. Kahan gaya?`}`;
}

export async function gallaTool(a: { action?: string; items?: Item[]; amount?: number; notes?: { note?: number; qty?: number }[]; text?: string; head?: string; date?: string }): Promise<Result> {
  if (a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && a.date !== useStore.getState().gallaDate) useStore.setState({ gallaDate: a.date, galla: null });
  const date = useStore.getState().gallaDate;
  switch (a.action) {
    case 'add': {
      const rows: { head: Head; text: string; amount_paise: number }[] = [];
      for (const it of a.items ?? []) {
        const h = headOf(it.head), amt = Math.round(Number(it.amount) * 100);
        if (!h) return { ok: false, say: `${it.text ?? 'Ye'} kis line mein likhun: kharcha, counter, card, deposit…?` };
        if (!(amt > 0)) return { ok: false, say: `${it.text ?? HEADS[h]} ki rakam kitni?` };
        rows.push({ head: h, text: (it.text ?? '').trim() || HEADS[h], amount_paise: amt });
      }
      if (!rows.length) return { ok: false, say: 'Kya likhun? Rakam ke saath boliye.' };
      await open(rows[rows.length - 1].head);
      const { rows: saved } = await api.galla.add(date, rows);
      pushUndo(`Galla: ${rows.map(r => r.text).join(', ')} hata`, () => Promise.all(saved.map(e => api.galla.del(e.id))).then(() => refreshGalla(date)));
      const g = await refreshGalla(date);
      return { ok: true, say: `Likh liya: ${rows.map(r => `${r.text} ${rs(r.amount_paise)}`).join(', ')}. ${tail(g)}` };
    }
    case 'opening': {
      const v = Math.round(Number(a.amount) * 100);
      if (!(v >= 0) || a.amount == null) return { ok: false, say: 'Opening kitna hai?' };
      const before = (await data()).day.opening_paise ?? null;
      await open();
      const g = await api.galla.day(date, { opening_paise: v }); useStore.setState({ galla: g });
      pushUndo('Opening wapas', () => api.galla.day(date, { opening_paise: before }).then(d => useStore.setState({ galla: d })));
      return { ok: true, say: `Opening ${rs(v)} likh diya. ${tail(g)}` };
    }
    case 'count': {
      const notes: Record<string, number> = {};
      for (const n of a.notes ?? []) if (n.note && n.qty != null) notes[String(n.note)] = Math.round(Number(n.qty));
      useStore.setState({ gallaCount: true, gallaHead: null });
      if (!Object.keys(notes).length && a.amount == null) { await open(); return { ok: false, say: 'Galla mein kitna hai? Note gin ke boliye: 500 ke kitne, 200 ke kitne…' }; }
      await open();
      const g = await api.galla.day(date, Object.keys(notes).length ? { notes, ...(a.amount != null ? { counted_paise: Math.round(a.amount * 100) } : {}) } : { counted_paise: Math.round(Number(a.amount) * 100) });
      useStore.setState({ galla: g });
      return { ok: true, say: tail(g) };
    }
    case 'reason': {
      if (!a.text?.trim()) return { ok: false, say: 'Kahan se aaya, boliye.' };
      await open();
      const g = await api.galla.day(date, { extra_note: a.text.trim() }); useStore.setState({ galla: g });
      return { ok: true, say: `Likh diya: ${a.text.trim()}.` };
    }
    case 'total': {
      const g = await data(), s = statement(g);
      const h = headOf(a.head);
      if (h) return { ok: true, say: `${HEADS[h]}: ${rs(s.heads[h])} rupaye.` };
      return { ok: true, say: `Opening ${rs(s.opening)}, aaya ${rs(s.receipts)}, gaya ${rs(s.payments)}. ${tail(g)}` };
    }
    case 'show': {
      const h = headOf(a.head) ?? undefined;
      await open(h);
      if (h) await pointAt(find('.gs.sub', HEADS[h]));
      return { ok: true, say: h ? `${HEADS[h]} ki entries khul gayi.` : 'Cash book khul gayi.' };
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
      const g2 = await refreshGalla(date);
      return { ok: true, say: `${e.text} ${rs(e.amount_paise)} hata diya. ${tail(g2)}` };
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
      return { ok: true, say: `Din band. ${tail(g)} Kal ka opening ${rs(s.counted ?? s.closing)}.` };
    }
  }
  return { ok: false, say: 'Galla mein kya karun: likhun, gino, ya total bataun?' };
}
