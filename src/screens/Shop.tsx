// Dukaan: today's briefing, stock, udhaar book, scheme money, excise register, shop details.
// Everything here also works by voice (see shopTools.ts); the buttons are for when typing is easier.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Printer, MessageCircle, PackageCheck, Trash2, FileDown } from 'lucide-react';
import { registerPdf, khataPdf, claimPdf } from '../utils/shopPdf';
import { useStore, type ShopTab } from '../utils/store';
import { api, refreshShop } from '../utils/api';
import { inr } from '../domain/money';
import { stockOf, lowStock, salesOn, salesValue, register, shortages, khataBalances, claimSummary, reminders, dayWord, iso, addDays } from '../domain/shop';
import { expiring, whenWord } from '../utils/alerts';
import { pushUndo } from '../utils/voice/undo';
import type { PO, Product } from '../domain/types';

const TABS: ShopTab[] = ['Aaj', 'Stock', 'Udhaar', 'Scheme paisa', 'Register', 'License'];
const STAFF_TABS: ShopTab[] = ['Aaj', 'Stock', 'Udhaar'];
const fmt = (d?: string) => (d ? new Date(d + 'T00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const casesWord = (n: number, cs: number) => {
  const c = Math.trunc(n / cs), l = n % cs;
  return [c && `${c} peti`, l && `${l} bottle`].filter(Boolean).join(' ') || '0';
};

export function Shop({ toast }: { toast: (m: string) => void }) {
  const tab = useStore(s => s.shopTab);
  const staff = useStore(s => s.role) === 'Staff'; // staff: Aaj, Stock, Udhaar only
  useEffect(() => { if (staff && !STAFF_TABS.includes(tab)) useStore.setState({ shopTab: 'Aaj' }); }, [staff, tab]);
  const shop = useStore(s => s.shop);
  const catalog = useStore(s => s.catalog);
  useEffect(() => { refreshShop().catch(e => toast(e.message)); }, []);
  if (!shop || !catalog) return <p className="muted">Loading…</p>;
  return (
    <div className="shop">
      <nav className="sheet-tabs" role="tablist">
        {TABS.filter(t => !staff || STAFF_TABS.includes(t)).map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => useStore.setState({ shopTab: t })}>{t}</button>)}
      </nav>
      {tab === 'Aaj' && <Today />}
      {tab === 'Stock' && <Stock toast={toast} />}
      {tab === 'Udhaar' && <Udhaar toast={toast} />}
      {tab === 'Scheme paisa' && <SchemeMoney toast={toast} />}
      {tab === 'Register' && <Register />}
      {tab === 'License' && <Details toast={toast} />}
    </div>
  );
}

function useBook() {
  const shop = useStore(s => s.shop)!;
  const catalog = useStore(s => s.catalog)!;
  const byId = useMemo(() => new Map(catalog.products.map(p => [p.id, p])), [catalog]);
  const supName = (id: string) => catalog.suppliers.find(s => s.id === id)?.name ?? id;
  return { shop, catalog, byId, supName };
}

/** Product box: type a few words, pick from the list. */
function ProductPick({ value, onPick }: { value: string; onPick: (p: Product | null, text: string) => void }) {
  const catalog = useStore(s => s.catalog)!;
  return (
    <>
      <input className="inp" list="shop-products" placeholder="Product (jaise Royal Stag Quarter)" value={value}
        onChange={e => onPick(catalog.products.find(p => p.name === e.target.value) ?? null, e.target.value)} aria-label="Product" />
      <datalist id="shop-products">{catalog.products.map(p => <option key={p.id} value={p.name} />)}</datalist>
    </>
  );
}

function Tile({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className={`tile ${warn ? 'warn' : ''}`}>
      <span className="tile-label">{label}</span>
      <strong className="tile-value">{value}</strong>
      {sub && <span className="muted small">{sub}</span>}
    </div>
  );
}

