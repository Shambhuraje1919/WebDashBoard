// Galla hisaab: the day's Receipt & Payment statement, laid out like the shop's paper register.
// Tap a line (1-8) to see and add its entries below. Voice fills it all (galla tool in gallaTools.ts).
import { useEffect, useRef, useState } from 'react';
import '../styles/galla.css';
import { useStore } from '../utils/store';
import { api, refreshGalla } from '../utils/api';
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
    const height = Math.min(book.offsetHeight - top, sr.height - Math.max(0, wr.top - sr.top));
    setFlip({ id: Date.now(), dir: days > 0 ? 1 : -1, dates, snap: book.cloneNode(true) as HTMLElement, top, width: book.offsetWidth, height, total, minH: book.offsetHeight });
  }), []);

  return (
    <div ref={wrap} className="gwrap" style={flip ? { minHeight: flip.minH } : undefined}>
      {!g || g.date !== date ? <section className="galla" style={{ minHeight: flip?.minH }}><p className="shri" style={{ padding: 24 }}>Loading…</p></section> : <Book g={g} head={head} toast={toast} />}
      {flip && <PageFlip key={flip.id} spec={flip} onDone={() => setFlip(f => (f?.id === flip.id ? null : f))} />}
    </div>
  );
}

function Book({ g, head, toast }: { g: GallaData; head: Head | null; toast: (m: string) => void }) {
  const s = statement(g);
  const date = g.date;
  const showCount = useStore(st => st.gallaCount);
  const setDate = (d: string) => d && useStore.setState({ gallaDate: d });
  const pick = (h: Head) => useStore.setState(st => ({ gallaHead: st.gallaHead === h ? null : h, gallaCount: false }));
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
      const rs = els.map(e => e.getBoundingClientRect());
      const box = { top: Math.max(0, Math.min(...rs.map(r => r.top))), bottom: Math.min(window.innerHeight, Math.max(...rs.map(r => r.bottom))), left: Math.min(...rs.map(r => r.left)), right: Math.max(...rs.map(r => r.right)) };
      window.dispatchEvent(new CustomEvent('spirit-avoid', { detail: box }));
    }, 450);
    return () => clearTimeout(t);
  }, [head, showCount]);
  // B and C side by side, like a ledger T: Receipts on the left, Payments on the right.
  const sub = (h: Head) => (
    <button key={h} type="button" className={`t2 sub${head === h ? ' on' : ''}`} aria-expanded={head === h} onClick={() => pick(h)}>
      <span className="lnk">{h} {HEADS[h]}</span><span className="hand">{s.heads[h] ? inr(s.heads[h]) : '—'}</span>
    </button>
  );
  const half = (k: 'B' | 'C', label: string, total: number, hs: Head[]) => (
    <div className="half">
      <div className="t2 th2"><span><b className="redink">{k}</b> {label}</span><span className="hand">{inr(total)}</span></div>
      {hs.map(sub)}
    </div>
  );
  return (
    <section className="galla" aria-label="Cash book">
      <div className="galla-top">
        <h1>Receipt &amp; Payment Statement</h1>
        <div className="galla-date">
          <button type="button" aria-label="Pichhla din" onClick={() => setDate(shift(date, -1))}>‹</button>
          <input type="date" value={date} aria-label="Tarikh" onChange={e => setDate(e.target.value)} />
          <button type="button" aria-label="Agla din" onClick={() => setDate(shift(date, 1))}>›</button>
        </div>
      </div>

      <div className="tbl">
        <div className="tr th"><span className="m" /><span className="p">Particulars</span><span className="r">₹</span></div>
        <Opening s={s} onSave={v => saveDay({ opening_paise: v })} />
        <div className="tee">
          <span className="m" />
          {half('B', 'Receipts', s.receipts, [1, 2, 3, 4])}
          {half('C', 'Payments', s.payments, [5, 6, 7, 8])}
        </div>
        <div className="tr cl"><span className="m" /><span className="p hand"><b>Closing balance</b> <small>(A+B−C)</small></span><span className="r hand"><span className="dbl">{inr(s.closing)}</span></span></div>
        <button data-zone="N" type="button" className={`tr cash${showCount ? ' on' : ''}`} aria-expanded={showCount} onClick={() => useStore.setState(st => ({ gallaCount: !st.gallaCount, gallaHead: null }))}>
          <span className="m" /><span className="p"><span className="lnk">Cash counted</span><span className="chev">{showCount ? '▾' : '▸'}</span></span><span className="r hand">{s.counted == null ? '—' : inr(s.counted)}</span>
        </button>
        {s.diff != null && (
          <div className="tr diff"><span className="m" /><span className="p hand"><b>{s.diff > 0 ? 'Extra' : s.diff < 0 ? 'Short' : 'Barabar'}</b></span>
            <span className="r">{s.diff ? <span className="circle">{s.diff > 0 ? '+' : '−'}{inr(Math.abs(s.diff))}</span> : <span className="hand">✓</span>}</span>
          </div>
        )}
      </div>

      {showCount && <div data-zone="N"><Count g={g} onSave={saveDay} /></div>}
      {head != null && <div data-zone="E"><Entries g={g} head={head} toast={toast} /></div>}

      {s.diff ? (
        <div className="gbox">
          <b style={{ color: 'var(--brown)', fontSize: 18 }}>{s.diff > 0 ? 'Extra cash' : 'Short cash'} {inr(Math.abs(s.diff))}</b>
          <span>{s.diff > 0 ? 'Ye paisa kahan se aaya? Shayad likhna bhool gaye.' : 'Paisa kahan gaya? Koi kharcha likhna bhool gaye?'} Bolo, ya yahan likho:</span>
          <Reason value={g.day.extra_note ?? ''} onSave={v => saveDay({ extra_note: v })} />
        </div>
      ) : null}

      <div className="gbtns">
        <button type="button" className="gbtn blue" onClick={() => api.galla.xlsx(date).catch(e => toast(e.message))}>Excel download</button>
        <button type="button" className="gbtn" disabled={!!g.day.closed_at} onClick={() => saveDay({ closed: true }).then(() => toast('Din band. Kal ka opening: ' + inr(s.counted ?? s.closing)))}>
          {g.day.closed_at ? 'Din band ho gaya' : 'Din band karo'}
        </button>
      </div>
      {g.day.closed_at && <p className="gclosed hand">— band: {time(g.day.closed_at)}</p>}
    </section>
  );
}

