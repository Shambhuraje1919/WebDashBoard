// Galla hisaab: the day's Receipt & Payment statement, laid out like the shop's paper register.
// Tap a line (1-8) to see and add its entries below. Voice fills it all (galla tool in gallaTools.ts).
import { Fragment, useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Eye, FileDown, Lock, LockOpen, MoreVertical, Plus, Share2 } from 'lucide-react';
import '../styles/galla.css';
import '../styles/cashbook.css';
import { useStore } from '../utils/store';
import { api, refreshGalla, type SheetCell, type SheetData } from '../utils/api';
import { pushUndo } from '../utils/voice/undo';
import { sfx } from '../utils/voice/sfx';
import { PageFlip, type FlipSpec } from '../components/PageFlip';
import { HEADS, NOTES, statement, inr, notesTotal, type Head, type GallaData } from '../domain/galla';

const shift = (d: string, n: number) => { const t = new Date(d + 'T00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const time = (at: string) => new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
const paise = (s: string) => Math.round(Number(s.replace(/[,\s₹]/g, '')) * 100);

const MAX_LEAVES = 12; // a far date riffles at most this many pages on screen
const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function Galla({ toast }: { toast: (m: string) => void }) {
  const date = useStore(s => s.gallaDate);
  const g = useStore(s => s.galla);
  const head = useStore(s => s.gallaHead);
  const preview = useStore(s => s.gallaPreview);
  const wrap = useRef<HTMLDivElement>(null);
  const [flip, setFlip] = useState<(FlipSpec & { minH: number }) | null>(null);
  useEffect(() => { useStore.setState({ galla: null }); refreshGalla(date).catch(e => toast(e.message)); }, [date]);

  // The date changes (arrows, calendar or voice): turn the pages. This runs before React redraws,
  // so the page on screen is still the old day and can be copied onto the first leaf.
  useEffect(() => useStore.subscribe((s, prev) => {
    const book = wrap.current?.querySelector<HTMLElement>('.galla');
    if (s.gallaDate === prev.gallaDate || !book || !wrap.current) return;
    const days = Math.round((Date.parse(s.gallaDate) - Date.parse(prev.gallaDate)) / 864e5);
    if (!days) return;
    const n = Math.min(Math.abs(days), MAX_LEAVES);
    const total = n === 1 ? 900 : Math.min(560 + n * 75, 1500);
    sfx.flip(n === 1 ? 1 : Math.min(Math.abs(days), 24), total);
    if (still()) return;
    // Dates on the turning pages: every day between, or evenly spaced for a far jump; the last is the new day.
    const dates = Array.from({ length: n }, (_, i) => shift(prev.gallaDate, Math.sign(days) * Math.round(((i + 1) * Math.abs(days)) / n)));
    const scroller = wrap.current.closest('.content') as HTMLElement | null;
    const wr = wrap.current.getBoundingClientRect(), sr = scroller?.getBoundingClientRect() ?? { top: 0, height: window.innerHeight };
    const top = Math.max(0, sr.top - wr.top);
    const height = sr.height - Math.max(0, wr.top - sr.top); // the whole visible screen, even if the new day is longer
    setFlip({ id: Date.now(), dir: days > 0 ? 1 : -1, dates, snap: book.cloneNode(true) as HTMLElement, top, left: book.getBoundingClientRect().left - wr.left, width: book.offsetWidth, height, total, minH: book.offsetHeight });
  }), []);

  return (
    <div ref={wrap} className="gwrap" style={flip ? { minHeight: flip.minH } : undefined}>
      {!g || g.date !== date ? <section className="galla gx flat" style={{ minHeight: flip?.minH }}><p className="gx-shri" style={{ padding: 24 }}>Loading…</p></section> : <Book g={g} head={head} toast={toast} />}
      {flip && <PageFlip key={flip.id} spec={flip} onDone={() => setFlip(f => (f?.id === flip.id ? null : f))} />}
      {preview && g && g.date === date && <Preview g={g} toast={toast} />}
    </div>
  );
}

// The lines of the T (block 1) that hold entries. `tab: true` also puts the line in the numbered boxes under the T,
// numbered in this order: add, remove or reorder here and the T and the boxes follow.
type Line = { label: string; head: Head; heads: Head[]; tab?: boolean };
const LEFT: Line[] = [
  { label: 'Wholesale', head: 1, heads: [1], tab: true },
  { label: 'Countersale', head: 2, heads: [2], tab: true },
  { label: 'Receipt', head: 4, heads: [3, 4], tab: true }, // O/s receipts + Pukra
];
const RIGHT: Line[] = [
  { label: 'Expense', head: 5, heads: [5], tab: true },
  { label: 'Card/Online', head: 6, heads: [6] },
  { label: 'O/S', head: 7, heads: [7] },
];
const TABS = [...LEFT, ...RIGHT].filter(l => l.tab);

/** The T's numbers. Balances like a ledger: Opening + receipts + Extra = payments + cash in the galla (+ bank deposit) + Short. */
function ledger(g: GallaData) {
  const s = statement(g);
  const amt = (hs: Head[]) => hs.reduce((a, h) => a + (s.heads[h] ?? 0), 0);
  const extra = s.diff != null && s.diff > 0 ? s.diff : 0, short = s.diff != null && s.diff < 0 ? -s.diff : 0;
  const cash = (s.counted ?? s.closing) + amt([8]);
  return { s, amt, extra, short, cash, left: s.opening + s.receipts + extra, right: amt([5, 6, 7]) + cash + short };
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-31 → "31 Dec 2026" */
const dayLabel = (d: string) => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const fmtDate = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
const group = (h: Head): Head[] => (h === 3 || h === 4 ? [3, 4] : [h]);

function Book({ g, head, toast }: { g: GallaData; head: Head | null; toast: (m: string) => void }) {
  const s = statement(g);
  const date = g.date;
  const showCount = useStore(st => st.gallaCount);
  const setDate = (d: string) => d && useStore.setState({ gallaDate: d });
  const pick = (h: Head) => useStore.setState(st => ({ gallaHead: st.gallaHead != null && group(st.gallaHead).includes(h) ? null : h, gallaCount: false }));
  const count = () => useStore.setState(st => ({ gallaCount: !st.gallaCount, gallaHead: null }));
  const saveDay = (p: Parameters<typeof api.galla.day>[1]) => api.galla.day(date, p).then(d => useStore.setState({ galla: d })).catch(e => toast(e.message));
  // Whatever just opened (tap or voice) is brought into view, and the avatar steps aside if she covers it.
  const was = useRef({ head, n: showCount });
  useEffect(() => {
    const w = was.current;
    const zone = head != null && head !== w.head ? 'E' : showCount && !w.n ? 'N' : null;
    was.current = { head, n: showCount };
    if (!zone) return;
    const els = [...document.querySelectorAll<HTMLElement>(`[data-zone="${zone}"]`)];
    if (!els.length) return;
    els[els.length - 1].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const t = setTimeout(() => {
      // keep clear: the line that was tapped (in the T and its numbered box) + the details it opened
      const rs = els.map(e => e.getBoundingClientRect());
      const details = { top: Math.max(0, Math.min(...rs.map(r => r.top))), bottom: Math.min(window.innerHeight, Math.max(...rs.map(r => r.bottom))), left: Math.min(...rs.map(r => r.left)), right: Math.max(...rs.map(r => r.right)) };
      const tapped = [...document.querySelectorAll<HTMLElement>('.gx-r.on, .gx-tabs button.on')].map(e => e.getBoundingClientRect());
      window.dispatchEvent(new CustomEvent('spirit-avoid', { detail: { ...details, boxes: [details, ...tapped] } }));
    }, 450);
    return () => clearTimeout(t);
  }, [head, showCount]);

  const { amt, extra, short, cash, left, right } = ledger(g);
  const sel = head == null ? [] : group(head);
  const v = (p: number) => (p ? inr(p) : '—');
  // A changed amount is written in letter by letter; a new date shows at once (the key resets it).
  const typed = (label: string, value: React.ReactNode) => (typeof value === 'string' ? <Typed key={g.date + label} text={value} /> : value);
  const cell = (label: string, value: React.ReactNode, onClick?: () => void, on = false, cls = '') => onClick
    ? <button type="button" data-label={label} className={`gx-r tap${on ? ' on' : ''} ${cls}`} aria-pressed={on} onClick={onClick}><span className="lnk">{label}</span><span className="hand">{typed(label, value)}</span></button>
    : <div className={`gx-r ${cls}`}><span>{label}</span><span className="hand">{typed(label, value)}</span></div>;

  return (
    <section className="galla gx flat" aria-label="Cash book">
      <div className="gx-top">
        <div className="gx-title"><h1>Daily statement</h1></div>
        <div className="galla-date">
          <button type="button" aria-label="Pichhla din" onClick={() => setDate(shift(date, -1))}><ChevronLeft size={16} /></button>
          <label className="gd-pick"><span>{dayLabel(date)}</span><CalendarDays size={13} aria-hidden="true" />
            <input type="date" value={date} aria-label="Tarikh" onChange={e => setDate(e.target.value)} /></label>
          <button type="button" aria-label="Agla din" onClick={() => setDate(shift(date, 1))}><ChevronRight size={16} /></button>
        </div>
        <details className="gx-more" onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open) prepXlsx(g).catch(() => {}); }}>
          <summary aria-label="Is page ke options" title="Options"><MoreVertical size={18} /></summary>
          <div className="gx-more-pop"><CashBookMenu toast={toast} /></div>
        </details>
      </div>

      <div className="gx-hair" aria-hidden="true"><i /><b /><i /></div>

      {/* Inward (money in) above Outward (money out and the cash); both totals match. */}
      <div className="gx-t">
        <div className="gx-side">
          <p className="gx-sh"><span>Inward</span><span>Amount</span></p>
          <Opening s={s} onSave={v => saveDay({ opening_paise: v })} />
          {LEFT.map(l => <Fragment key={l.label}>{cell(l.label, v(amt(l.heads)), () => pick(l.head), sel.includes(l.head))}</Fragment>)}
          {cell('Extra', v(extra), undefined, false, extra ? 'ex' : '')}
          {cell('Total', inr(left), undefined, false, 'tot')}
        </div>
        <div className="gx-side">
          <p className="gx-sh"><span>Outward</span><span>Amount</span></p>
          {RIGHT.map(l => <Fragment key={l.label}>{cell(l.label, v(amt(l.heads)), () => pick(l.head), sel.includes(l.head))}</Fragment>)}
          {cell('Cash', s.counted == null ? <span className="est" title="Abhi gina nahi: hisaab se hona chahiye">{inr(cash)}</span> : inr(cash), count, showCount)}
          {cell('Short', v(short), undefined, false, short ? 'sh' : '')}
          {/* The cash left in the galla (counted, or what the book says); tomorrow opens with it. Shown, not added. */}
          {cell('Closing Balance', inr(s.counted ?? s.closing), undefined, false, 'cl')}
          {cell('Total', inr(right), undefined, false, 'tot')}
        </div>
      </div>

      <div className="gx-card">
      <div className={`gx-tabs${TABS.length > 4 ? ' many' : ''}`} role="tablist" style={{ '--n': Math.min(TABS.length, 4) } as React.CSSProperties}>
        {TABS.map((t, i) => (
          <button key={t.label} type="button" role="tab" aria-selected={sel.includes(t.head)} title={t.label} className={sel.includes(t.head) ? 'on' : ''}
            ref={el => { if (el && sel.includes(t.head)) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }} onClick={() => pick(t.head)}>
            {i + 1}<small>{t.label}</small>
          </button>
        ))}
      </div>

      {showCount ? <div data-zone="N"><Count g={g} onSave={saveDay} /></div> : <div data-zone="E"><Detail g={g} head={head} toast={toast} /></div>}
      </div>


    </section>
  );
}

