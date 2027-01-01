// Voice tool for the Galla page (daily cash book): write money lines, opening, note count, Extra reason,
// say totals, open a line, delete, Excel, close the day. Opens the Galla page so the speaker sees it written.
import { useStore } from '../store';
import { api, refreshGalla } from '../api';
import { pushUndo } from './undo';
import { turnNo } from './turn';
import { pointAt, find } from './pointer';
import { HEADS, HEAD_KEYS, NOTES, statement, inr, type Head, type GallaData, type GallaEntry } from '../../domain/galla';
import { iso } from '../../domain/shop';

type Result = Record<string, unknown> & { say?: string | null };
type Item = { head?: string; text?: string; amount?: number };
const rs = (p: number) => `${p < 0 ? 'minus ' : ''}${inr(Math.abs(p))}`; // spoken: the minus must be heard
// The same add twice within this time is one entry heard twice (the owner repeated it while she was slow).
const SAME_ADD_MS = 20_000;
// Gemini sometimes sends one sentence as two calls worded differently ("Counter sale" / "Dedh lakh counter"):
// same lines and amounts this soon is the same entry, but only when neither names a real particular
// (the text is just the line's name). "nashta 100" then "stationery bill 100" are two entries.
const SAME_AMOUNT_MS = 8_000;
let lastAdd: { key: string; amounts: string | null; at: number; ids: string[] } | null = null;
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
/** Entry names with capital letters, as on paper: "petrol expenses" -> "Petrol Expenses", "nashta and tea" -> "Nashta and Tea". */
const SMALL = new Set(['and', 'aur', 'ka', 'ke', 'ki', 'ko', 'se', 'of', 'for', 'ya', 'or', 'mein']);
// spoken filler at the end of a name: "Card se aaye" -> "Card", "Bank mein jama kiya" -> "Bank mein jama", "Cash mein" -> "Cash"
const FILLER = /\s+(se|mein|ka|ke|ki|ko)?\s*(aaye|aaya|aayi|aae|mile|mila|mili|diya|diye|di|kiya|kiye|ki|hui|hua|huye|dalwaya|dalwayi|liya|liye|add karo|likho|likh do|karo|hai)$|\s+(se|mein|ka|ke|ki|ko)$/i;
const clean = (t: string) => { let s = t.trim().replace(/\s+/g, ' '), p; do { p = s; s = s.replace(FILLER, '').trim(); } while (s !== p && s); return s || t.trim(); };
const title = (t: string) => clean(t).replace(/\s+/g, ' ').split(' ').map((w, i) => (i && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
type Saved = { notes: Record<string, number> | null; counted_paise: number | null; coins_paise: number | null };
const saved = (g: GallaData): Saved => ({ notes: g.day.notes ?? null, counted_paise: g.day.counted_paise ?? null, coins_paise: g.day.coins_paise ?? null });
/** Put the closing count back exactly as it was (notes merge on the server, so clear first). */
async function restore(date: string, b: Saved) {
  let d = await api.galla.day(date, { notes: null, counted_paise: b.notes ? undefined : b.counted_paise, coins_paise: b.coins_paise });
  if (b.notes) d = await api.galla.day(date, { notes: b.notes, ...(b.counted_paise != null ? { counted_paise: b.counted_paise } : {}) });
  if (useStore.getState().gallaDate === date) useStore.setState({ galla: d });
}
/** Which entry was meant: exact name first, then a part of it; an amount narrows it. Several different ones = ask. */
function pick(g: GallaData, q: string, amount?: number): { e?: GallaEntry; ask?: string } {
  const p = amount != null && amount > 0 ? Math.round(amount * 100) : null;
  let pool = q === 'cash' && !g.entries.some(e => e.text.toLowerCase().includes('cash')) ? g.entries.filter(e => e.head === 8)
    : !q ? g.entries : g.entries.filter(e => e.text.toLowerCase() === q).length ? g.entries.filter(e => e.text.toLowerCase() === q) : g.entries.filter(e => e.text.toLowerCase().includes(q));
  if (p != null && pool.some(e => e.amount_paise === p)) pool = pool.filter(e => e.amount_paise === p);
  const kinds = new Map(pool.map(e => [`${e.text.toLowerCase()}|${e.amount_paise}`, e]));
  if (q && kinds.size > 1) return { ask: `Kaunsi: ${[...kinds.values()].slice(0, 3).map(e => `${e.text} ${rs(e.amount_paise)}`).join(' ya ')}?` };
  return { e: [...pool].sort((x, y) => x.at.localeCompare(y.at)).pop() };
}
const WRITES = new Set(['add', 'opening', 'count', 'reason', 'delete', 'edit', 'close', 'clear']);
// "saari entries hatao" asks first; only a "haan" in the next request, within this time, deletes them all
const CLEAR_ASK_MS = 60_000;
let clearAsked: { date: string; at: number; turn: number } | null = null;
const ECHO_MS = 4_000;
let lastWrite: { sig: string; at: number } | null = null;
const TURN_MS = 60_000;
let doneThisTurn: { turn: number; at: number; sigs: Set<string> } = { turn: -1, at: 0, sigs: new Set() };
/** What a write changes, names left out: "add|counter:60000,card:20000", "opening|10000", "close". Reads give ''. */
const turnSig = (a: { action?: string; items?: Item[]; amount?: number; change?: number; notes?: unknown; coins?: number; date?: string; text?: string; head?: string; new_text?: string }) => {
  const d = a.date ?? '';
  switch (a.action) {
    case 'add': return `add|${d}|${(a.items ?? []).map(i => `${String(i.head).toLowerCase()}:${Number(i.amount)}`).sort().join(',')}`;
    case 'opening': case 'count': return `${a.action}|${d}|${stable({ amount: a.amount, change: a.change, notes: a.notes, coins: a.coins })}`;
    case 'edit': case 'delete': return `${a.action}|${d}|${(a.text ?? '').trim().toLowerCase()}|${a.amount ?? ''}|${a.head ?? ''}|${(a.new_text ?? '').trim().toLowerCase()}`;
    case 'close': case 'reopen': return `${a.action}|${d}`;
    default: return '';
  }
};
// the same call with its fields in another order is still the same call
const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v) ?? 'null';

/** Only when asked ("kitna hona chahiye / closing / extra?"): "Hona chahiye 26,614. 16,761 extra." No questions back. */
function tail(g: GallaData) {
  const s = statement(g);
  if (s.diff == null || !s.diff) return `Hona chahiye ${rs(s.closing)}.${s.diff === 0 ? ' Barabar.' : ''}`;
  // where Extra / Short comes from: the cash counted against what the book says
  return `Counter mein ${rs(s.counted!)}, hona chahiye ${rs(s.closing)}, isliye ${s.diff > 0 ? `${rs(s.diff)} extra` : `${rs(-s.diff)} kam`}.`;
}
/** "Counter mein 10,000" / "chai 139 (Expense)": what was written, in the page's words. */
const said = (r: { head: Head; text: string; amount_paise: number }) =>
  r.text.toLowerCase() === LABEL[r.head].toLowerCase() || r.text === HEADS[r.head] || r.text.toLowerCase() === (Object.entries(HEAD_KEYS).find(([, h]) => h === r.head)?.[0] ?? '')
    ? `${LABEL[r.head]} mein ${rs(r.amount_paise)}` : `${r.text} ${rs(r.amount_paise)}`;

export async function gallaTool(a: { action?: string; items?: Item[]; amount?: number; change?: number; notes?: { note?: number; qty?: number }[]; text?: string; new_text?: string; head?: string; date?: string; again?: boolean; sure?: boolean; coins?: number }): Promise<Result> {
  // Gemini sometimes sends one sentence as two identical calls ("minus 500 opening" twice = -1000):
  // the same write again within a few seconds is that echo, not a new order.
  const sig = stable(a);
  if (WRITES.has(a.action ?? '') && lastWrite && lastWrite.sig === sig && Date.now() - lastWrite.at < ECHO_MS) return { ok: true, say: '', duplicate: true };
  if (WRITES.has(a.action ?? '') || a.action === 'reopen') lastWrite = { sig, at: Date.now() };
  // Gemini sometimes sends a whole sentence's calls again, worded differently ("Counter Sale" then "Counter"):
  // within one request of the owner the same change (same lines and amounts, any names) runs only once.
  const what = turnSig(a);
  if (what && !a.again) {
    if (doneThisTurn.turn !== turnNo() || Date.now() - doneThisTurn.at > TURN_MS) doneThisTurn = { turn: turnNo(), at: Date.now(), sigs: new Set() };
    if (doneThisTurn.sigs.has(what)) return { ok: true, say: '', duplicate: true };
    doneThisTurn.sigs.add(what);
  }
  // A day is named only when it was said; without one every voice action is for TODAY, even if the page
  // was left on another day ("kal ka galla dikhao", then "chai 100" goes to today, not yesterday).
  const date = a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : iso();
  // a day in the future or over a year back is a misheard / mis-worked date ("pichhle hafte" -> 2020): ask
  if (date > iso() || Date.parse(iso()) - Date.parse(date) > 366 * 864e5) return { ok: false, say: 'Kaunsi tareekh? Din aur mahina boliye.' };
  if (date !== useStore.getState().gallaDate) useStore.setState({ gallaDate: date, galla: null });
  if (WRITES.has(a.action ?? '') && a.action !== 'close' && (await data()).day.closed_at) return { ok: false, say: 'Din band hai. Pehle "din kholo" boliye.' };
  switch (a.action) {
    case 'add': {
      const rows: { head: Head; text: string; amount_paise: number }[] = [];
      for (const it of a.items ?? []) {
        const h = headOf(it.head), amt = Math.round(Number(it.amount) * 100);
        if (!h) return { ok: false, say: `${it.text ?? 'Ye'} kis line mein?` };
        if (!(amt > 0)) return { ok: false, say: `${it.text ?? LABEL[h]} kitna?` };
        rows.push({ head: h, text: title(it.text ?? '') || HEADS[h], amount_paise: amt });
      }
      if (!rows.length) return { ok: false, say: 'Kitna likhun?' };
      const key = date + JSON.stringify(rows.map(r => [r.head, r.amount_paise, r.text.toLowerCase()]).sort());
      const generic = rows.every(r => said(r).includes(' mein '));
      const amounts = generic ? date + JSON.stringify(rows.map(r => [LABEL[r.head], r.amount_paise]).sort()) : null;
      const since = lastAdd ? Date.now() - lastAdd.at : Infinity;
      const stillThere = !!lastAdd && (!lastAdd.ids.length || (await data()).entries.some(e => lastAdd!.ids.includes(e.id)));
      if (!a.again && lastAdd && stillThere && ((lastAdd.key === key && since < SAME_ADD_MS) || (amounts != null && lastAdd.amounts === amounts && since < SAME_AMOUNT_MS))) {
        await open(rows[rows.length - 1].head);
        return { ok: true, say: 'Ye pehle hi likh diya.' };
      }
      lastAdd = { key, amounts, at: Date.now(), ids: [] };
      await open(rows[rows.length - 1].head);
      const { rows: saved } = await api.galla.add(date, rows);
      lastAdd.ids = saved.map(e => e.id);
      pushUndo(`${rows.map(r => r.text).join(', ')} hata`, () => Promise.all(saved.map(e => api.galla.del(e.id))).then(() => refreshGalla(date)));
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
      const off: number[] = []; // notes the page has no row for (2000s are no longer used): said, never dropped silently
      for (const n of a.notes ?? []) if (n.note && n.qty != null) {
        if ((NOTES as readonly number[]).includes(Number(n.note))) notes[String(n.note)] = Math.round(Number(n.qty)); else if (Number(n.qty) > 0) off.push(Number(n.note));
      }
      const offSay = off.length ? `${[...new Set(off)].join(', ')} ke note nahi chalte, unhe count mein nahi liya. ` : '';
      useStore.setState({ gallaCount: true, gallaHead: null });
      const coins = a.coins != null && Number(a.coins) >= 0 ? Math.round(Number(a.coins) * 100) : null; // "18 rupaye chutta"
      if (!Object.keys(notes).length && a.amount == null && a.change == null && coins == null) { await open(); return { ok: false, say: offSay ? `${offSay}Baaki note boliye.` : 'Kitne note?' }; }
      await open();
      const g0 = await data(), s0 = statement(g0), before = saved(g0);
      // "closing mein se 300 kam karo": the closing balance (counted, else the book's) changed by that much
      const amount = a.amount == null && a.change != null ? (s0.counted ?? s0.closing) / 100 + Number(a.change) : a.amount;
      if (amount != null && !(amount >= 0)) return { ok: false, say: 'Closing minus nahi ho sakta.' };
      const patch: Record<string, unknown> = {};
      if (Object.keys(notes).length) patch.notes = notes;
      if (coins != null) patch.coins_paise = coins;
      if (amount != null) patch.counted_paise = Math.round(amount * 100);
      const g = await api.galla.day(date, patch);
      useStore.setState({ galla: g });
      pushUndo('Closing wapas', () => restore(date, before));
      return { ok: true, say: `${offSay}Closing balance ${rs(statement(g).counted ?? 0)} likh diya.` };
    }
    case 'reason': {
      if (!a.text?.trim()) return { ok: false, say: 'Kya likhun?' };
      await open();
      const was = (await data()).day.extra_note ?? '';
      const g = await api.galla.day(date, { extra_note: a.text.trim() }); useStore.setState({ galla: g });
      pushUndo('Reason wapas', () => api.galla.day(date, { extra_note: was }).then(d => useStore.setState({ galla: d })));
      return { ok: true, say: 'Likh diya.' };
    }
    case 'total': {
      const g = await data(), s = statement(g);
      // the page's two totals (they always match): Inward = opening + money in + Extra; Outward = money out + Short + Closing
      if (a.head === 'inward' || a.head === 'outward') {
        const cl = s.counted ?? s.closing, extra = s.diff != null && s.diff > 0 ? s.diff : 0, short = s.diff != null && s.diff < 0 ? -s.diff : 0;
        return { ok: true, say: a.head === 'inward' ? `Inward total ${rs(s.opening + s.receipts + extra)}.` : `Outward total ${rs(s.payments + cl + short)}.` };
      }
      if (a.head === 'closing') return { ok: true, say: `Closing balance ${rs(s.counted ?? s.closing)}.` };
      if (a.head === 'opening') { await open(); return { ok: true, say: `Opening ${rs(s.opening)}.` }; }
      if (a.head === 'all') {
        // a name that is just the line's own name ("Counter Sale" on Countersale) is not said again
        const plain = (t: string, h: Head) => [LABEL[h], HEADS[h], 'counter sale', 'cash sale', 'card'].some(x => x.toLowerCase().replace(/\s+/g, '') === t.toLowerCase().replace(/\s+/g, ''));
        // "aaj kya kya likha hai": the whole day by ear, line by line (names when a line has 3 or fewer), then the closing
        await open();
        const groups: Head[][] = [[1], [2], [3, 4], [5], [6], [7], [8]];
        const parts = groups.map(hs => {
          const es = g.entries.filter(e => hs.includes(e.head));
          if (!es.length) return '';
          const sum = es.reduce((t, e) => t + e.amount_paise, 0);
          return `${LABEL[hs[0]]} ${rs(sum)}${es.length > 1 && es.length <= 3 ? ` (${es.map(e => `${e.text} ${rs(e.amount_paise)}`).join(', ')})` : es.length === 1 && !plain(es[0].text, hs[0]) ? ` (${es[0].text})` : ''}`;
        }).filter(Boolean);
        if (!parts.length && s.counted == null) return { ok: true, say: `Aaj abhi koi entry nahi hai. Opening ${rs(s.opening)}.` };
        return { ok: true, say: `Opening ${rs(s.opening)}. ${parts.length ? parts.join('. ') + '. ' : ''}${tail(g)}` };
      }
      const h = headOf(a.head);
      if (h) {
        const hs = h === 3 || h === 4 ? [3, 4] as Head[] : [h];
        // "kharche mein kya kya hai": the total, and the entries themselves (up to 5) so the owner can check by ear
        const es = g.entries.filter(e => hs.includes(e.head));
        const list = es.length && es.length <= 5 ? ` ${es.map(e => `${e.text} ${rs(e.amount_paise)}`).join(', ')}.` : es.length > 5 ? ` ${es.length} entries.` : '';
        return { ok: true, say: `${LABEL[h]}: ${rs(hs.reduce((t, x) => t + (s.heads[x] ?? 0), 0))}.${list}` };
      }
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
        const before = saved(g);
        await open();
        const d = await api.galla.day(date, { notes: null, counted_paise: null, coins_paise: null }); useStore.setState({ galla: d });
        pushUndo('Closing wapas', () => restore(date, before));
        return { ok: true, say: 'Closing ki ginti hata di.' };
      }
      const { e, ask } = pick(g, q, a.amount);
      if (ask) return { ok: false, say: ask };
      if (!e) return { ok: false, say: q ? `${a.text} ki entry nahi mili.` : 'Aaj koi entry nahi hai.' };
      await open(e.head);
      await api.galla.del(e.id);
      pushUndo(`${e.text} ${inr(e.amount_paise)} hata`, () => api.galla.add(date, [{ head: e.head, text: e.text, amount_paise: e.amount_paise }]).then(() => refreshGalla(date)));
      await refreshGalla(date);
      return { ok: true, say: `${said(e)} hata diya.` };
    }
    case 'clear': {
      // every entry of the day, only after the owner confirmed (opening and closing count stay)
      const all = (await data()).entries;
      if (!all.length) { clearAsked = null; return { ok: false, say: 'Aaj koi entry nahi hai.' }; }
      // the yes must be the owner's very next request: after "nahi" (or anything else) a later "sab hatao" asks again
      const asked = clearAsked && clearAsked.date === date && Date.now() - clearAsked.at < CLEAR_ASK_MS && turnNo() - clearAsked.turn <= 1;
      if (!a.sure || !asked) { clearAsked = { date, at: Date.now(), turn: turnNo() }; await open(); return { ok: false, say: `Saari ${all.length} entries delete karni hain? Haan ya na boliye.` }; }
      clearAsked = null;
      await open();
      await Promise.all(all.map(e => api.galla.del(e.id)));
      pushUndo(`Saari ${all.length} entries wapas`, () => api.galla.add(date, all.map(e => ({ head: e.head, text: e.text, amount_paise: e.amount_paise }))).then(() => refreshGalla(date)));
      await refreshGalla(date);
      return { ok: true, say: `Saari ${all.length} entries hata di.` };
    }
    case 'edit': {
      // "chai 139 nahi 193 tha" / "pani ko staff pani karo" / "wo card mein tha": change one entry in place
      const g = await data(), q = (a.text ?? '').trim().toLowerCase();
      const to = a.amount != null ? Math.round(Number(a.amount) * 100) : null, h = headOf(a.head), nt = a.new_text?.trim();
      if (!q) return { ok: false, say: 'Kaunsi entry badlun?' };
      if ((to == null || !(to > 0)) && !h && !nt) return { ok: false, say: 'Kya badlun?' };
      const { e, ask } = pick(g, q);
      if (ask) return { ok: false, say: ask };
      if (!e) return { ok: false, say: `${a.text} ki entry nahi mili.` };
      const row = { head: h ?? e.head, text: nt ? title(nt) : e.text, amount_paise: to && to > 0 ? to : e.amount_paise };
      await open(row.head);
      await api.galla.del(e.id);
      const { rows: [n] } = await api.galla.add(date, [row]);
      pushUndo(`${e.text} wapas`, () => api.galla.del(n.id).then(() => api.galla.add(date, [{ head: e.head, text: e.text, amount_paise: e.amount_paise }])).then(() => refreshGalla(date)));
      await refreshGalla(date);
      return { ok: true, say: `Badal diya: ${said(row)}.` };
    }
    case 'reopen': {
      await open();
      if (!(await data()).day.closed_at) return { ok: true, say: 'Din pehle se khula hai.' };
      const g = await api.galla.day(date, { closed: false }); useStore.setState({ galla: g });
      pushUndo('Din phir band', () => api.galla.day(date, { closed: true }).then(d => useStore.setState({ galla: d })));
      return { ok: true, say: 'Din khul gaya.' };
    }
    case 'excel': {
      await open();
      await api.galla.xlsx(date);
      return { ok: true, say: 'Excel download ho gaya.' };
    }
    case 'close': {
      await open();
      if ((await data()).day.closed_at) return { ok: true, say: 'Din pehle se band hai.' };
      const g = await api.galla.day(date, { closed: true }); useStore.setState({ galla: g });
      pushUndo('Din phir khula', () => api.galla.day(date, { closed: false }).then(d => useStore.setState({ galla: d })));
      const s = statement(g);
      return { ok: true, say: s.counted != null ? `Din band. Closing ${rs(s.counted)}.` : `Din band. Ginti nahi hui, book ke hisaab se closing ${rs(s.closing)}.` };
    }
  }
  return { ok: false, say: 'Phir se boliye?' };
}
