import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const PAGE_SIZE = 10;

/** Slice a list into pages of 10; goes back to page 1 when the list changes size (search, filter). */
export function usePage<T>(items: T[], size = PAGE_SIZE) {
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [items.length]);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(page, pages - 1);
  return { rows: items.slice(p * size, (p + 1) * size), page: p, pages, setPage, total: items.length, size };
}

/** Page numbers with the current page centred: 1 … 4 5 6 … 20 */
function numbers(page: number, pages: number): (number | '…')[] {
  const set = new Set([0, pages - 1, page - 1, page, page + 1].filter(n => n >= 0 && n < pages));
  const sorted = [...set].sort((a, b) => a - b);
  const out: (number | '…')[] = [];
  sorted.forEach((n, i) => { if (i && n - sorted[i - 1] > 1) out.push('…'); out.push(n); });
  return out;
}

/** Pagers on screen, so voice can turn pages ("next page", "51 se 100 dikhao"). */
export interface PagerHandle { el: HTMLElement; page: number; pages: number; size: number; total: number; setPage: (n: number) => void }
export const pagers = new Set<PagerHandle>();

export function Pager({ page, pages, setPage, total, size }: ReturnType<typeof usePage>) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ref.current || total <= size) return;
    const h: PagerHandle = { el: ref.current, page, pages, size, total, setPage };
    pagers.add(h);
    return () => { pagers.delete(h); };
  }, [page, pages, size, total, setPage]);
  if (total <= size) return null;
  const from = page * size + 1, to = Math.min(total, (page + 1) * size);
  return (
    <nav ref={ref} className="pager" aria-label="Pages">
      <span className="small muted">{from}–{to} of {total}</span>
      <span className="grow" />
      <button className="icon-btn" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={16} /></button>
      {numbers(page, pages).map((n, i) => n === '…'
        ? <span key={`g${i}`} className="small muted">…</span>
        : <button key={n} className={`pg ${n === page ? 'on' : ''}`} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)}>{n + 1}</button>)}
      <button className="icon-btn" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={16} /></button>
    </nav>
  );
}
