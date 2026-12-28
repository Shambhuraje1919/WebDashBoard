// Read a scheme from a file (PDF, DOCX, TXT or a photo) and fill the Record form. Used by upload and camera.
import { api } from './api';
import { useStore } from './store';
import type { SchemeDraft } from '../domain/draft';

export async function readSchemeFile(file: File): Promise<SchemeDraft> {
  const { fields, document } = await api.extract(file);
  const f = fields as Record<string, any>;
  // Nothing scheme-like (blurry photo, wrong page): say so instead of "filled".
  if (!f.kind && !f.products?.length && !f.buy_qty && !f.slabs?.length && !f.levels?.length) throw new Error('Isme scheme nahi mila');
  const st = useStore.getState();
  st.setDraft(fields);
  st.addDoc(document);
  return fields;
}

/** Short Hinglish line about what a document gave, e.g. "Rajwada Whiskey, 10 pe 2 free, 31 Dec tak". */
export function describeFields(f: SchemeDraft): string {
  const d = f as Record<string, any>;
  const parts: string[] = [];
  const prods = (d.products ?? []).map((p: any) => [p.brand, p.size_name ?? (p.volume_ml ? `${p.volume_ml} ml` : '')].filter(Boolean).join(' ')).filter(Boolean);
  if (prods.length) parts.push(prods.slice(0, 2).join(', ') + (prods.length > 2 ? ` aur ${prods.length - 2}` : ''));
  const u = (x: string) => (x === 'CASE' ? 'case' : 'bottle');
  if (d.kind === 'FREE_GOODS' && d.buy_qty) parts.push(`${d.buy_qty} ${u(d.buy_unit)} pe ${d.free_qty ?? '?'} ${u(d.free_unit ?? d.buy_unit)} free`);
  if (d.kind === 'RATE') parts.push('rate scheme');
  if (d.kind === 'TARGET') parts.push('target scheme');
  if (d.end_date) parts.push(`${new Date(d.end_date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} tak`);
  return parts.join(', ');
}