function Opening({ s, onSave }: { s: ReturnType<typeof statement>; onSave: (v: number | null) => void }) {
  const [edit, setEdit] = useState<string | null>(null);
  const done = () => { if (edit != null) { const v = edit.trim() ? paise(edit) : null; if (v == null || v >= 0) onSave(v); } setEdit(null); };
  return edit == null
    ? <button type="button" className="gx-r tap" aria-label="Opening badlo" title={s.opening_auto ? 'Kal ka closing' : undefined} onClick={() => setEdit(String(s.opening / 100))}><span className="lnk">Opening Balance</span><span className="hand">{inr(s.opening)}</span></button>
    : <div className="gx-r"><span>Opening Balance</span><span><input className="line amt" autoFocus inputMode="numeric" value={edit} aria-label="Opening cash" onChange={e => setEdit(e.target.value)} onBlur={done} onKeyDown={e => e.key === 'Enter' && done()} /></span></div>;
}

/** Date | Particular | Amount: the picked line's entries (or all of today's), with a row to add one. */
/** Written just now (by voice or by hand), so it should be typed in, not just appear. */
const fresh = (at: string) => Date.now() - Date.parse(at) < 6000;

/**
 * Text that types itself in, one letter at a time with a soft key sound. It plays when the text
 * changes, or on first show when `play` is set; `delay` waits that many letters first.
 */