function Today() {
  const { shop, catalog, byId, supName } = useBook();
  const staff = useStore(s => s.role) === 'Staff'; // no money for staff: bottles only, no supplier dues or license
  const today = iso(), yday = addDays(today, -1);
  const soldToday = salesOn(shop.moves, today), soldYday = salesOn(shop.moves, yday);
  const low = lowStock(shop.moves, catalog.products);
  const claims = claimSummary(shop.owed, shop.claims).filter(c => c.due > 0);
  const khata = khataBalances(shop.khata).filter(k => k.due > 0);
  const { dry, lic } = reminders(shop.info);
  const soon = expiring(7);
  const bottles = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  const notes = [
    dry && `${dayWord(dry) === 'aaj' ? 'Aaj' : dayWord(dry)} dry day hai (${fmt(dry)}). Stock pehle bhar lo.`,
    !staff && lic && `License ${fmt(lic)} ko khatam ho raha hai.`,
    soon.length && `${soon.length} scheme jaldi khatam (pehla ${whenWord(soon[0].end_date)}): ${soon.slice(0, 3).map(s => s.name).join(', ')}.`,
    low.length && `Kam stock: ${low.slice(0, 3).map(x => x.p.name).join(', ')}${low.length > 3 ? ` aur ${low.length - 3}` : ''}.`,
  ].filter(Boolean) as string[];
  return (
    <div className="shop-grid">
      <div className="tiles">
        <Tile label="Aaj ki bikri" value={staff ? `${bottles(soldToday)} bottle` : inr(salesValue(soldToday, catalog.prices))} sub={staff ? undefined : `${bottles(soldToday)} bottle`} />
        <Tile label="Kal ki bikri" value={staff ? `${bottles(soldYday)} bottle` : inr(salesValue(soldYday, catalog.prices))} sub={staff ? undefined : `${bottles(soldYday)} bottle`} />
        <Tile label="Kam stock" value={String(low.length)} sub="1 peti se kam" warn={low.length > 0} />
        {!staff && <Tile label="Scheme ka paisa baaki" value={inr(claims.reduce((s, c) => s + c.due, 0))} sub={`${claims.length} supplier`} warn={claims.length > 0} />}
        <Tile label="Udhaar baaki" value={inr(khata.reduce((s, k) => s + k.due, 0))} sub={`${khata.length} log`} />
      </div>
      <section className="card">
        <div className="card-head"><h2>Aaj dhyan do</h2></div>
        {notes.length ? <ul className="notes">{notes.map(n => <li key={n}>{n}</li>)}</ul> : <p className="muted">Sab theek hai. Koi zaroori baat nahi.</p>}
      </section>
      <section className="card">
        <div className="card-head"><h2>Aaj ki bikri</h2><span className="muted small">Bolo: "Aaj 12 peti Kingfisher bika"</span></div>
        <SaleForm />
        {soldToday.size ? (
          <table className="table"><thead><tr><th>Product</th><th>Bika</th>{!staff && <th>Rate se</th>}</tr></thead>
            <tbody>{[...soldToday.entries()].map(([id, n]) => { const p = byId.get(id); return (
              <tr key={id}><td>{p?.name ?? id}</td><td>{p ? casesWord(n, p.case_sizes[0] ?? 12) : n}</td>{!staff && <td>{inr(n * (catalog.prices.find(x => x.product_id === id && x.supplier_id === 'central')?.bottle_paise ?? 0))}</td>}</tr>); })}</tbody>
          </table>) : <p className="muted">Aaj abhi tak kuch nahi likha.</p>}
      </section>
      {!staff && claims.length > 0 && <p className="muted small">Sabse zyada baaki: {supName(claims[0].supplier_id)} {inr(claims[0].due)}.</p>}
    </div>
  );
}

function SaleForm() {
  const [p, setP] = useState<Product | null>(null);
  const [text, setText] = useState('');
  const [cases, setCases] = useState('');
  const [loose, setLoose] = useState('');
  const add = async () => {
    if (!p) return;
    const units = (Number(cases) || 0) * (p.case_sizes[0] ?? 12) + (Number(loose) || 0);
    if (!units) return;
    const { rows } = await api.shop.addMoves([{ product_id: p.id, units: -units, kind: 'sale', date: iso() }]);
    pushUndo(`${p.name} ki bikri hata`, () => api.shop.delMoves(rows.map(r => r.id)));
    setP(null); setText(''); setCases(''); setLoose('');
    await refreshShop();
  };
  return (
    <div className="shop-form">
      <ProductPick value={text} onPick={(x, t) => { setP(x); setText(t); }} />
      <input className="inp narrow-inp" inputMode="numeric" placeholder="Peti" value={cases} onChange={e => setCases(e.target.value)} aria-label="Cases" />
      <input className="inp narrow-inp" inputMode="numeric" placeholder="Bottle" value={loose} onChange={e => setLoose(e.target.value)} aria-label="Bottles" />
      <button className="btn primary" disabled={!p} onClick={add}>Bikri likho</button>
    </div>
  );
}

