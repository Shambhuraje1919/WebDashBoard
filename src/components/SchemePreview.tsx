import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, AlertTriangle, Plus, X } from 'lucide-react';
import { useStore } from '../utils/store';
import { AutoInput, type Option } from './AutoInput';
import { buildScheme, resolveProducts, type SchemeDraft } from '../domain/draft';
import type { Unit, PriceKind } from '../domain/types';

const EMPTY = { products: [], prices: [], shops: [], suppliers: [] };
function Row({ hot, label, children }: { hot: boolean; label: string; children: ReactNode }) {
  return <div className={`field ${hot ? 'is-hot' : ''}`}><dt>{label}</dt><dd>{children}</dd></div>;
}

/** Comma list with autocomplete; keeps the typed text (incl. a trailing comma) while focused. */
function ListAuto({ value, onChange, options, placeholder }: { value: string[]; onChange: (v: string[]) => void; options: Option[]; placeholder: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <AutoInput className="grow-auto" inputClassName="fld" multi value={text ?? value.join(', ')} options={options} placeholder={placeholder}
      onFocus={() => setText(value.join(', ') + (value.length ? ', ' : ''))}
      onBlur={() => setText(null)}
      onChange={t => { setText(t); onChange(t.split(',').map(x => x.trim()).filter(Boolean)); }} />
  );
}

/** One-tap product add: type a few letters, Tab/Enter or tap to add. */
function ProductAdd({ options, onAdd }: { options: Option[]; onAdd: (id: string) => void }) {
  const [text, setText] = useState('');
  return (
    <AutoInput className="add-auto" inputClassName="add-inp" value={text} options={options} placeholder="+ Add product"
      onChange={setText} onPick={o => { if (o.value) onAdd(o.value); setTimeout(() => setText(''), 0); }} />
  );
}

const KINDS = [
  ['FREE_GOODS', 'Free goods', 'Buy X, get Y free'],
  ['RATE', 'Rate', 'Lower price for more'],
  ['TARGET', 'Target', 'Total between dates'],
] as const;

