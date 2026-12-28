import { useMemo, useState, type FormEvent } from 'react';
import { AutoInput } from '../components/AutoInput';
import { Pager, usePage } from '../components/Pager';
import { Trash2, X } from 'lucide-react';
import { useStore } from '../utils/store';
import { api, refreshData } from '../utils/api';
import { CATEGORIES, type Product } from '../domain/types';

const blank = { brand: '', category: 'Whiskey', name: '', size_name: '', volume_ml: '', type: 'Regular', packing: 'Bottle', case_sizes: '12', company: '', sku: '' };

export function Catalog({ toast }: { toast: (m: string) => void }) {
  const catalog = useStore(s => s.catalog);
  const [form, setForm] = useState(blank);
  const [supplier, setSupplier] = useState('central');
  const [names, setNames] = useState({ shops: '', suppliers: '' });
  const opts = useMemo(() => {
    const ps = catalog?.products ?? [];
    const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter(Boolean) as string[])].map(label => ({ label }));
    return {
      brands: uniq(ps.map(p => p.brand)),
      sizes: uniq(['Quarter', 'Pint', 'Nip', ...ps.map(p => p.size_name)]),
      ml: uniq(['750', '700', '375', '180', '90', '60', '50', '1000', '650', '500', '330', '360', ...ps.map(p => (p.volume_ml ? String(p.volume_ml) : null))]),
      cases: uniq(['12', '24', '48', '6', '6,12', '100', '20', ...ps.map(p => p.case_sizes.join(','))]),
    };
  }, [catalog]);
  // Search + 10 rows a page: the catalogue has 1000+ products.
  const [q, setQ] = useState('');
  const found = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (catalog?.products ?? []).filter(p => words.every(w => `${p.name} ${p.brand} ${p.company} ${p.category}`.toLowerCase().includes(w)));
  }, [catalog, q]);
  const priceRows = useMemo(() => found.flatMap(p => p.case_sizes.map(cs => ({ p, cs }))), [found]);
  const prodPage = usePage(found);
  const pricePage = usePage(priceRows);
  if (!catalog) return <p className="muted">Loading…</p>;

  const run = async (p: Promise<unknown>, msg?: string) => {
    try { await p; if (msg) toast(msg); await refreshData(); } catch (e) { toast((e as Error).message); }
  };

  function addProduct(e: FormEvent) {
    e.preventDefault();
    const name = form.name || [form.brand, form.size_name, form.volume_ml && `${form.volume_ml} ml`, form.packing === 'Can' ? 'Can' : ''].filter(Boolean).join(' ');
    run(api.saveProduct({ ...form, name, volume_ml: form.volume_ml ? Number(form.volume_ml) : null,
      type: (form.type || null) as Product['type'], size_name: form.size_name || null,
      case_sizes: form.case_sizes.split(',').map(Number) as any } as Partial<Product>), 'Product added').then(() => setForm(blank));
  }

  const price = (pid: string, cs: number) => catalog.prices.find(p => p.supplier_id === supplier && p.product_id === pid && p.case_size === cs);
  const savePrice = (pid: string, cs: number, field: 'bottle_paise' | 'case_paise', rupees: string) => {
    const cur = price(pid, cs);
    const v = rupees === '' ? null : Math.round(Number(rupees) * 100);
    if ((cur?.[field] ?? null) === v) return;
    run(api.savePrice({ product_id: pid, supplier_id: supplier, case_size: cs,
      bottle_paise: field === 'bottle_paise' ? v : cur?.bottle_paise ?? null, case_paise: field === 'case_paise' ? v : cur?.case_paise ?? null }));
  };
  const rs = (p?: number | null) => (p == null ? '' : String(p / 100));

  return (
    <div className="catalog">
      <section className="card">
        <header className="card-head"><h2>Products</h2><span className="muted small">{catalog.products.length}</span></header>
        <input className="inp search cat-search" type="search" placeholder="Search products, brand, company (filters both tables)" value={q} onChange={e => setQ(e.target.value)} aria-label="Search products" />
        <form className="prod-form" onSubmit={addProduct}>
          <AutoInput inputClassName="inp" required placeholder="Brand" value={form.brand} options={opts.brands} onChange={t => setForm({ ...form, brand: t })}
            onPick={o => { const p = catalog.products.find(x => x.brand === o.label); if (p) setForm(f => ({ ...f, brand: o.label, category: p.category, company: p.company })); }} />
          <select className="inp" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
          <AutoInput inputClassName="inp" placeholder="Size (Quarter…)" value={form.size_name} options={opts.sizes} onChange={t => setForm({ ...form, size_name: t })} />
          <AutoInput inputClassName="inp" inputMode="numeric" placeholder="ml" value={form.volume_ml} options={opts.ml} onChange={t => setForm({ ...form, volume_ml: t.replace(/[^0-9]/g, '') })} />
          <select className="inp" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}><option>Regular</option><option>Imported</option><option value="">—</option></select>
          <select className="inp" value={form.packing} onChange={e => setForm({ ...form, packing: e.target.value })}><option>Bottle</option><option>Can</option></select>
          <AutoInput inputClassName="inp" required inputMode="numeric" placeholder="Case sizes e.g. 6,12" value={form.case_sizes} options={opts.cases} onChange={t => setForm({ ...form, case_sizes: t })} />
          <button className="btn primary">Add</button>
        </form>
        <table className="table">
          <thead><tr><th>Product</th><th>Category</th><th>Size</th><th>Type</th><th>Packing</th><th>Case</th><th /></tr></thead>
          <tbody>
            {prodPage.rows.map(p => (
              <tr key={p.id}>
                <td data-label="Product"><b>{p.name}</b><div className="muted small">{p.brand}{p.company ? ` · ${p.company}` : ''}</div></td>
                <td data-label="Category">{p.category}</td>
                <td data-label="Size">{[p.size_name, p.volume_ml && `${p.volume_ml} ml`].filter(Boolean).join(' · ') || '—'}</td>
                <td data-label="Type">{p.type ?? '—'}</td>
                <td data-label="Packing">{p.packing}</td>
                <td data-label="Case">{p.case_sizes.join(' / ')}</td>
                <td><button className="icon-btn" aria-label="Delete" onClick={() => confirm(`Delete ${p.name}?`) && run(api.removeProduct(p.id), 'Deleted')}><Trash2 size={16} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager {...prodPage} />
      </section>

      <section className="card">
        <header className="card-head">
          <h2>Prices</h2>
          <select className="inp narrow-inp" value={supplier} onChange={e => setSupplier(e.target.value)} aria-label="Price list">
            <option value="central">Central price</option>
            {catalog.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </header>
        <p className="muted small">The case price is separate, not bottle × case size. A supplier price that is blank falls back to the central price.</p>
        <table className="table">
          <thead><tr><th>Product</th><th>Case of</th><th>Bottle ₹</th><th>Case ₹</th></tr></thead>
          <tbody>
            {pricePage.rows.map(({ p, cs }) => {
              const pr = price(p.id, cs);
              return (
                <tr key={`${supplier}-${p.id}-${cs}`}>
                  <td data-label="Product">{p.name}</td>
                  <td data-label="Case of">{cs}</td>
                  <td data-label="Bottle ₹"><input className="inp cell" type="number" inputMode="decimal" defaultValue={rs(pr?.bottle_paise)} onBlur={e => savePrice(p.id, cs, 'bottle_paise', e.target.value)} /></td>
                  <td data-label="Case ₹"><input className="inp cell" type="number" inputMode="decimal" defaultValue={rs(pr?.case_paise)} onBlur={e => savePrice(p.id, cs, 'case_paise', e.target.value)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Pager {...pricePage} />
      </section>

      <div className="two">
        {(['shops', 'suppliers'] as const).map(kind => (
          <section className="card" key={kind}>
            <header className="card-head"><h2>{kind === 'shops' ? 'Shops' : 'Suppliers'}</h2></header>
            <div className="chips">
              {catalog[kind].map(x => (
                <span className="chip" key={x.id}>{x.name}<button aria-label={`Remove ${x.name}`} onClick={() => confirm(`Remove ${x.name}?`) && run(api.removeNamed(kind, x.id))}><X size={12} /></button></span>
              ))}
            </div>
            <form className="add-row" onSubmit={e => { e.preventDefault(); if (names[kind].trim()) run(api.addNamed(kind, names[kind]), 'Added').then(() => setNames({ ...names, [kind]: '' })); }}>
              <input className="inp" placeholder={`New ${kind === 'shops' ? 'shop' : 'supplier'}`} value={names[kind]} onChange={e => setNames({ ...names, [kind]: e.target.value })} />
              <button className="btn">Add</button>
            </form>
          </section>
        ))}
      </div>
    </div>
  );
}
