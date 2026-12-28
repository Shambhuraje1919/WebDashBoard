// PO calculation context shared by the PO page and the voice tools (same numbers everywhere).
import type { Ctx } from '../domain/engine';
import { DEFAULT_SETTINGS } from '../domain/settings';
import type { CatalogData, PODraft } from './store';

export const readyLines = (po: PODraft) => po.lines.filter(l => l.product_id && l.case_size);

export function poCtx(catalog: CatalogData, po: PODraft): Ctx {
  const find = (sup: string, pid: string, cs: number) => catalog.prices.find(p => p.supplier_id === sup && p.product_id === pid && p.case_size === cs);
  return {
    po_date: po.date, shop_id: po.shop, supplier_id: po.supplier, lines: readyLines(po),
    price: (pid, cs) => {
      const s = find(po.supplier, pid, cs), c = find('central', pid, cs);
      return { bottle_paise: s?.bottle_paise ?? c?.bottle_paise ?? null, case_paise: s?.case_paise ?? c?.case_paise ?? null };
    },
    product: id => catalog.products.find(p => p.id === id),
    targetCounted: id => catalog.targets[id] ?? 0,
    settings: catalog.settings ?? DEFAULT_SETTINGS,
  };
}
