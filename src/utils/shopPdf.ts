// Dukaan PDFs on the shop letterhead: daily stock register, udhaar statement, scheme claim letter.
import { useStore, type CatalogData } from './store';
import { register, khataBalances, claimSummary, iso } from '../domain/shop';
import { newDoc, letterhead, partyBox, tableTheme, afterTable, finish, inWords, rs, dmy, safeName, shopHead, fmtPhone, M } from './pdfDoc';

const data = () => {
  const st = useStore.getState();
  if (!st.shop || !st.catalog) throw new Error('Data abhi load nahi hua');
  return { shop: st.shop, catalog: st.catalog as CatalogData };
};

/** Excise-style daily stock register (bottles). */
export async function registerPdf(date = iso()) {
  const { shop, catalog } = data();
  const rows = register(shop.moves, catalog.products, date);
  const { doc, autoTable } = await newDoc();
  const y = letterhead(doc, 'Daily Stock Register', [['Date', dmy(date)], ['Items', String(rows.length)]]);
  const sum = (k: 'open' | 'recd' | 'sold' | 'fix' | 'close') => rows.reduce((s, r) => s + r[k], 0);
  autoTable(doc, {
    ...tableTheme,
    startY: y,
    head: [['#', 'Brand / Product', 'Size', 'Opening', 'Received', 'Sold', 'Adj.', 'Closing']],
    body: rows.map((r, i) => [String(i + 1), r.p.name, r.p.volume_ml ? `${r.p.volume_ml} ml` : r.p.size_name ?? '', r.open, r.recd, r.sold, r.fix || '', r.close]),
    foot: [['', 'Total (bottles)', '', sum('open'), sum('recd'), sum('sold'), sum('fix') || '', sum('close')]],
    columnStyles: { 0: { cellWidth: 8 }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
  });
  finish(doc, afterTable(doc) + 8, ['Opening + Received - Sold +/- Adjustment (physical count) = Closing. All quantities in bottles / cans.', 'Certified that the above stock position is true and correct.']);
  doc.save(`Stock-Register_${date}.pdf`);
}

/** Udhaar statement for one customer: every entry with running balance. */
export async function khataPdf(name: string) {
  const { shop } = data();
  const key = name.trim().toLowerCase();
  const rows = shop.khata.filter(e => e.name.trim().toLowerCase() === key).sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) throw new Error(`${name} khata mein nahi hai`);
  const k = khataBalances(rows)[0];
  const { doc, autoTable } = await newDoc();
  let y = letterhead(doc, 'Account Statement', [['Date', dmy(iso())], ['Entries', String(rows.length)]]);
  y = partyBox(doc, y, 'Customer', k.name, [k.phone ? `Ph: ${fmtPhone(k.phone)}` : '']);
  let bal = 0;
  autoTable(doc, {
    ...tableTheme,
    startY: y + 2,
    head: [['Date', 'Particulars', 'Debit (Udhaar)', 'Credit (Received)', 'Balance']],
    body: rows.map(e => {
      bal += e.kind === 'give' ? e.amount_paise : -e.amount_paise;
      return [dmy(e.date), e.note || (e.kind === 'give' ? 'Goods / cash on credit' : 'Payment received'), e.kind === 'give' ? rs(e.amount_paise) : '', e.kind === 'got' ? rs(e.amount_paise) : '', `${rs(Math.abs(bal))} ${bal >= 0 ? 'Dr' : 'Cr'}`];
    }),
    foot: [['', 'Balance due', '', '', `${rs(Math.abs(k.due))} ${k.due >= 0 ? 'Dr' : 'Cr'}`]],
    columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
  });
  y = afterTable(doc) + 7;
  doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(24, 32, 56).text(`Balance due in words: ${inWords(Math.max(0, k.due))}`, M, y);
  const upi = shopHead().upi;
  finish(doc, y + 9, [k.due > 0 ? 'Kindly clear the balance at the earliest.' : 'No balance due. Thank you.', upi ? `Pay by UPI: ${upi}` : ''].filter(Boolean));
  doc.save(`Statement_${safeName(k.name)}_${iso()}.pdf`);
}

/** Scheme claim letter to a supplier: benefits earned on our POs, received so far, balance to be paid. */
export async function claimPdf(supplier_id: string) {
  const { shop, catalog } = data();
  const r = claimSummary(shop.owed, shop.claims).find(x => x.supplier_id === supplier_id);
  const sup = catalog.suppliers.find(s => s.id === supplier_id);
  if (!r || !sup) throw new Error('Is supplier ka scheme hisaab nahi hai');
  const pname = (id: string) => catalog.products.find(p => p.id === id)?.name ?? '';
  const { doc, autoTable } = await newDoc();
  let y = letterhead(doc, 'Scheme Claim', [['Date', dmy(iso())], ['Orders', String(new Set(r.items.map(i => i.po_id)).size)]]);
  y = partyBox(doc, y, 'To', sup.name, [sup.phone ? `Ph: ${fmtPhone(sup.phone)}` : '']);
  doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(40)
    .text('Subject: Claim for scheme benefits on our purchase orders', M, y + 1)
    .text('Dear Sir, please find below the scheme benefits due to us as per your schemes on the following orders:', M, y + 7, { maxWidth: 180 });
  autoTable(doc, {
    ...tableTheme,
    startY: y + 12,
    head: [['#', 'PO No.', 'PO Date', 'Scheme', 'Free goods', 'Amount']],
    body: r.items.map((o, i) => [String(i + 1), o.po_no ? `PO ${o.po_no}` : '-', dmy(o.po_date), o.scheme, o.free ? `${o.free.qty} ${o.free.unit === 'CASE' ? 'case' : 'btl'} ${pname(o.free.product_id)}` : '-', rs(o.amount_paise)]),
    foot: [
      ['', '', '', 'Total benefit', '', rs(r.earned)],
      ['', '', '', 'Less: received', '', rs(r.paid)],
      ['', '', '', 'Balance claimed', '', rs(r.due)],
    ],
    columnStyles: { 0: { cellWidth: 8 }, 5: { halign: 'right' } },
  });
  y = afterTable(doc) + 7;
  doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(24, 32, 56).text(`Amount claimed in words: ${inWords(Math.max(0, r.due))}`, M, y);
  finish(doc, y + 9, ['Kindly issue a credit note / payment for the balance at the earliest.', shopHead().upi ? `UPI: ${shopHead().upi}` : ''].filter(Boolean));
  doc.save(`Scheme-Claim_${safeName(sup.name)}_${iso()}.pdf`);
}