function Opening({ s, onSave }: { s: ReturnType<typeof statement>; onSave: (v: number | null) => void }) {
  const [edit, setEdit] = useState<string | null>(null);
  const done = () => { if (edit != null) { const v = edit.trim() ? paise(edit) : null; if (v == null || v >= 0) onSave(v); } setEdit(null); };
  return (
    <div className="tr grp"><span className="m redink">A</span><span className="p hand">Opening cash bal.{s.opening_auto && <small> (kal ka)</small>}</span>
      <span className="r">{edit == null
        ? <button type="button" className="lnk plain" aria-label="Opening badlo" onClick={() => setEdit(String(s.opening / 100))}>{inr(s.opening)}</button>
        : <input className="line amt" autoFocus inputMode="numeric" value={edit} aria-label="Opening cash" onChange={e => setEdit(e.target.value)} onBlur={done} onKeyDown={e => e.key === 'Enter' && done()} />}</span>
    </div>
  );
}

function Entries({ g, head, toast }: { g: GallaData; head: Head; toast: (m: string) => void }) {
  const [text, setText] = useState('');
  const [amt, setAmt] = useState('');
  const rows = g.entries.filter(e => e.head === head);
  const total = rows.reduce((a, e) => a + e.amount_paise, 0);
  const add = () => {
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
    <>
      <h2 className="ttl"><span>{head} · {HEADS[head]}</span><small>upar koi line dabao</small></h2>
      <div className="gentries">
        <div className="gd hd"><span>Date</span><span>Particulars</span><span>₹</span><span /></div>
        {rows.map(e => (
          <div key={e.id} className="gd"><span className="ink gdate">{e.date.slice(8, 10)}/{e.date.slice(5, 7)}<small>{time(e.at)}</small></span>
            <span className="ink">{e.text}{e.by && <span className="by"> · {e.by}</span>}</span>
            <span className="ink">{inr(e.amount_paise)}</span>
            <button type="button" className="x" aria-label={`${e.text} hatao`} onClick={() => del(e.id)}>×</button>
          </div>
        ))}
        {!rows.length && <div className="gd"><span /><span style={{ color: 'var(--sepia)', fontStyle: 'italic', fontSize: 16 }}>Abhi koi entry nahi. Bolo ya niche likho.</span><span /><span /></div>}
        <form className="gd add" onSubmit={e => { e.preventDefault(); add(); }}>
          <span>+</span>
          <input className="line" placeholder="kya (chai, Ashok advance…)" value={text} aria-label="Particulars" onChange={e => setText(e.target.value)} />
          <input className="line amt" placeholder="₹" inputMode="numeric" value={amt} aria-label="Rakam" onChange={e => setAmt(e.target.value)} />
          <button type="submit" className="x" style={{ color: 'var(--ink)', fontSize: 22 }} aria-label="Jodo">✓</button>
        </form>
        {rows.length > 0 && <div className="gd tot"><span /><span className="ink">Jod → line {head}</span><span className="ink"><span>{inr(total)}</span></span><span /></div>}
      </div>
    </>
  );
}

