import { unitWord } from '../domain/engine';
import type { PO, Product } from '../domain/types';
import { useStore } from './store';
import { newDoc, letterhead, partyBox, tableTheme, afterTable, finish, inWords, rs, dmy, safeName, fmtPhone, M } from './pdfDoc';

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
  const { doc, autoTable } = await newDoc();
  const snap = (po.snapshot?.lines ?? []) as SnapLine[];
  const W = doc.internal.pageSize.getWidth();
  const cat = useStore.getState().catalog;
  const sup = cat?.suppliers.find(x => x.id === po.supplier_id);
  const shop = cat?.shops.find(x => x.id === po.shop_id);

  let y = letterhead(doc, 'Purchase Order', [['PO No.', po.no ? String(po.no) : po.id.slice(0, 8).toUpperCase()], ['Date', dmy(po.po_date)]]);
  const top = y;
  y = partyBox(doc, top, 'To (Supplier)', names.supplier, [sup?.phone ? `Ph: ${fmtPhone(sup.phone)}` : '']);
  doc.setTextColor(120).setFont('helvetica', 'normal').setFontSize(8).text('DELIVER TO', W / 2 + 10, top);
  doc.setTextColor(24, 32, 56).setFont('helvetica', 'bold').setFontSize(11).text(names.shop, W / 2 + 10, top + 5.5);
  if (shop?.phone) doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(70).text(`Ph: ${fmtPhone(shop.phone)}`, W / 2 + 10, top + 10.5);
  y = Math.max(y, top + 14) + 2;
  doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(40).text('Please supply the following goods at the rates and scheme terms below:', M, y);

  let total = 0, saved = 0;
  const body = po.lines.map((l, i) => {
    const s = snap[i];
    const p = s?.product;
    const qty = [l.cases && `${l.cases} case${l.cases === 1 ? '' : 's'} x ${l.case_size}`, l.loose && `${l.loose} ${unitWord(p, l.loose)}`].filter(Boolean).join(' + ');
    const f = s?.chosen?.free;
    const free = f?.qty ? `${f.qty} ${f.unit === 'CASE' ? (f.qty === 1 ? 'case' : 'cases') : unitWord(p, f.qty)}` : '-';
    total += s?.cost_paise ?? 0;
    saved += s?.chosen?.benefit_paise ?? 0;
    const rate = [l.cases && s?.price.case_paise != null && `${rs(s.price.case_paise)}/case`, l.loose && s?.price.bottle_paise != null && `${rs(s.price.bottle_paise)}/${unitWord(p, 1)}`].filter(Boolean).join('\n') || '-';
    return [String(i + 1), p?.name ?? l.product_id, qty, rate, free, s?.chosen?.scheme.name ?? '-', rs(s?.chosen?.benefit_paise), rs(s?.cost_paise)];
  });

  autoTable(doc, {
    ...tableTheme,
    startY: y + 4,
    head: [['#', 'Product', 'Qty (paid)', 'Rate', 'Free', 'Scheme', 'Benefit', 'Amount']],
    body,
    columnStyles: { 0: { cellWidth: 8 }, 3: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
    foot: [['', '', '', '', '', 'Total', rs(saved || null), rs(total)]],
    footStyles: { ...tableTheme.footStyles, halign: 'right' },
  });

  y = afterTable(doc) + 7;
  doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(24, 32, 56).text(`Amount in words: ${inWords(total)}`, M, y, { maxWidth: W - 2 * M });
  finish(doc, y + 9, [
    saved ? `Scheme benefit on this order: ${rs(saved)} (to be passed on as per scheme terms).` : '',
    `Prices and scheme terms as at ${new Date(String(po.snapshot?.at ?? po.created_at ?? Date.now())).toLocaleString('en-IN')}.`,
    'Kindly confirm the order and deliver at the earliest. Bill to be raised as per the rates above.',
  ].filter(Boolean));
  return { doc, filename: `PO-${po.no ?? ''}_${po.po_date}_${safeName(names.supplier)}.pdf` };
}