function Typed({ text, play = false, delay = 0 }: { text: string; play?: boolean; delay?: number }) {
  const [n, setN] = useState(play ? -delay : text.length);
  const prev = useRef(text);
  if (prev.current !== text) { prev.current = text; setN(0); }
  useEffect(() => {
    if (n >= text.length) return;
    const t = setTimeout(() => { if (n >= 0 && text[n] !== ' ') sfx.key(); setN(n + 1); }, 42);
    return () => clearTimeout(t);
  }, [n, text]);
  if (n >= text.length) return <>{text}</>;
  return <span className="typing" aria-label={text}>{text.slice(0, Math.max(0, n))}<i className="caret" aria-hidden="true" /></span>;
}

function Detail({ g, head, toast }: { g: GallaData; head: Head | null; toast: (m: string) => void }) {
  const [text, setText] = useState('');
  const [amt, setAmt] = useState('');
  const hs = head == null ? null : group(head);
  const rows = hs ? g.entries.filter(e => hs.includes(e.head)) : g.entries;
  const add = () => {
    if (head == null) return;
    const p = paise(amt);
    if (!(p > 0)) return toast('Rakam likho');
    api.galla.add(g.date, [{ head, text: text.trim() || HEADS[head], amount_paise: p }]).then(() => { setText(''); setAmt(''); return refreshGalla(g.date); }).catch(e => toast(e.message));
  };
  const del = (id: string) => {
    const e = g.entries.find(x => x.id === id)!;
    api.galla.del(id).then(() => refreshGalla(g.date)).catch(er => toast(er.message));
    pushUndo(`${e.text} ${inr(e.amount_paise)} hata`, () => api.galla.add(g.date, [{ head: e.head, text: e.text, amount_paise: e.amount_paise }]).then(() => refreshGalla(g.date)));
  };
  return (
    <div className="gx-d">
      <div className="gx-dr hd"><span>Date</span><span>Particular{head != null && <small> · {head === 3 || head === 4 ? 'Received' : HEADS[head]}</small>}</span><span>Amount</span></div>
      {rows.map(e => (
        <div key={e.id} className="gx-dr">
          <span className="dt">{dayLabel(e.date)}</span>
          <span className="hand"><Typed text={e.text} play={fresh(e.at)} />{e.by && <small className="by"> · {e.by}</small>}<button type="button" className="x" aria-label={`${e.text} hatao`} onClick={() => del(e.id)}>×</button></span>
          <span className="hand"><Typed text={inr(e.amount_paise)} play={fresh(e.at)} delay={e.text.length} /></span>
        </div>
      ))}
      {!rows.length && <div className="gx-dr"><span /><span className="hint">{head == null ? 'Upar koi line ya 1–4 dabao, ya bolo' : 'Abhi koi entry nahi — bolo ya likho'}</span><span /></div>}
      {head != null && (
        <form className="gx-dr add" onSubmit={e => { e.preventDefault(); add(); }}>
          <span />
          <span><input className="line" placeholder="kya (chai, Ashok advance…)" value={text} aria-label="Particular" onChange={e => setText(e.target.value)} /></span>
          <span><input className="line amt" placeholder="₹" inputMode="numeric" value={amt} aria-label="Amount" onChange={e => setAmt(e.target.value)} /><button type="submit" className="x ok" aria-label="Jodo"><Plus size={13} /></button></span>
        </form>
      )}
    </div>
  );
}