function Stock({ toast }: { toast: (m: string) => void }) {
  const { shop, catalog, byId } = useBook();
  const [pos, setPos] = useState<PO[]>([]);
  const tick = useStore(s => s.poSavedTick);
  useEffect(() => { api.pos().then(setPos).catch(() => {}); }, [tick]);
  const st = stockOf(shop.moves);
  const rows = [...st.entries()].map(([id, n]) => ({ p: byId.get(id), n })).filter(x => x.p).sort((a, b) => a.n - b.n) as { p: Product; n: number }[];
  const waiting = pos.filter(p => !shop.received.includes(p.id)).slice(0, 8);
  const short = shortages(shop.moves, catalog.products);
  const [p, setP] = useState<Product | null>(null);
  const [text, setText] = useState('');
  const [count, setCount] = useState('');
  const doCount = async () => {
    if (!p || count === '') return;
    const expected = st.get(p.id) ?? 0, diff = Number(count) - expected;
    const { rows: made } = await api.shop.addMoves([{ product_id: p.id, units: diff, kind: diff === 0 && !st.has(p.id) ? 'open' : 'count', expected, date: iso() }]);
    pushUndo(`${p.name} ki ginti hata`, () => api.shop.delMoves(made.map(r => r.id)));
    toast(diff < 0 ? `${-diff} bottle kam hai!` : diff > 0 ? `${diff} bottle zyada mila` : 'Ginti barabar hai');
    setP(null); setText(''); setCount('');
    await refreshShop();
  };
  const receive = async (po: PO) => {
    try {
      const { rows: made } = await api.shop.receivePO(po.id);
      pushUndo(`PO ${po.no} ka maal hata`, () => api.shop.delMoves(made.map(r => r.id)));
      toast(`PO ${po.no} ka maal stock mein`);
      await refreshShop();
    } catch (e) { toast((e as Error).message); }
  };
  return (
    <div className="shop-grid">
      {waiting.length > 0 && (
        <section className="card">
          <div className="card-head"><h2>Maal aana baaki</h2><span className="muted small">Bolo: "PO 10 ka maal aa gaya"</span></div>
          <div className="po-wait">{waiting.map(po => (
            <button key={po.id} className="btn" onClick={() => receive(po)}><PackageCheck size={16} /> PO {po.no} aa gaya</button>))}</div>
        </section>
      )}
      <section className="card">
        <div className="card-head"><h2>Ginti (count)</h2><span className="muted small">Bolo: "Royal Stag Quarter 40 bottle hai"</span></div>
        <div className="shop-form">
          <ProductPick value={text} onPick={(x, t) => { setP(x); setText(t); }} />
          <input className="inp narrow-inp" inputMode="numeric" placeholder="Kitni bottle" value={count} onChange={e => setCount(e.target.value)} aria-label="Counted bottles" />
          <button className="btn primary" disabled={!p || count === ''} onClick={doCount}>Ginti likho</button>
        </div>
        {short.length > 0 && <>
          <h3 className="sub">Kam mila (30 din)</h3>
          <ul className="notes warn-list">{short.slice(0, 8).map(s => <li key={s.id}>{fmt(s.date)}: {s.p?.name}: {-s.units} bottle kam (hona tha {s.expected})</li>)}</ul>
        </>}
      </section>
      <section className="card">
        <div className="card-head"><h2>Stock</h2><span className="muted small">{rows.length} products</span></div>
        {rows.length ? (
          <table className="table"><thead><tr><th>Product</th><th>Abhi</th><th>Haal</th></tr></thead>
            <tbody>{rows.map(({ p, n }) => (
              <tr key={p.id} className={n < (p.case_sizes[0] ?? 12) ? 'low' : ''}><td>{p.name}</td><td>{casesWord(n, p.case_sizes[0] ?? 12)}</td>
                <td>{n <= 0 ? <span className="pill">Khatam</span> : n < (p.case_sizes[0] ?? 12) ? <span className="pill">Kam</span> : <span className="pill pill-ok">Theek</span>}</td></tr>))}</tbody>
          </table>) : <p className="muted">Stock abhi khaali hai. Pehle ginti likho ya PO ka maal aane do.</p>}
      </section>
    </div>
  );
}