/** "given_by (company or supplier name)" → "Given by". */
const nice = (b: string) => {
  const head = b.split(/[:(]/)[0].trim().replace(/_/g, ' ');
  return head.charAt(0).toUpperCase() + head.slice(1);
};

/** Live, editable view of the scheme being recorded. Voice fills it; the owner can correct anything. */
export function SchemePreview({ onSave, saving }: { onSave: (status: 'draft' | 'active') => void; saving: boolean }) {
  const d = useStore(s => s.draft);
  const flash = useStore(s => s.flash);
  const catalog = useStore(s => s.catalog) ?? EMPTY;
  const set = useStore(s => s.setDraft);
  const reset = useStore(s => s.reset);
  const [, tick] = useState(0);
  useEffect(() => { const t = setTimeout(() => tick(x => x + 1), 1300); return () => clearTimeout(t); }, [flash]);

  const { blockers } = useMemo(() => buildScheme(d, catalog), [d, catalog]);
  const resolved = useMemo(() => resolveProducts(d, catalog.products), [d, catalog]);
  const hot = (k: keyof SchemeDraft) => Date.now() - (flash[k] || 0) < 1200;
  const num = (v: string) => (v === '' ? undefined : Number(v));

  const unitSel = (k: 'buy_unit' | 'free_unit' | 'unit') => (
    <select value={d[k] ?? ''} onChange={e => set({ [k]: (e.target.value || undefined) as Unit })}>
      <option value="">—</option><option value="UNIT">Bottles / cans</option><option value="CASE">Cases</option>
    </select>
  );
  const pickedIds = d.product_ids?.length ? d.product_ids : resolved.flatMap(r => (r.matches.length === 1 ? [r.matches[0].id] : []));
  const pname = (id: string) => catalog.products.find(p => p.id === id)?.name ?? id;
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].map(label => ({ label }));
  const opts = useMemo(() => ({
    givers: uniq([...catalog.products.map(p => p.company), ...catalog.suppliers.map(s => s.name)]),
    suppliers: [{ label: 'all', hint: 'every supplier' }, ...catalog.suppliers.map(s => ({ label: s.name }))],
    shops: [{ label: 'all', hint: 'every shop' }, ...catalog.shops.map(s => ({ label: s.name }))],
    brands: [{ label: 'same', hint: 'the product bought' }, ...uniq(catalog.products.map(p => p.brand))],
    products: catalog.products.map(p => ({ label: p.name, value: p.id, hint: [p.category, p.type].filter(Boolean).join(' · ') })),
  }), [catalog]);
  // Suggest a name from what is already filled, so the owner rarely types one.
  const autoName = useMemo(() => {
    const first = pickedIds[0] ? catalog.products.find(p => p.id === pickedIds[0])?.brand : '';
    const u = (x?: string, n?: number) => (x === 'CASE' ? (n === 1 ? 'case' : 'cases') : n === 1 ? 'bottle' : 'bottles');
    let core = '';
    if (d.kind === 'FREE_GOODS' && d.buy_qty && d.free_qty) core = `Buy ${d.buy_qty} ${u(d.buy_unit, d.buy_qty)} get ${d.free_qty} ${u(d.free_unit, d.free_qty)} free`;
    if (d.kind === 'RATE' && d.slabs?.length) core = `Rate slabs from ${Math.min(...d.slabs.map(x => x.min_qty || 0))}`;
    if (d.kind === 'TARGET' && d.levels?.length) core = `Target ${d.levels.map(l => l.target).join('/')}`;
    return [first, core].filter(Boolean).join(': ');
  }, [d, pickedIds, catalog]);

  return (
    <section className="card preview">
      <header className="card-head">
        <h2>Live scheme</h2>
        <span className={`pill ${blockers.length ? '' : 'pill-ok'}`}>{blockers.length ? `${blockers.length} to fill` : 'Ready to save'}</span>
      </header>

      <div className={`kind-tiles ${hot('kind') ? 'is-hot' : ''}`} role="radiogroup" aria-label="Scheme type">
        {KINDS.map(([k, l, sub]) => (
          <button key={k} role="radio" aria-checked={d.kind === k} className={`kind-tile ${d.kind === k ? 'on' : ''}`} onClick={() => set({ kind: k })}>
            <b>{l}</b><span>{sub}</span>
          </button>
        ))}
      </div>

      <dl className="fields">
        <Row hot={hot('name')} label="Name"><AutoInput className="grow-auto" inputClassName="fld" value={d.name ?? ''} placeholder={autoName ? `Tab → ${autoName}` : '— waiting'} options={autoName ? [{ label: autoName }] : []} onChange={t => set({ name: t })} /></Row>
        <Row hot={hot('given_by')} label="Given by">
          <AutoInput className="grow-auto" inputClassName="fld" value={d.given_by ?? ''} placeholder="Company or supplier" options={opts.givers}
            onChange={t => set({ given_by: t })} onPick={o => set({ given_by_kind: catalog.suppliers.some(s => s.name === o.label) ? 'supplier' : 'company' })} />
          <select className="narrow" value={d.given_by_kind ?? 'company'} onChange={e => set({ given_by_kind: e.target.value as 'company' | 'supplier' })}>
            <option value="company">Company</option><option value="supplier">Supplier</option>
          </select>
        </Row>

        <Row hot={hot('products')} label="Products">
          <div className="chips">
            {d.product_ids?.length
              ? d.product_ids.map(id => <span key={id} className="chip ok-chip">{pname(id)}<button aria-label="Remove" onClick={() => set({ product_ids: d.product_ids!.filter(x => x !== id) })}><X size={12} /></button></span>)
              : resolved.map((r, i) => (
                <span key={i} className={`chip ${r.matches.length === 1 ? 'ok-chip' : 'warn-chip'}`} title={r.matches.map(m => m.name).join('\n')}>
                  {r.matches.length === 1 ? <Check size={12} /> : <AlertTriangle size={12} />}
                  {r.matches.length === 1 ? r.matches[0].name : `${[r.desc.brand, r.desc.size_name, r.desc.volume_ml && `${r.desc.volume_ml}ml`, r.desc.type].filter(Boolean).join(' ')} (${r.matches.length ? `${r.matches.length} match` : 'not in catalogue'})`}
                </span>
              ))}
            <ProductAdd options={opts.products.filter(o => !pickedIds.includes(o.value!))} onAdd={id => set({ product_ids: [...new Set([...pickedIds, id])] })} />
          </div>
        </Row>

        <Row hot={hot('start_date')} label="Dates">
          <input type="date" value={d.start_date ?? ''} onChange={e => set({ start_date: e.target.value })} aria-label="Start date" />
          <span className="muted">→</span>
          <input type="date" value={d.end_date ?? ''} onChange={e => set({ end_date: e.target.value })} aria-label="End date" />
        </Row>
        <Row hot={hot('suppliers')} label="Suppliers"><ListAuto value={d.suppliers ?? []} options={opts.suppliers} placeholder='Type a name, or "all"' onChange={v => set({ suppliers: v })} /></Row>
        <Row hot={hot('shops')} label="Shops"><ListAuto value={d.shops ?? []} options={opts.shops} placeholder='Type a name, or "all"' onChange={v => set({ shops: v })} /></Row>
        {pickedIds.length > 1 && d.kind !== 'TARGET' && (
          <Row hot={hot('combine')} label="Quantities">
            <select value={d.combine ?? ''} onChange={e => set({ combine: (e.target.value || undefined) as SchemeDraft['combine'] })}>
              <option value="">— ask (O5)</option><option value="separate">Each product separately</option><option value="together">Add up together</option>
            </select>
          </Row>
        )}

        {d.kind === 'FREE_GOODS' && <>
          <Row hot={hot('buy_qty')} label="Buy"><input type="number" inputMode="numeric" value={d.buy_qty ?? ''} onChange={e => set({ buy_qty: num(e.target.value) })} />{unitSel('buy_unit')}</Row>
          <Row hot={hot('free_qty')} label="Get free"><input type="number" inputMode="numeric" value={d.free_qty ?? ''} onChange={e => set({ free_qty: num(e.target.value) })} />{unitSel('free_unit')}</Row>
          {(d.buy_unit === 'CASE' || d.free_unit === 'CASE') && (
            <Row hot={hot('case_size')} label="Case size"><input type="number" inputMode="numeric" value={d.case_size ?? ''} placeholder="units per case" onChange={e => set({ case_size: num(e.target.value) })} /></Row>
          )}
          {pickedIds.length > 1 && <Row hot={hot('free_product')} label="Free product"><AutoInput className="grow-auto" inputClassName="fld" value={d.free_product ?? ''} placeholder='"same" or brand' options={opts.brands} onChange={t => set({ free_product: t })} /></Row>}
        </>}

        {d.kind === 'RATE' && <>
          <Row hot={hot('method')} label="Method">
            <select value={d.method ?? ''} onChange={e => set({ method: (e.target.value || undefined) as 'STEP' | 'WHOLE' })}>
              <option value="">— ask</option><option value="STEP">A · Step by step</option><option value="WHOLE">B · Whole quantity</option>
            </select>
          </Row>
          <div className={`slabs ${hot('slabs') ? 'is-hot' : ''}`}>
            <div className="slab head"><span>From qty</span><span>Price</span><span>Value</span><span /></div>
            {(d.slabs ?? []).map((sl, i) => {
              const upd = (p: Partial<typeof sl>) => set({ slabs: d.slabs!.map((x, j) => (j === i ? { ...x, ...p } : x)) });
              return (
                <div className="slab" key={i}>
                  <input type="number" inputMode="numeric" value={sl.min_qty ?? ''} aria-label="From quantity" onChange={e => upd({ min_qty: Number(e.target.value) })} />
                  <select value={sl.price_kind} aria-label="Price kind" onChange={e => upd({ price_kind: e.target.value as PriceKind })}>
                    <option value="FIXED_PRICE">₹ price</option><option value="PERCENT_OFF">% off</option><option value="AMOUNT_OFF">₹ off</option>
                  </select>
                  <input type="number" inputMode="decimal" value={sl.value ?? ''} aria-label="Value" onChange={e => upd({ value: Number(e.target.value) })} />
                  <button className="icon-btn" aria-label="Remove slab" onClick={() => set({ slabs: d.slabs!.filter((_, j) => j !== i) })}><X size={14} /></button>
                </div>
              );
            })}
            <button className="link-btn" onClick={() => set({ slabs: [...(d.slabs ?? []), { min_qty: 0, price_kind: 'FIXED_PRICE', value: 0 }] })}><Plus size={14} /> Add slab</button>
          </div>
          {d.method === 'STEP' && <Row hot={hot('upto')} label="Last slab ends"><input type="number" inputMode="numeric" value={d.upto ?? ''} placeholder="optional" onChange={e => set({ upto: num(e.target.value) })} />
            {d.upto ? <select value={d.above_last ?? ''} onChange={e => set({ above_last: (e.target.value || undefined) as 'last' | 'normal' })}><option value="">above? (O10)</option><option value="last">Last slab price</option><option value="normal">Normal price</option></select> : null}
          </Row>}
        </>}

        {d.kind === 'TARGET' && <>
          <Row hot={hot('unit')} label="Counted in">{unitSel('unit')}</Row>
          {d.unit === 'CASE' && <Row hot={hot('case_size')} label="Case size"><input type="number" inputMode="numeric" value={d.case_size ?? ''} onChange={e => set({ case_size: num(e.target.value) })} /></Row>}
          <div className={`slabs ${hot('levels') ? 'is-hot' : ''}`}>
            <div className="slab lv head"><span>Target</span><span>Benefit (supplier's words)</span><span /></div>
            {(d.levels ?? []).map((lv, i) => {
              const upd = (p: Partial<typeof lv>) => set({ levels: d.levels!.map((x, j) => (j === i ? { ...x, ...p } : x)) });
              return (
                <div className="slab lv" key={i}>
                  <input type="number" inputMode="numeric" value={lv.target ?? ''} aria-label="Target" onChange={e => upd({ target: Number(e.target.value) })} />
                  <input value={lv.benefit_text ?? ''} aria-label="Benefit" onChange={e => upd({ benefit_text: e.target.value })} />
                  <button className="icon-btn" aria-label="Remove level" onClick={() => set({ levels: d.levels!.filter((_, j) => j !== i) })}><X size={14} /></button>
                </div>
              );
            })}
            <button className="link-btn" onClick={() => set({ levels: [...(d.levels ?? []), { target: 0, benefit_text: '' }] })}><Plus size={14} /> Add level</button>
          </div>
        </>}
      </dl>

      {!!blockers.length && (
        <div className="needed" aria-label="Still needed">
          <span className="needed-label">Still needed</span>
          {blockers.map(b => <span key={b} className="need-chip" title={b}>{nice(b)}</span>)}
        </div>
      )}

      <footer className="actions">
        <button className="btn ghost" onClick={reset}>Reset</button>
        <button className="btn" disabled={!d.name || saving} onClick={() => onSave('draft')}>Save draft</button>
        <button className="btn primary" disabled={!!blockers.length || saving} onClick={() => onSave('active')}>{saving ? 'Saving…' : 'Save & activate'}</button>
      </footer>
    </section>
  );
}
