import { inr } from '../domain/money';
import { unitWord } from '../domain/engine';
import type { PO, Product } from '../domain/types';

// Built-in PDF fonts have no ₹ glyph, so money is written "Rs. 1,234".
const rs = (p: number | null | undefined) => (p == null ? '-' : inr(p).replace('−₹', '-Rs. ').replace('₹', 'Rs. '));

interface SnapLine {
  product?: Product;
  cost_paise: number | null;
  price: { bottle_paise: number | null; case_paise: number | null };
  chosen: null | { scheme: { name: string }; free?: { qty: number; unit: string } | null; benefit_paise: number | null };
}

/** Downloads a saved PO as PDF, from the snapshot taken at save time (what was actually agreed). */
export async function downloadPOPdf(po: PO, names: { shop: string; supplier: string }) {
  const { doc, filename } = await buildPOPdf(po, names);
  doc.save(filename);
}

/** The PO as a PDF File (for WhatsApp / share sheet). */
export async function poPdfFile(po: PO, names: { shop: string; supplier: string }) {
  const { doc, filename } = await buildPOPdf(po, names);
  return new File([doc.output('blob')], filename, { type: 'application/pdf' });
}

async function buildPOPdf(po: PO, names: { shop: string; supplier: string }) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const snap = (po.snapshot?.lines ?? []) as SnapLine[];
  const W = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold').setFontSize(18).text('Purchase Order', 14, 18);
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(100);
  doc.text(po.no ? `PO ${po.no}` : `PO ${po.id.slice(0, 8).toUpperCase()}`, W - 14, 18, { align: 'right' });

  doc.setTextColor(20).setFontSize(10);
  const meta: [string, string][] = [['Date', po.po_date], ['Shop', names.shop], ['Supplier', names.supplier]];
  meta.forEach(([k, v], i) => {
    doc.setFont('helvetica', 'bold').text(k, 14, 30 + i * 6);
    doc.setFont('helvetica', 'normal').text(v, 40, 30 + i * 6);
  });

  let total = 0, saved = 0;
  const body = po.lines.map((l, i) => {
    const s = snap[i];
    const p = s?.product;
    const qty = [l.cases && `${l.cases} case${l.cases === 1 ? '' : 's'} of ${l.case_size}`, l.loose && `${l.loose} ${unitWord(p, l.loose)}`].filter(Boolean).join(' + ');
    const f = s?.chosen?.free;
    const free = f?.qty ? `${f.qty} ${f.unit === 'CASE' ? (f.qty === 1 ? 'case' : 'cases') : unitWord(p, f.qty)}` : '-';
    total += s?.cost_paise ?? 0;
    saved += s?.chosen?.benefit_paise ?? 0;
    const rate = [l.cases && s?.price.case_paise != null && `${rs(s.price.case_paise)}/case`, l.loose && s?.price.bottle_paise != null && `${rs(s.price.bottle_paise)}/${unitWord(p, 1)}`].filter(Boolean).join('\n') || '-';
    return [String(i + 1), p?.name ?? l.product_id, qty, rate, free, s?.chosen?.scheme.name ?? '-', rs(s?.chosen?.benefit_paise), rs(s?.cost_paise)];
  });

  autoTable(doc, {
    startY: 50,
    head: [['#', 'Product', 'Qty (paid)', 'Rate', 'Free', 'Scheme', 'Benefit', 'Amount']],
    body,
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: [33, 37, 41] },
    columnStyles: { 0: { cellWidth: 8 }, 3: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
    foot: [['', '', '', '', '', 'Total', rs(saved || null), rs(total)]],
    footStyles: { fillColor: [241, 243, 245], textColor: 20, fontStyle: 'bold', halign: 'right' },
  });

  const y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  doc.setFontSize(9).setTextColor(110);
  if (saved) doc.text(`Scheme benefit on this order: ${rs(saved)}`, 14, y);
  doc.text(`Prices and scheme terms as at ${new Date(String(po.snapshot?.at ?? po.created_at ?? Date.now())).toLocaleString('en-IN')}.`, 14, y + 6);

  doc.setFontSize(8).setTextColor(150).text('Made with FreeDive AI', W - 14, doc.internal.pageSize.getHeight() - 8, { align: 'right' });
  return { doc, filename: `PO-${po.no ?? ''}_${po.po_date}_${names.supplier.replace(/[^\w]+/g, '-')}.pdf` };
}