function Udhaar({ toast }: { toast: (m: string) => void }) {
  const { shop } = useBook();
  const list = khataBalances(shop.khata);
  const [name, setName] = useState(''), [amt, setAmt] = useState(''), [phone, setPhone] = useState('');
  const add = async (kind: 'give' | 'got') => {
    const rs = Number(amt);
    if (!name.trim() || !(rs > 0)) return;
    const e = await api.shop.addKhata({ name, amount_paise: Math.round(rs * 100), kind, phone: phone || undefined });
    pushUndo(`${name} ka udhaar hata`, () => api.shop.delKhata(e.id));
    setAmt(''); await refreshShop();
  };
  const remind = async (k: { name: string; phone?: string; due: number }) => {
    if (!k.phone) return toast(`${k.name} ka number nahi hai`);
    try { await api.shop.remind(k.phone, reminderText(k.name, k.due)); toast(`${k.name} ko yaad dila diya`); }
    catch (e) { toast((e as Error).message); }
  };
  return (
    <div className="shop-grid">
      <section className="card">
        <div className="card-head"><h2>Naya udhaar</h2><span className="muted small">Bolo: "Sharma ji ko 5000 udhaar diya"</span></div>
        <div className="shop-form">
          <input className="inp" placeholder="Naam" value={name} onChange={e => setName(e.target.value)} aria-label="Name" />
          <input className="inp narrow-inp" inputMode="numeric" placeholder="₹" value={amt} onChange={e => setAmt(e.target.value)} aria-label="Amount" />
          <input className="inp narrow-inp" inputMode="tel" placeholder="Mobile (optional)" value={phone} onChange={e => setPhone(e.target.value)} aria-label="Phone" />
          <button className="btn primary" onClick={() => add('give')}>Udhaar diya</button>
          <button className="btn" onClick={() => add('got')}>Paisa mila</button>
        </div>
      </section>
      <section className="card">
        <div className="card-head"><h2>Kisse kitna lena hai</h2></div>
        {list.length ? (
          <table className="table"><thead><tr><th>Naam</th><th>Baaki</th><th>Aakhri</th><th /></tr></thead>
            <tbody>{list.map(k => (
              <tr key={k.name}><td>{k.name}</td><td className={k.due > 0 ? 'due' : ''}>{inr(k.due)}</td><td>{fmt(k.last)}</td>
                <td className="row-actions">{k.due > 0 && <button className="btn small owner-only" onClick={() => remind(k)}><MessageCircle size={14} /> Yaad dilao</button>}
                  <button className="btn small" onClick={() => khataPdf(k.name).catch(e => toast(e.message))}><FileDown size={14} /> Statement</button></td></tr>))}</tbody>
          </table>) : <p className="muted">Koi udhaar nahi likha.</p>}
      </section>
    </div>
  );
}
export const reminderText = (name: string, due: number) => {
  const pr = useStore.getState().profile;
  return `Namaste ${name} ji, ${pr.shop_name ? `${pr.shop_name} ka ` : 'aapka '}${inr(due)} baaki hai. Jab ho sake de dijiye.${pr.upi ? ` UPI: ${pr.upi}` : ''} Dhanyavaad.${pr.owner_name ? ` - ${pr.owner_name}` : ''}`;
};

function SchemeMoney({ toast }: { toast: (m: string) => void }) {
  const { shop, supName, byId } = useBook();
  const rows = claimSummary(shop.owed, shop.claims);
  const [open, setOpen] = useState<string | null>(null);
  const [amt, setAmt] = useState('');
  const got = async (supplier_id: string) => {
    const rs = Number(amt);
    if (!(rs > 0)) return;
    const c = await api.shop.addClaim({ supplier_id, amount_paise: Math.round(rs * 100) });
    pushUndo(`${supName(supplier_id)} ka scheme paisa hata`, () => api.shop.delClaim(c.id));
    setAmt(''); toast('Likh liya'); await refreshShop();
  };
  return (
    <div className="shop-grid">
      <section className="card">
        <div className="card-head"><h2>Scheme ka paisa: kisse kitna lena hai</h2><span className="muted small">Bolo: "Mohan se 5000 scheme ka mila"</span></div>
        {rows.length ? (
          <table className="table"><thead><tr><th>Supplier</th><th>Bana</th><th>Mila</th><th>Baaki</th><th>Free maal</th><th /></tr></thead>
            <tbody>{rows.map(r => (<Fragment key={r.supplier_id}>
              <tr><td>{supName(r.supplier_id)}</td><td>{inr(r.earned)}</td><td>{inr(r.paid)}</td><td className={r.due > 0 ? 'due' : ''}>{inr(r.due)}</td><td>{r.free || '—'}</td>
                <td className="row-actions"><button className="btn small" onClick={() => setOpen(open === r.supplier_id ? null : r.supplier_id)}>{open === r.supplier_id ? 'Band' : 'Dekho'}</button>
                  <button className="btn small" onClick={() => claimPdf(r.supplier_id).catch(e => toast(e.message))}><FileDown size={14} /> Claim letter</button></td></tr>
              {open === r.supplier_id && <tr><td colSpan={6}>
                <ul className="notes">{r.items.map((o, i) => <li key={i}>PO {o.po_no} ({fmt(o.po_date)}): {o.scheme}: {o.amount_paise ? inr(o.amount_paise) : ''}{o.free ? ` ${o.free.qty} free ${byId.get(o.free.product_id)?.name ?? ''}` : ''}</li>)}</ul>
                <div className="shop-form"><input className="inp narrow-inp" inputMode="numeric" placeholder="₹ mila" value={amt} onChange={e => setAmt(e.target.value)} aria-label="Amount received" />
                  <button className="btn primary owner-only" onClick={() => got(r.supplier_id)}>Mila likho</button></div>
              </td></tr>}
            </Fragment>))}</tbody>
          </table>) : <p className="muted">Abhi kisi PO pe scheme ka fayda nahi bana.</p>}
      </section>
    </div>
  );
}

