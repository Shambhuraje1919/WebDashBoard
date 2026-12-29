// Shop letterhead for every PDF (PO, stock register, udhaar statement, scheme claim):
// shop name, address, phone, email, GSTIN and license on top; "For <shop>" signature and page numbers at the bottom.
import type { jsPDF } from 'jspdf';
import { inr } from '../domain/money';
import { useStore } from './store';

export type Doc = jsPDF;
export const M = 14; // page margin, mm
// Built-in PDF fonts have no ₹ glyph, so money is written "Rs. 1,234".
export const rs = (p: number | null | undefined) => (p == null ? '-' : inr(p).replace('−₹', '-Rs. ').replace('₹', 'Rs. '));
export const dmy = (d?: string) => (d ? new Date(d + 'T00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '-');
const INK: [number, number, number] = [24, 32, 56];
const ACCENT: [number, number, number] = [37, 56, 140];

export async function newDoc() {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  return { doc: new jsPDF({ unit: 'mm', format: 'a4' }), autoTable };
}

/** Shop details from Settings > Profile (and license from Dukaan). */
export function shopHead() {
  const st = useStore.getState(), p = st.profile, info = st.shop?.info;
  const phone = (n: string) => (n ? `+91 ${n.slice(0, 5)} ${n.slice(5)}` : '');
  return {
    name: p.shop_name || 'Your Shop Name',
    type: p.shop_type,
    owner: p.owner_name,
    lines: [
      p.address,
      [p.city, p.pincode].filter(Boolean).join(' - ') + (p.state ? `${p.city || p.pincode ? ', ' : ''}${p.state}` : ''),
      [p.phone && `Ph: ${phone(p.phone)}`, p.whatsapp && p.whatsapp !== p.phone && `WhatsApp: ${phone(p.whatsapp)}`, p.email && `Email: ${p.email}`].filter(Boolean).join('   '),
    ].filter(Boolean),
    ids: [p.gstin && `GSTIN: ${p.gstin}`, info?.license_no && `${p.license_type ? p.license_type.split(' ')[0] : 'License'} No: ${info.license_no}`, p.pan && `PAN: ${p.pan}`].filter(Boolean) as string[],
    upi: p.upi,
    missing: !p.shop_name,
  };
}

/** Draws the letterhead and the document title box. Returns the y where content starts. */
export function letterhead(doc: Doc, title: string, meta: [string, string][]) {
  const W = doc.internal.pageSize.getWidth(), h = shopHead();
  // Top band
  doc.setFillColor(...ACCENT).rect(0, 0, W, 4, 'F');
  // Shop block (left)
  doc.setTextColor(...INK).setFont('helvetica', 'bold').setFontSize(20).text(h.name.toUpperCase(), M, 17);
  let y = 22;
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(80);
  if (h.type) { doc.setFont('helvetica', 'italic').text(h.type, M, y); doc.setFont('helvetica', 'normal'); y += 4.5; }
  for (const l of h.lines) { doc.text(l, M, y, { maxWidth: 120 }); y += 4.5; }
  if (h.ids.length) { doc.setFont('helvetica', 'bold').setTextColor(...INK).text(h.ids.join('   |   '), M, y); y += 4.5; }
  // Title box (right)
  const bx = W - M - 62, by = 9, bw = 62, bh = 8 + meta.length * 5.5;
  doc.setDrawColor(...ACCENT).setLineWidth(0.4).rect(bx, by, bw, bh);
  doc.setFillColor(...ACCENT).rect(bx, by, bw, 7, 'F');
  doc.setTextColor(255).setFont('helvetica', 'bold').setFontSize(10).text(title.toUpperCase(), bx + bw / 2, by + 5, { align: 'center' });
  doc.setTextColor(...INK).setFontSize(9);
  meta.forEach(([k, v], i) => {
    doc.setFont('helvetica', 'normal').text(k, bx + 3, by + 12 + i * 5.5);
    doc.setFont('helvetica', 'bold').text(v, bx + bw - 3, by + 12 + i * 5.5, { align: 'right' });
  });
  y = Math.max(y, by + bh) + 3;
  doc.setDrawColor(...ACCENT).setLineWidth(0.6).line(M, y, W - M, y);
  return y + 6;
}

/** "To" / party box under the letterhead. */
export function partyBox(doc: Doc, y: number, label: string, name: string, lines: string[] = []) {
  doc.setTextColor(120).setFont('helvetica', 'normal').setFontSize(8).text(label.toUpperCase(), M, y);
  doc.setTextColor(...INK).setFont('helvetica', 'bold').setFontSize(11).text(name, M, y + 5.5);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(70);
  lines.filter(Boolean).forEach((l, i) => doc.text(l, M, y + 10.5 + i * 4.5));
  return y + 12 + lines.filter(Boolean).length * 4.5;
}

export const tableTheme = {
  styles: { fontSize: 9, cellPadding: 2.2, textColor: INK, lineColor: [210, 214, 224] as [number, number, number], lineWidth: 0.1 },
  headStyles: { fillColor: ACCENT, textColor: 255, fontStyle: 'bold' as const },
  footStyles: { fillColor: [238, 241, 248] as [number, number, number], textColor: INK, fontStyle: 'bold' as const },
  alternateRowStyles: { fillColor: [249, 250, 252] as [number, number, number] },
  margin: { left: M, right: M },
};
export const afterTable = (doc: Doc) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

/** Signature block, notes, page numbers and footer on every page. */
export function finish(doc: Doc, y: number, notes: string[] = []) {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), h = shopHead();
  if (y > H - 50) { doc.addPage(); y = 20; }
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(90);
  notes.forEach((n, i) => doc.text(n, M, y + i * 4.5, { maxWidth: W - 2 * M - 70 }));
  // Signature
  const sy = Math.max(y + 4, H - 48);
  doc.setTextColor(...INK).setFont('helvetica', 'bold').setFontSize(9.5).text(`For ${h.name}`, W - M, sy, { align: 'right' });
  doc.setDrawColor(150).setLineWidth(0.2).line(W - M - 55, sy + 18, W - M, sy + 18);
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(90).text(h.owner ? `${h.owner} (Authorised Signatory)` : 'Authorised Signatory', W - M, sy + 22.5, { align: 'right' });
  // Footer on every page
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...ACCENT).setLineWidth(0.3).line(M, H - 14, W - M, H - 14);
    doc.setFontSize(7.5).setTextColor(130).setFont('helvetica', 'normal');
    doc.text(`${h.name}${h.lines[1] ? `, ${h.lines[1]}` : ''}  -  This is a computer generated document.`, M, H - 9);
    doc.text(`Page ${i} of ${n}`, W - M, H - 9, { align: 'right' });
  }
}

/** Indian-style amount in words: "Rupees One Lakh Twenty Thousand Only". */
export function inWords(paise: number) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);
  const three = (n: number) => [n >= 100 && `${ones[Math.floor(n / 100)]} Hundred`, n % 100 && two(n % 100)].filter(Boolean).join(' ');
  let r = Math.floor(Math.abs(paise) / 100);
  const p = Math.round(Math.abs(paise) % 100);
  if (!r && !p) return 'Rupees Zero Only';
  const parts: string[] = [];
  for (const [div, word] of [[10_000_000, 'Crore'], [100_000, 'Lakh'], [1000, 'Thousand']] as const) {
    const q = Math.floor(r / div);
    if (q) { parts.push(`${q >= 100 ? three(q) : two(q)} ${word}`); r %= div; }
  }
  if (r) parts.push(three(r));
  return `Rupees ${parts.join(' ')}${p ? ` and ${two(p)} Paise` : ''} Only`;
}

/** "917038455063" -> "+91 70384 55063". */
export const fmtPhone = (n?: string) => { const d = (n ?? '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : n ?? ''; };
export const safeName = (s: string) => s.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');