function Count({ g, onSave }: { g: GallaData; onSave: (p: Parameters<typeof api.galla.day>[1]) => void }) {
  const notes = g.day.notes ?? {};
  const set = (n: number, v: string) => { const q = Math.max(0, Math.round(Number(v) || 0)); if (q !== (notes[n] ?? 0)) onSave({ notes: { [n]: q } }); };
  const sum = notesTotal(g.day);
  return (
    <>
      <h2 className="ttl"><span>Cash count (closing)</span><small>"500 ke 40, 200 ke 12…"</small></h2>
      <div className="led top">
        {NOTES.map(n => (
          <div key={n} className="gn"><span className="ink">{n} ×</span>
            <span><input key={`${g.date}-${n}-${notes[n] ?? 0}`} className="line" inputMode="numeric" defaultValue={notes[n] || ''} placeholder="0" aria-label={`${n} ke note`} onBlur={e => set(n, e.target.value)} onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} /></span>
            <span className="ink">{notes[n] ? inr(n * 100 * notes[n]) : '—'}</span>
          </div>
        ))}
        <div className="gn"><span className="ink">Sikke</span>
          <span><input key={`${g.date}-c-${g.day.coins_paise ?? 0}`} className="line" inputMode="numeric" defaultValue={g.day.coins_paise ? g.day.coins_paise / 100 : ''} placeholder="0" aria-label="Sikke" onBlur={e => { const v = paise(e.target.value || '0'); if (v >= 0 && v !== (g.day.coins_paise ?? 0)) onSave({ coins_paise: v }); }} /></span>
          <span className="ink">{g.day.coins_paise ? inr(g.day.coins_paise) : '—'}</span>
        </div>
        <div className="gn" style={{ fontWeight: 700 }}><span /><span className="ink">Jod{g.day.counted_paise != null && <span className="by"> (bola hua total)</span>}</span><span className="ink">{inr(g.day.counted_paise ?? sum)}</span></div>
      </div>
    </>
  );
}

function Reason({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <input className="line" placeholder="jaise: Ramesh ka udhaar wapas" value={v} aria-label="Kahan se aaya" onChange={e => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />;
}