function Count({ g, onSave }: { g: GallaData; onSave: (p: Parameters<typeof api.galla.day>[1]) => void }) {
  const notes = g.day.notes ?? {};
  const set = (n: number, v: string) => { const q = Math.max(0, Math.round(Number(v) || 0)); if (q !== (notes[n] ?? 0)) onSave({ notes: { [n]: q } }); };
  const sum = notesTotal(g.day);
  const dep = g.entries.filter(e => e.head === 8).reduce((a, e) => a + e.amount_paise, 0);
  return (
    <div className="gx-d count">
      <div className="gx-dr hd"><span>Note</span><span>Kitne <small>· "500 ke 40…"</small></span><span>Amount</span></div>
      {NOTES.map(n => (
        <div key={n} className="gx-dr"><span className="hand">{n} ×</span>
          <span><input key={`${g.date}-${n}-${notes[n] ?? 0}`} className="line" inputMode="numeric" defaultValue={notes[n] || ''} placeholder="0" aria-label={`${n} ke note`} onBlur={e => set(n, e.target.value)} onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} /></span>
          <span className="hand">{notes[n] ? inr(n * 100 * notes[n]) : ''}</span>
        </div>
      ))}
      <div className="gx-dr"><span className="hand">Sikke</span>
        <span><input key={`${g.date}-c-${g.day.coins_paise ?? 0}`} className="line" inputMode="numeric" defaultValue={g.day.coins_paise ? g.day.coins_paise / 100 : ''} placeholder="0" aria-label="Sikke" onBlur={e => { const v = paise(e.target.value || '0'); if (v >= 0 && v !== (g.day.coins_paise ?? 0)) onSave({ coins_paise: v }); }} /></span>
        <span className="hand">{g.day.coins_paise ? inr(g.day.coins_paise) : ''}</span>
      </div>
      {dep > 0 && <div className="gx-dr"><span className="hand">Bank</span><span className="hand">Cash deposit</span><span className="hand">{inr(dep)}</span></div>}
      <div className="gx-dr tot"><span /><span>Cash{g.day.counted_paise != null && <small className="by"> (bola hua)</small>}</span><span className="hand">{inr((g.day.counted_paise ?? sum) + dep)}</span></div>
    </div>
  );
}


