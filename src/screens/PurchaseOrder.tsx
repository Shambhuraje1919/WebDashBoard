import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Sparkles, AlertTriangle, FolderOpen, FileDown, Lightbulb, MessageCircle } from 'lucide-react';
import { openShare } from '../utils/voice/extraTools';
import { downloadPOPdf } from '../utils/poPdf';
import { useStore, newLine, emptyPO } from '../utils/store';
import { AutoInput, type Option } from '../components/AutoInput';
import { api, refreshData } from '../utils/api';
import { evaluateLine, validatePO, unitWord, type Ctx, type Eval, type LineResult } from '../domain/engine';
import { inr, toPaise } from '../domain/money';
import { poCtx, readyLines } from '../utils/po';
import { Pager, usePage } from '../components/Pager';
import type { POLine, PO, Product } from '../domain/types';

const STATUS: Record<Eval['status'], string> = {
  recommended: 'Recommended', tie: 'Equal best', qualifies: 'Qualifies', not_reached: 'Not reached', progress: 'Target', not_applicable: 'Not applicable',
};

function paidFree(l: POLine, p: Product | undefined, chosen: Eval | undefined) {
  const total = l.cases * l.case_size + l.loose;
  const paid = [l.cases && `${l.cases} ${l.cases === 1 ? 'case' : 'cases'}`, l.loose && `${l.loose} ${unitWord(p, l.loose)}`].filter(Boolean).join(' + ')
    + (l.cases && l.case_size ? ` = ${total} ${unitWord(p, total)}` : ''); // "12 cases + 21 bottles = 165 bottles"
  if (!chosen?.free?.qty) return paid ? `${paid} paid` : '';
  const f = chosen.free;
  return `${paid} paid, ${f.qty} ${f.unit === 'CASE' ? (f.qty === 1 ? 'case' : 'cases') : unitWord(p, f.qty)} free`;
}

