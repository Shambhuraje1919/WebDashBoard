import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { Pager, usePage } from '../components/Pager';
import { useStore } from '../utils/store';
import { api, refreshData } from '../utils/api';
import { pushUndo } from '../utils/voice/undo';
import { CATEGORIES, type Product } from '../domain/types';

/** Products in the order the sheet numbers them (search applied), for voice "serial 3 se 10". */
export const shownProducts: { rows: Product[] | null } = { rows: null };

// Catalog as a spreadsheet (DSA-Web "DSA codes" look): type in a cell, leave it, it saves.
const TABS = ['Products', 'Prices', 'Branches', 'Suppliers'] as const;
type Tab = (typeof TABS)[number];
const ROWS = 50;
const NEW_ROWS = 3;

const autoName = (p: Pick<Product, 'brand' | 'size_name' | 'volume_ml' | 'packing'>) =>
  [p.brand, p.size_name, p.volume_ml && `${p.volume_ml} ml`, p.packing === 'Can' ? 'Can' : ''].filter(Boolean).join(' ');

/** Arrow / Enter moves like a spreadsheet: same column, next or previous row. */
function move(e: KeyboardEvent<HTMLElement>) {
  const el = e.currentTarget;
  const dir = e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey) ? 1 : e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 0;
  if (!dir || (el.tagName === 'SELECT' && e.key !== 'Enter')) return;
  e.preventDefault();
  const r = Number(el.dataset.r) + dir, c = el.dataset.c;
  (el.closest('table')?.querySelector(`[data-r="${r}"][data-c="${c}"]`) as HTMLElement | null)?.focus();
}

function Cell({ value, onSave, r, c, num, placeholder }: { value: string; onSave: (v: string) => void; r: number; c: string; num?: boolean; placeholder?: string }) {
  const staff = useStore(s => s.role) === 'Staff'; // staff read the catalogue, only the owner edits it
  return (
    <input key={value} className="sheet-in" readOnly={staff} defaultValue={value} data-r={r} data-c={c} placeholder={placeholder}
      inputMode={num ? 'decimal' : undefined} onKeyDown={move}
      onBlur={e => { const v = e.target.value.trim(); if (v !== value) onSave(v); }} />
  );
}
function Pick({ value, options, onSave, r, c }: { value: string; options: string[]; onSave: (v: string) => void; r: number; c: string }) {
  const staff = useStore(s => s.role) === 'Staff';
  return (
    <select className="sheet-in" disabled={staff} value={value} data-r={r} data-c={c} onKeyDown={move} onChange={e => onSave(e.target.value)}>
      {!value && <option value="" />}
      {options.map(o => <option key={o}>{o}</option>)}
    </select>
  );
}