/** Preview Excel sheet: the exact sheet the Excel file holds, shown like a spreadsheet, with Share and Download. */
function Preview({ g, toast }: { g: GallaData; toast: (m: string) => void }) {
  const [sh, setSh] = useState<SheetData | null>(null);
  const close = () => useStore.setState({ gallaPreview: false });
  useEffect(() => { api.galla.sheet(g.date).then(setSh).catch(e => { toast(e.message); close(); }); prepXlsx(g); }, [g.date, g.entries.length, g.day]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && close(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  const cols = sh ? sh.widths.length : 4;
  const show = (c: SheetCell) => (c.v == null ? '' : typeof c.v === 'number' && c.num ? c.v.toLocaleString('en-IN') : String(c.v));
  return (
    <div className="gprev" role="dialog" aria-modal="true" aria-label="Preview Excel sheet">
      <div className="gprev-bar">
        <button type="button" onClick={close}>‹ Wapas</button>
        <b className="gprev-name">{sh?.name ?? 'Excel'}</b>
        <button type="button" className="blue" onClick={() => shareXlsx(g, toast)}>Share</button>
      </div>
      {!sh ? <p className="gprev-load">Sheet ban rahi hai…</p> : (
        <div className="xl">
          <table style={{ width: 34 + sh.widths.reduce((a, w) => a + Math.round(w * 7.5), 0) }}>
            <colgroup><col style={{ width: 34 }} />{sh.widths.map((w, i) => <col key={i} style={{ width: Math.round(w * 7.5) }} />)}</colgroup>
            <thead><tr><th />{Array.from({ length: cols }, (_, i) => <th key={i}>{String.fromCharCode(65 + i)}</th>)}</tr></thead>
            <tbody>
              {sh.rows.map((r, n) => (
                <tr key={n}><th>{n + 1}</th>{Array.from({ length: cols }, (_, c) => { const cell = r[c] ?? { v: null }; return (
                  <td key={c} className={`${cell.b ? 'b' : ''} ${typeof cell.v === 'number' ? 'n' : ''} ${cell.line ?? ''}${typeof cell.v === 'string' && r[c + 1]?.v == null ? ' spill' : ''}`}>{show(cell)}</td>); })}</tr>
              ))}
              {Array.from({ length: 6 }, (_, k) => <tr key={`e${k}`}><th>{sh.rows.length + k + 1}</th>{Array.from({ length: cols }, (_, c) => <td key={c} />)}</tr>)}
            </tbody>
          </table>
          <div className="xl-tab">{sh.sheet}</div>
        </div>
      )}
      <div className="gprev-actions">
        <button type="button" onClick={() => api.galla.xlsx(g.date).catch(e => toast(e.message))}><FileDown size={16} /> Download</button>
        <button type="button" className="blue" onClick={() => shareXlsx(g, toast)}><Share2 size={16} /> Share Excel</button>
      </div>
    </div>
  );
}

/** The day's Excel file, fetched ahead (when the ⋮ menu or the preview opens): the phone only lets a page share
 * right after a tap, and waiting for the server first made Android answer "Permission denied". */
let ready: { key: string; file: Promise<File> } | null = null;
function prepXlsx(g: GallaData) {
  const key = `${g.date}|${g.entries.length}|${JSON.stringify(g.day)}|${g.entries.reduce((a, e) => a + e.amount_paise, 0)}`;
  if (ready?.key !== key) {
    const file = api.galla.xlsxBlob(g.date).then(b => new File([b], `cash-book-${g.date}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    file.catch(() => { if (ready?.key === key) ready = null; });
    ready = { key, file };
  }
  return ready.file;
}

/** Share the day's Excel file (WhatsApp etc. from the phone's share sheet). Where the phone won't share it, it downloads. */
async function shareXlsx(g: GallaData, toast: (m: string) => void) {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const fallback = () => api.galla.xlsx(g.date).then(() => toast('Excel download ho gayi — WhatsApp mein file bhej do')).catch(e => toast(e.message));
  if (!nav.share || !window.isSecureContext) return void fallback(); // http:// pages can't share at all
  try {
    const file = await prepXlsx(g);
    if (!nav.canShare?.({ files: [file] })) return void fallback(); // this phone won't share .xlsx files
    await nav.share({ files: [file], title: `Cash Book ${fmtDate(g.date)}` });
  } catch (e) {
    const n = (e as Error).name;
    if (n === 'AbortError') return; // closed the share sheet
    fallback(); // NotAllowedError ("Permission denied") and others: still get the file
  }
}

/** The ☰ menu's cash-book items: Excel, share, preview, close the day. */
function CashBookMenu({ toast }: { toast: (m: string) => void }) {
  const g = useStore(st => st.galla);
  useEffect(() => { // a tap outside the ⋮ menu closes it
    const out = (e: PointerEvent) => document.querySelectorAll<HTMLDetailsElement>('details.gx-more[open]').forEach(d => { if (!d.contains(e.target as Node)) d.removeAttribute('open'); });
    document.addEventListener('pointerdown', out); return () => document.removeEventListener('pointerdown', out);
  }, []);
  if (!g) return null;
  const shut = (e: React.MouseEvent) => (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
  const close = () => {
    if (!window.confirm(`${fmtDate(g.date)} ka din band karein? Kal ka opening isi se banega.`)) return;
    api.galla.day(g.date, { closed: true }).then(d => { useStore.setState({ galla: d }); const s = statement(d); toast('Din band. Kal ka opening: ' + inr(s.counted ?? s.closing)); }).catch(e => toast(e.message));
  };
  const reopen = () => {
    if (!window.confirm(`${fmtDate(g.date)} ka din dobara kholein?`)) return;
    api.galla.day(g.date, { closed: false }).then(d => { useStore.setState({ galla: d }); toast('Din dobara khul gaya.'); }).catch(e => toast(e.message));
  };
  return (
    <>
      <button className="gmenu-row" onClick={e => { shut(e); useStore.setState({ gallaPreview: true }); }}><span>Preview Excel sheet</span><Eye size={16} /></button>
      <button className="gmenu-row" onClick={e => { shut(e); shareXlsx(g, toast); }}><span>Share Excel sheet</span><Share2 size={16} /></button>
      <button className="gmenu-row" onClick={e => { shut(e); api.galla.xlsx(g.date).catch(er => toast(er.message)); }}><span>Excel download</span><FileDown size={16} /></button>
      {g.day.closed_at
        ? <button className="gmenu-row" onClick={e => { shut(e); reopen(); }}><span>Din dobara kholo <small>(band {time(g.day.closed_at)})</small></span><LockOpen size={16} /></button>
        : <button className="gmenu-row" onClick={e => { shut(e); close(); }}><span>Din band karo</span><Lock size={16} /></button>}
    </>
  );
}