function Register() {
  const { shop, catalog } = useBook();
  const asked = useStore(s => s.registerDate);
  const [date, setDate] = useState(asked ?? iso());
  useEffect(() => { if (asked) { setDate(asked); useStore.setState({ registerDate: null }); } }, [asked]);
  const rows = register(shop.moves, catalog.products, date);
  const sum = (k: 'open' | 'recd' | 'sold' | 'fix' | 'close') => rows.reduce((s, r) => s + r[k], 0);
  return (
    <section className="card print-area">
      <div className="card-head">
        <h2>Daily stock register: {fmt(date)}</h2>
        <div className="row-actions no-print">
          <input className="inp narrow-inp" type="date" value={date} onChange={e => setDate(e.target.value)} aria-label="Date" />
          <button className="btn primary" onClick={() => registerPdf(date)}><FileDown size={16} /> PDF</button>
          <button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button>
        </div>
      </div>
      {shop.info.license_no && <p className="small">License no: {shop.info.license_no}</p>}
      {rows.length ? (
        <table className="table register"><thead><tr><th>#</th><th>Product</th><th>Opening</th><th>Aaya</th><th>Bika</th><th>Ginti farak</th><th>Closing</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.p.id}><td>{i + 1}</td><td>{r.p.name}</td><td>{r.open}</td><td>{r.recd}</td><td>{r.sold}</td><td>{r.fix || ''}</td><td>{r.close}</td></tr>)}</tbody>
          <tfoot><tr><td /><td>Total (bottle)</td><td>{sum('open')}</td><td>{sum('recd')}</td><td>{sum('sold')}</td><td>{sum('fix') || ''}</td><td>{sum('close')}</td></tr></tfoot>
        </table>) : <p className="muted">Is din tak koi stock nahi likha.</p>}
    </section>
  );
}

function Details({ toast }: { toast: (m: string) => void }) {
  const { shop } = useBook();
  const [no, setNo] = useState(shop.info.license_no ?? '');
  const [exp, setExp] = useState(shop.info.license_expiry ?? '');
  const [dry, setDry] = useState('');
  const save = async (p: Parameters<typeof api.shop.setInfo>[0]) => { await api.shop.setInfo(p); await refreshShop(); toast('Save ho gaya'); };
  const upcoming = shop.info.dry_days.filter(d => d >= iso());
  return (
    <div className="shop-grid">
      <section className="card">
        <div className="card-head"><h2>License</h2></div>
        <div className="shop-form">
          <input className="inp" placeholder="License number" value={no} onChange={e => setNo(e.target.value)} aria-label="License number" />
          <label className="lbl">Khatam hone ki date <input className="inp narrow-inp" type="date" value={exp} onChange={e => setExp(e.target.value)} /></label>
          <button className="btn primary owner-only" onClick={() => save({ license_no: no, license_expiry: exp })}>Save</button>
        </div>
      </section>
      <section className="card">
        <div className="card-head"><h2>Dry days</h2><span className="muted small">Bolo: "15 August dry day hai"</span></div>
        <div className="shop-form">
          <input className="inp narrow-inp" type="date" value={dry} onChange={e => setDry(e.target.value)} aria-label="Dry day" />
          <button className="btn primary owner-only" disabled={!dry} onClick={() => { save({ dry_days: [...shop.info.dry_days, dry] }); setDry(''); }}>Jodo</button>
        </div>
        {upcoming.length ? <ul className="notes">{upcoming.map(d => <li key={d}>{fmt(d)} ({dayWord(d)})
          <button className="icon-btn owner-only" aria-label={`Remove ${d}`} onClick={() => save({ dry_days: shop.info.dry_days.filter(x => x !== d) })}><Trash2 size={14} /></button></li>)}</ul>
          : <p className="muted">Koi dry day nahi likha.</p>}
      </section>
    </div>
  );
}
