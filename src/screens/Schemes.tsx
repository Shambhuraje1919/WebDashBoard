import { useEffect, useMemo, useState } from 'react';
import { Trash2, Pause, Play, FileImage } from 'lucide-react';
import { api, refreshData } from '../utils/api';
import { useStore } from '../utils/store';
import { AutoInput } from '../components/AutoInput';
import { Pager, usePage } from '../components/Pager';
import { pushUndo } from '../utils/voice/undo';
import { summary } from '../domain/draft';
import type { Scheme } from '../domain/types';

const FILTERS = ['All', 'Active', 'Upcoming', 'Expired', 'Draft'] as const;
const KIND = { FREE_GOODS: 'Free goods', RATE: 'Rate', TARGET: 'Target' };

export function schemeState(s: Scheme, today = new Date().toISOString().slice(0, 10)) {
  if (s.status === 'draft') return 'Draft';
  if (s.start_date > today) return 'Upcoming';
  if (s.end_date < today) return 'Expired'; // kept on record after it ends
  return 'Active';
}

const fmt = (d?: string) => (d ? new Date(d + 'T00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : '—');

export function Schemes({ toast }: { toast: (m: string) => void }) {
  const schemes = useStore(s => s.schemes);
  const catalog = useStore(s => s.catalog);
  const [q, setQ] = useState('');
  // Voice "ye wali scheme dikhao": filter the list to that scheme.
  const sq = useStore(s => s.schemeQuery);
  useEffect(() => { if (sq) { setQ(sq); setF('All'); useStore.setState({ schemeQuery: '' }); } }, [sq]);
  const [f, setF] = useState<(typeof FILTERS)[number]>('All');
  const pname = (id: string) => catalog?.products.find(p => p.id === id)?.name ?? id;
  const names = (ids: string[], list: { id: string; name: string }[] = []) =>
    ids.includes('*') ? 'All' : ids.map(id => list.find(x => x.id === id)?.name ?? id).join(', ');

  const shown = useMemo(() => [...schemes].reverse().filter(s => {
    const text = `${s.name} ${s.given_by} ${s.product_ids.map(pname).join(' ')}`.toLowerCase();
    return (f === 'All' || schemeState(s) === f) && text.includes(q.toLowerCase());
  }), [schemes, q, f, catalog]);
  const pg = usePage(shown);

  async function act(p: Promise<unknown>, msg: string) {
    try { await p; toast(msg); await refreshData(); } catch (e) { toast((e as Error).message); }
  }

  return (
    <section className="card saved">
      <header className="card-head"><div><h2>All schemes</h2><p className="sub">{schemes.length} recorded · ended schemes stay on record</p></div></header>
      <div className="toolbar">
        <AutoInput className="search-auto" inputClassName="search" placeholder="Search scheme, company or product" value={q} onChange={setQ}
          options={[...new Set([...schemes.map(s => s.name), ...schemes.map(s => s.given_by), ...(catalog?.products ?? []).map(p => p.name)])].map(label => ({ label }))} />
        <div className="seg" role="tablist">
          {FILTERS.map(x => <button key={x} role="tab" aria-selected={f === x} className={f === x ? 'on' : ''} onClick={() => setF(x)}>{x}</button>)}
        </div>
      </div>

      {!shown.length ? <p className="muted">No schemes.</p> : (
        <table className="table">
          <thead><tr><th>Scheme</th><th>Condition</th><th>Products</th><th>Where</th><th>Dates</th><th>Status</th><th /></tr></thead>
          <tbody>
            {pg.rows.map(s => {
              const st = schemeState(s);
              return (
                <tr key={s.id}>
                  <td data-label="Scheme"><b>{s.name}</b><div className="muted small">{KIND[s.kind]} · {s.given_by}</div></td>
                  <td data-label="Condition">{summary(s, pname)}</td>
                  <td data-label="Products">{s.product_ids.map(pname).join(', ') || '—'}</td>
                  <td data-label="Where" className="small"><span className="muted">Suppliers</span> {names(s.suppliers, catalog?.suppliers)}<br /><span className="muted">Shops</span> {names(s.shops, catalog?.shops)}</td>
                  <td data-label="Dates">{fmt(s.start_date)} → {fmt(s.end_date)}</td>
                  <td data-label="Status"><span className={`badge ${st.toLowerCase()}`}>{st}</span></td>
                  <td className="row-actions">
                    {!!s.documents?.length && <button className="icon-btn" title="Scheme letter" aria-label="Scheme letter" onClick={() => useStore.setState({ viewDoc: s.documents![0] })}><FileImage size={16} /></button>}
                    {s.status === 'draft'
                      ? <button className="icon-btn owner-only" title="Activate" aria-label="Activate" onClick={() => act(api.setSchemeStatus(s.id, 'active'), 'Activated')}><Play size={16} /></button>
                      : <button className="icon-btn owner-only" title="Pause (back to draft)" aria-label="Pause" onClick={() => act(api.setSchemeStatus(s.id, 'draft'), 'Moved to draft')}><Pause size={16} /></button>}
                    <button className="icon-btn danger owner-only" title="Delete" aria-label="Delete" onClick={() => confirm('Delete this scheme?') && act(api.removeScheme(s.id).then(() => pushUndo(`${s.name} delete`, () => api.restore('schemes', s))), 'Deleted')}><Trash2 size={16} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <Pager {...pg} />
    </section>
  );
}