export function PurchaseOrder({ toast }: { toast: (m: string) => void }) {
  const catalog = useStore(s => s.catalog);
  const role = useStore(s => s.role);
  const schemes = useStore(s => s.schemes);
  const po = useStore(s => s.po);
  const setPO = useStore(s => s.setPO);
  const { editing, shop, supplier, date, lines, texts } = po;
  const setShop = (v: string) => setPO({ shop: v });
  const setSupplier = (v: string) => setPO({ supplier: v });
  const setDate = (v: string) => setPO({ date: v });
  const setLines = (f: (ls: POLine[]) => POLine[]) => setPO(p => ({ lines: f(p.lines) }));
  const setTexts = (f: (t: Record<string, string>) => Record<string, string>) => setPO(p => ({ texts: f(p.texts) }));
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<PO[]>([]);
  const savedPage = usePage(saved);
  const savedTick = useStore(s => s.poSavedTick);

  const loadSaved = () => api.pos().then(setSaved).catch(() => {});
  useEffect(() => { loadSaved(); }, [savedTick]);
  useEffect(() => {
    if (catalog && !shop && catalog.shops.length) setShop(catalog.shops[0].id);
    if (catalog && !supplier && catalog.suppliers.length) setSupplier(catalog.suppliers[0].id);
  }, [catalog]);

  const product = (id: string) => catalog?.products.find(p => p.id === id);
  const productOptions: Option[] = useMemo(() => (catalog?.products ?? []).map(p => ({
    label: p.name, value: p.id, hint: [p.category, p.type, `case ${p.case_sizes.join('/')}`].filter(Boolean).join(' · '),
  })), [catalog]);
  const ready = readyLines(po);

  const ctx: Ctx | null = useMemo(() => (catalog ? poCtx(catalog, po) : null), [catalog, po]);

  // Recalculated on every change: "If the quantity changes, steps 3 to 6 run again at once."
  const results = useMemo(() => {
    const m = new Map<string, LineResult>();
    if (ctx) for (const l of ready) if (l.cases + l.loose > 0) m.set(l.key, evaluateLine(schemes, l, ctx));
    return m;
  }, [ctx, schemes]);

  const upd = (key: string, p: Partial<POLine>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...p } : l)));

  function pickProduct(key: string, pid: string) {
    const p = product(pid);
    upd(key, { product_id: pid, case_size: p?.case_sizes[0] ?? 0, chosen_scheme_id: null });
    setTexts(t => ({ ...t, [key]: p?.name ?? '' }));
  }
  function typeProduct(key: string, text: string) {
    setTexts(t => ({ ...t, [key]: text }));
    const l = lines.find(x => x.key === key);
    const exact = catalog?.products.find(p => p.name.toLowerCase() === text.trim().toLowerCase());
    if (exact && exact.id !== l?.product_id) pickProduct(key, exact.id);
    else if (!exact && l?.product_id) upd(key, { product_id: '', case_size: 0, chosen_scheme_id: null });
  }

  function open(o: PO) {
    const ls = o.lines.map(l => ({ ...l, key: newLine().key }));
    setPO({ editing: o.id, shop: o.shop_id, supplier: o.supplier_id, date: o.po_date, lines: ls,
      texts: Object.fromEntries(ls.map(l => [l.key, product(l.product_id)?.name ?? ''])) });
    setErrors([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function clear() { setPO({ ...emptyPO(), shop, supplier }); setErrors([]); }

  async function save() {
    if (!ctx) return;
    const errs = validatePO(schemes, { ...ctx, lines: ready });
    if (!ready.length) errs.unshift('Add at least one product');
    setErrors(errs);
    if (errs.length) return;
    setSaving(true);
    try {
      await api.savePO({ shop_id: shop, supplier_id: supplier, po_date: date, lines: ready }, editing ?? undefined);
      toast(editing ? 'PO updated' : 'PO saved');
      clear(); loadSaved(); refreshData().catch(() => {});
    } catch (e) {
      setErrors([(e as Error).message]);
    } finally { setSaving(false); }
  }

  if (!catalog) return <p className="muted">Loading…</p>;
  const staff = role === 'Staff'; // staff: saved POs and PDFs only
  const total = ready.reduce((a, l) => {
    const c = results.get(l.key)?.normal_cost;
    return c ? a + toPaise(c) : a;
  }, 0);

  return (
    <div className="po">
      {staff && <p className="muted">PO banana aur bhejna maalik ka kaam hai. Yahan saved PO dekh aur PDF le sakte hain.</p>}
      {!staff && (<>
      <section className="card po-head">
        <label className="lbl">Shop
          <select className="inp" value={shop} onChange={e => setShop(e.target.value)}>{catalog.shops.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </label>
        <label className="lbl">Supplier
          <select className="inp" value={supplier} onChange={e => setSupplier(e.target.value)}>{catalog.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </label>
        <label className="lbl">PO date
          <input className="inp" type="date" value={date} onChange={e => setDate(e.target.value)} />
        </label>
        {editing && <span className="badge upcoming">Editing PO {saved.find(x => x.id === editing)?.no ?? ''}</span>}
      </section>

      {lines.map((l, i) => {
        const p = product(l.product_id);
        const res = results.get(l.key);
        const chosen = res?.evals.find(e => e.scheme.id === l.chosen_scheme_id);
        const lost = l.chosen_scheme_id && res && (!chosen || chosen.status === 'not_reached' || chosen.status === 'not_applicable');
        const ranked = res?.evals.filter(e => e.scheme.kind !== 'TARGET') ?? [];
        const targets = res?.evals.filter(e => e.scheme.kind === 'TARGET') ?? [];
        const best = res?.evals.find(e => e.status === 'recommended');
        const nearest = res?.nearest ? res.evals.find(e => e.scheme.id === res.nearest) : null;
        // Upsell: the next quantity that unlocks a scheme (or more free goods on the one in use).
        const inUse = ranked.find(e => e.scheme.id === (l.chosen_scheme_id ?? best?.scheme.id));
        const up = nearest?.more?.qty ? nearest : inUse?.more?.qty ? inUse : null;
        const addMore = () => {
          if (!up?.more) return;
          const n = up.more.qty;
          upd(l.key, /case/i.test(up.more.unit) ? { cases: l.cases + n, chosen_scheme_id: up.scheme.id } : { loose: l.loose + n, chosen_scheme_id: up.scheme.id });
        };
        return (
          <section className="card po-line" key={l.key}>
            <div className="line-grid">
              <label className="lbl grow">Product {i + 1}
                <AutoInput inputClassName="inp" value={texts[l.key] ?? p?.name ?? ''} options={productOptions}
                  placeholder="Type to search, e.g. king or old monk 180" autoFocus={!l.product_id && i === lines.length - 1 && i > 0}
                  onChange={t => typeProduct(l.key, t)} onPick={o => { if (o.value) { pickProduct(l.key, o.value); setTimeout(() => document.getElementById(`cases-${l.key}`)?.focus(), 40); } }} />
              </label>
              <label className="lbl">Case of
                <select className="inp" value={l.case_size || ''} disabled={!p} onChange={e => upd(l.key, { case_size: Number(e.target.value) })}>
                  {(p?.case_sizes ?? []).map(cs => <option key={cs} value={cs}>{cs}</option>)}
                </select>
              </label>
              <label className="lbl">Cases
                <input id={`cases-${l.key}`} className="inp" type="number" min={0} inputMode="numeric" value={l.cases || ''} placeholder="0" onChange={e => upd(l.key, { cases: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
              </label>
              <label className="lbl">+ {unitWord(p, 2)}
                <input className="inp" type="number" min={0} inputMode="numeric" value={l.loose || ''} placeholder="0" onChange={e => upd(l.key, { loose: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
              </label>
              <button className="icon-btn del" aria-label="Remove line" onClick={() => setLines(ls => ls.length > 1 ? ls.filter(x => x.key !== l.key) : [newLine()])}><Trash2 size={16} /></button>
            </div>

            {res && (
              <>
                <div className="line-sum">
                  <div><span className="muted small">Order</span><b>{paidFree(l, p, chosen) || '—'}</b></div>
                  <div className="right"><span className="muted small">Cost</span><b>{res.normal_cost ? inr(res.normal_cost) : 'price missing'}</b></div>
                </div>

                {lost && <p className="warn"><AlertTriangle size={14} /> The chosen scheme no longer qualifies. Choose again.</p>}
                {res.tie.length > 1 && <p className="note">Equal best: {res.evals.filter(e => res.tie.includes(e.scheme.id)).map(e => e.scheme.name).join(' and ')} ({inr(res.evals.find(e => e.status === 'tie')!.benefit)}). Choose one.</p>}
                {!ranked.some(e => e.status === 'recommended' || e.status === 'tie' || e.status === 'qualifies') && ranked.length > 0 && (
                  <p className="note">No scheme reached yet.</p>
                )}
                {up?.more && (
                  <div className="upsell" role="note">
                    <Lightbulb size={16} />
                    <span className="grow">
                      <b>{up.more.qty} {up.more.unit} aur lo</b> → {up.scheme.name}
                      {up.more.new_benefit ? <> · total <b>{inr(up.more.new_benefit)}</b> bachat</> : null}
                      {up.more.extra_cost ? <span className="small muted"> (extra {inr(up.more.extra_cost)})</span> : null}
                    </span>
                    <button className="btn small primary" onClick={addMore}>+ {up.more.qty} {up.more.unit}</button>
                  </div>
                )}
                {best && <p className="rec"><Sparkles size={14} /> Best for this order: <b>{best.scheme.name}</b><span className="grow" /><b>{inr(best.benefit)}</b></p>}
                {ranked.length > 0 && <h3 className="sec">Choose a scheme</h3>}

                {ranked.length > 0 && (
                  <div className="schemes" role="radiogroup" aria-label={`Scheme for line ${i + 1}`}>
                    <label className={`opt ${!l.chosen_scheme_id ? 'on' : ''}`}>
                      <input type="radio" name={`s-${l.key}`} checked={!l.chosen_scheme_id} onChange={() => upd(l.key, { chosen_scheme_id: null })} />
                      <span className="opt-main"><b>No scheme</b></span>
                    </label>
                    {ranked.map(e => {
                      const can = e.status === 'recommended' || e.status === 'qualifies' || e.status === 'tie';
                      return (
                        <label key={e.scheme.id} className={`opt st-${e.status} ${l.chosen_scheme_id === e.scheme.id ? 'on' : ''} ${can ? '' : 'dim'}`}>
                          <input type="radio" name={`s-${l.key}`} disabled={!can} checked={l.chosen_scheme_id === e.scheme.id} onChange={() => upd(l.key, { chosen_scheme_id: e.scheme.id })} />
                          <span className="opt-main">
                            <span className="opt-top"><b>{e.scheme.name}</b><span className={`badge s-${e.status}`}>{STATUS[e.status]}</span></span>
                            <span className="small muted">{e.scheme.given_by} · counted {e.counted.qty} {e.counted.unit} · until {e.scheme.end_date}</span>
                            {e.reason ? <span className="small">{e.reason}</span> : <span className="small calc">{e.calc}</span>}
                            {e.more && <span className="small more">↑ {e.more.text}</span>}
                          </span>
                          <span className="opt-val">
                            {e.free?.qty ? <span className="small">{e.free.qty} {e.free.unit === 'CASE' ? 'cases' : unitWord(p, e.free.qty)} free</span> : null}
                            <b>{e.benefit ? inr(e.benefit) : <span className="small muted">{e.benefit_note || '—'}</span>}</b>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {targets.map(e => (
                  <div key={e.scheme.id} className="target">
                    <div className="opt-top"><b>{e.scheme.name}</b><span className="badge s-progress">Target</span></div>
                    <div className="small muted">{e.calc} {e.counted.unit} · {e.benefit_note}</div>
                    {e.scheme.kind === 'TARGET' && (() => {
                      const top = Math.max(...e.scheme.levels.map(x => x.target));
                      // Colour by distance to the first target: far = red, half-way = yellow, close or reached = green.
                      const r = e.counted.qty / Math.min(...e.scheme.levels.map(x => x.target));
                      return <div className={`bar ${r >= 0.9 ? 'near' : r >= 0.5 ? 'mid' : 'far'}`}><i style={{ width: `${Math.min(100, (e.counted.qty / top) * 100)}%` }} />{e.scheme.levels.map(x => <span key={x.target} className="tick" style={{ left: `${(x.target / top) * 100}%` }} title={String(x.target)} />)}</div>;
                    })()}
                    {e.more && <div className="small more">↑ {e.more.text}</div>}
                  </div>
                ))}
                {!res.evals.length && <p className="muted small">No schemes for this product on this date, supplier and shop.</p>}
              </>
            )}
          </section>
        );
      })}

      <div className="po-foot sticky-foot">
        <button className="btn" onClick={() => setLines(ls => [...ls, newLine()])}><Plus size={16} /> Add product</button>
        <span className="grow" />
        <span className="total"><span className="muted small">Total</span><b>{inr(total)}</b></span>
        {editing && <button className="btn ghost" onClick={clear}>Cancel</button>}
        <button className="btn primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : editing ? 'Update PO' : 'Save PO'}</button>
      </div>
      {!!errors.length && <ul className="blockers" role="alert">{errors.map(e => <li key={e}>{e}</li>)}</ul>}

      </>)}
      {!!saved.length && (
        <section className="card">
          <header className="card-head"><h2>Saved POs</h2></header>
          <table className="table">
            <thead><tr><th>PO #</th><th>Date</th><th>Shop</th><th>Supplier</th><th>Lines</th><th>Schemes used</th><th /></tr></thead>
            <tbody>
              {savedPage.rows.map(po => {
                const snap = (po.snapshot?.lines ?? []) as any[];
                const used = snap.filter(x => x.chosen).map(x => `${x.chosen.scheme.name}${x.chosen.benefit_paise != null ? ` (${inr(x.chosen.benefit_paise)})` : ''}`);
                return (
                  <tr key={po.id} className={editing === po.id ? 'is-open' : ''}>
                    <td data-label="PO #"><b className="po-no">PO {po.no ?? '—'}</b></td>
                    <td data-label="Date">{po.po_date}</td>
                    <td data-label="Shop">{catalog.shops.find(s => s.id === po.shop_id)?.name ?? po.shop_id}</td>
                    <td data-label="Supplier">{catalog.suppliers.find(s => s.id === po.supplier_id)?.name ?? po.supplier_id}</td>
                    <td data-label="Lines">{po.lines.length}</td>
                    <td data-label="Schemes used" className="small">{used.join(', ') || '—'}</td>
                    <td className="row-actions">
                      <button className="icon-btn" aria-label="Download PDF" title="Download PDF" onClick={() => downloadPOPdf(po, {
                        shop: catalog.shops.find(s => s.id === po.shop_id)?.name ?? po.shop_id,
                        supplier: catalog.suppliers.find(s => s.id === po.supplier_id)?.name ?? po.supplier_id,
                      }).catch(() => toast('Could not make the PDF'))}><FileDown size={16} /></button>
                      <button className="icon-btn owner-only" aria-label="Open" title="Open" onClick={() => open(po)}><FolderOpen size={16} /></button>
                      <button className="icon-btn wa owner-only" aria-label="Send on WhatsApp" title="WhatsApp" onClick={() => openShare(po)}><MessageCircle size={16} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Pager {...savedPage} />
        </section>
      )}
    </div>
  );
}