export function Catalog({ toast }: { toast: (m: string) => void }) {
  const catalog = useStore(s => s.catalog);
  const tab = useStore(s => s.catalogTab);
  const setTab = (t: Tab) => useStore.setState({ catalogTab: t });
  const staff = useStore(s => s.role) === 'Staff'; // staff: products only (no prices, branches, suppliers)
  useEffect(() => { if (staff && tab !== 'Products') setTab('Products'); }, [staff, tab]);
  const [q, setQ] = useState('');
  const [supplier, setSupplier] = useState('central');
  const [busy, setBusy] = useState(0);
  const [failed, setFailed] = useState(false);
  const fresh = useRef<string[]>([]); // products added here stay on top so you keep typing in them

  const found = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (catalog?.products ?? []).filter(p => words.every(w => `${p.name} ${p.brand} ${p.company} ${p.category}`.toLowerCase().includes(w)));
    const top = fresh.current.map(id => list.find(p => p.id === id)).filter(Boolean) as Product[];
    return [...top, ...list.filter(p => !fresh.current.includes(p.id))];
  }, [catalog, q]);
  shownProducts.rows = found;
  const priceRows = useMemo(() => found.flatMap(p => p.case_sizes.map(cs => ({ p, cs }))), [found]);
  const prodPage = usePage(found, ROWS);
  const pricePage = usePage(priceRows, ROWS);
  if (!catalog) return <p className="muted">Loading…</p>;

  const run = async <T,>(p: Promise<T>) => {
    setBusy(b => b + 1);
    try { const r = await p; setFailed(false); await refreshData(); return r; }
    catch (e) { setFailed(true); toast((e as Error).message); }
    finally { setBusy(b => b - 1); }
  };

  // ---------- products ----------
  const saveProduct = (p: Product, patch: Partial<Product>) => {
    const next = { ...p, ...patch };
    if (patch.brand !== undefined || patch.size_name !== undefined || patch.volume_ml !== undefined || patch.packing !== undefined)
      if (p.name === autoName(p) || !p.name) next.name = autoName(next); // name follows the parts unless typed by hand
    const { id, ...body } = next as Product & { id: string };
    run(api.saveProduct(body, id));
  };
  const addProduct = async (field: string, v: string) => {
    if (!v) return;
    const base: Partial<Product> = { brand: '', category: 'Other', size_name: null, volume_ml: null, packing: 'Bottle', case_sizes: [12], company: '', type: null, sku: '' };
    const p = { ...base, [field]: field === 'volume_ml' ? Number(v) || null : v } as Product;
    if (!p.brand) p.brand = v;
    p.name = autoName(p) || v;
    const r = await run(api.saveProduct(p));
    if (r && (r as Product & { id: string }).id) fresh.current = [(r as Product & { id: string }).id, ...fresh.current];
  };
  const cases = (v: string) => v.split(/[,/ ]+/).map(Number).filter(n => Number.isInteger(n) && n > 0);

  // ---------- prices ----------
  const price = (pid: string, cs: number) => catalog.prices.find(p => p.supplier_id === supplier && p.product_id === pid && p.case_size === cs);
  const savePrice = (pid: string, cs: number, field: 'bottle_paise' | 'case_paise', rupees: string) => {
    const cur = price(pid, cs);
    const v = rupees === '' ? null : Math.round(Number(rupees) * 100);
    if (Number.isNaN(v)) return toast('Price must be a number');
    run(api.savePrice({ product_id: pid, supplier_id: supplier, case_size: cs,
      bottle_paise: field === 'bottle_paise' ? v : cur?.bottle_paise ?? null, case_paise: field === 'case_paise' ? v : cur?.case_paise ?? null }));
  };
  const rs = (p?: number | null) => (p == null ? '' : String(p / 100));

  const status = busy ? 'Saving…' : failed ? 'Not saved — check the cell' : 'All changes saved';
  const kind = tab === 'Branches' ? 'shops' : 'suppliers';

  return (
    <div className="catalog-sheet">
      <nav className="sheet-tabs" role="tablist">
        {TABS.filter(t => !staff || t === 'Products').map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}
      </nav>

      {(tab === 'Products' || tab === 'Prices') && (
        <div className="sheet-bar">
          <input className="inp search" type="search" placeholder="Search product, brand, company" value={q} onChange={e => setQ(e.target.value)} aria-label="Search products" />
          {tab === 'Prices' && (
            <select className="inp narrow-inp" value={supplier} onChange={e => setSupplier(e.target.value)} aria-label="Price list">
              <option value="central">Central price</option>
              {catalog.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <span className="muted small">{tab === 'Products' ? `${found.length.toLocaleString('en-IN')} products` : 'Case price is separate, not bottle × case. Blank supplier price = central price.'}</span>
        </div>
      )}

      <div className="sheet">
        <div className="sheet-scroll">
          {tab === 'Products' && (
            <table>
              <thead><tr><th className="sr">Sr. no</th><th>BRAND</th><th className="wide">PRODUCT NAME</th><th>CATEGORY</th><th>SIZE</th><th>ML</th><th>PACKING</th><th>CASE SIZES</th><th>COMPANY</th><th className="act" /></tr></thead>
              <tbody>
                {prodPage.rows.map((p, i) => {
                  const r = i;
                  return (
                    <tr key={p.id}>
                      <td className="sr">{prodPage.page * ROWS + i + 1}</td>
                      <td><Cell r={r} c="brand" value={p.brand} onSave={v => v && saveProduct(p, { brand: v })} /></td>
                      <td><Cell r={r} c="name" value={p.name} onSave={v => v && saveProduct(p, { name: v })} /></td>
                      <td><Pick r={r} c="cat" value={p.category} options={[...new Set([...CATEGORIES, p.category])]} onSave={v => saveProduct(p, { category: v })} /></td>
                      <td><Cell r={r} c="size" value={p.size_name ?? ''} onSave={v => saveProduct(p, { size_name: v || null })} /></td>
                      <td><Cell r={r} c="ml" num value={p.volume_ml ? String(p.volume_ml) : ''} onSave={v => saveProduct(p, { volume_ml: Number(v) || null })} /></td>
                      <td><Pick r={r} c="pack" value={p.packing} options={['Bottle', 'Can']} onSave={v => saveProduct(p, { packing: v as Product['packing'] })} /></td>
                      <td><Cell r={r} c="cases" value={p.case_sizes.join(', ')} onSave={v => cases(v).length ? saveProduct(p, { case_sizes: cases(v) }) : toast('Case size like 12 or 6, 12')} /></td>
                      <td><Cell r={r} c="co" value={p.company} onSave={v => saveProduct(p, { company: v })} /></td>
                      <td className="act"><button className="icon-btn owner-only" aria-label={`Delete ${p.name}`} onClick={() => confirm(`Delete ${p.name}?`) && run(api.removeProducts([p.id]).then(({ removed }) => pushUndo(`${p.name} delete`, () => api.restoreProducts(removed))))}><Trash2 size={15} /></button></td>
                    </tr>
                  );
                })}
                {Array.from({ length: NEW_ROWS }, (_, k) => {
                  const r = prodPage.rows.length + k;
                  return (
                    <tr key={`new-${k}-${catalog.products.length}`} className="blank owner-only">
                      <td className="sr">{prodPage.page * ROWS + r + 1}</td>
                      <td><Cell r={r} c="brand" value="" placeholder={k === 0 ? 'New brand…' : ''} onSave={v => addProduct('brand', v)} /></td>
                      <td><Cell r={r} c="name" value="" onSave={v => addProduct('name', v)} /></td>
                      <td /><td /><td /><td /><td /><td /><td className="act" />
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {tab === 'Prices' && (
            <table>
              <thead><tr><th className="sr">Sr. no</th><th className="wide">PRODUCT</th><th>CASE OF</th><th>BOTTLE ₹</th><th>CASE ₹</th></tr></thead>
              <tbody>
                {pricePage.rows.map(({ p, cs }, i) => {
                  const pr = price(p.id, cs);
                  return (
                    <tr key={`${supplier}-${p.id}-${cs}`}>
                      <td className="sr">{pricePage.page * ROWS + i + 1}</td>
                      <td className="ro">{p.name}</td>
                      <td className="ro">{cs}</td>
                      <td><Cell r={i} c="bottle" num value={rs(pr?.bottle_paise)} onSave={v => savePrice(p.id, cs, 'bottle_paise', v)} /></td>
                      <td><Cell r={i} c="case" num value={rs(pr?.case_paise)} onSave={v => savePrice(p.id, cs, 'case_paise', v)} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {(tab === 'Branches' || tab === 'Suppliers') && (
            <table>
              <thead><tr><th className="sr">Sr. no</th><th className="wide">{tab === 'Branches' ? 'BRANCH NAME' : 'SUPPLIER NAME'}</th>{kind === 'suppliers' && <th>WHATSAPP NO.</th>}<th className="act" /></tr></thead>
              <tbody>
                {catalog[kind].map((x, i) => (
                  <tr key={x.id}>
                    <td className="sr">{i + 1}</td>
                    <td className="ro">{x.name}</td>
                    {kind === 'suppliers' && <td><Cell r={i} c="phone" value={(x as { phone?: string }).phone ?? ''} placeholder="98xxxxxxxx" onSave={v => run(api.patchNamed(kind, x.id, { phone: v }))} /></td>}
                    <td className="act"><button className="icon-btn owner-only" aria-label={`Remove ${x.name}`} onClick={() => confirm(`Remove ${x.name}?`) && run(api.removeNamed(kind, x.id).then(() => pushUndo(`${x.name} hata diya`, () => api.restore(kind, x))))}><Trash2 size={15} /></button></td>
                  </tr>
                ))}
                {Array.from({ length: NEW_ROWS }, (_, k) => {
                  const r = catalog[kind].length + k;
                  return (
                    <tr key={`new-${k}-${catalog[kind].length}`} className="blank owner-only">
                      <td className="sr">{r + 1}</td>
                      <td><Cell r={r} c="name" value="" placeholder={k === 0 ? `New ${tab === 'Branches' ? 'branch' : 'supplier'}…` : ''} onSave={v => v && run(api.addNamed(kind, v))} /></td>
                      {kind === 'suppliers' && <td />}
                      <td className="act" />
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <footer className="sheet-foot">
          {tab === 'Products' && <Pager {...prodPage} />}
          {tab === 'Prices' && <Pager {...pricePage} />}
          <span className={`grow sheet-status ${failed ? 'err' : 'muted'}`}>{status}</span>
        </footer>
      </div>
    </div>
  );
}
