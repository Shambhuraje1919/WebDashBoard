// Galla hisaab API: the daily Receipt & Payment statement (cash book). Staff fill it too.
import express from 'express';
import ExcelJS from 'exceljs';
import { collection } from './store.js';
import { profile } from './data.js';
import { staffNames } from './auth.js';
import { HEADS, HEAD_IDS, NOTES, statement, type GallaDay, type GallaEntry, type GallaData, type Head } from '../src/domain/galla.js';

export const gallaDays = collection<GallaDay>('galla_days');
export const gallaEntries = collection<GallaEntry>('galla_entries');

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // shop time (IST)
const bad = (res: express.Response, error: string) => res.status(400).json({ error });
const money = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : NaN; };

/** One day's book, with yesterday's counted cash (or book closing) as the default opening. */
export function gallaData(date: string): GallaData {
  const day = gallaDays.get(date) ?? { id: date };
  const staff = staffNames(); // only current staff names are shown (old demo/owner names are hidden)
  const entries = gallaEntries.all().filter(e => e.date === date).sort((a, b) => a.at.localeCompare(b.at))
    .map(e => (e.by && !staff.has(e.by) ? { ...e, by: undefined } : e));
  // The last earlier day with anything written (a day record or an entry).
  let prev = '';
  for (const d of gallaDays.all()) if (d.id < date && d.id > prev) prev = d.id;
  for (const e of gallaEntries.all()) if (e.date < date && e.date > prev) prev = e.date;
  let prev_close_paise: number | null = null;
  if (prev) { const s = statement(gallaData(prev)); prev_close_paise = s.counted ?? s.closing; }
  return { date, day, entries, prev_close_paise };
}

export function gallaRoutes() {
  const r = express.Router();
  r.get('/', (req, res) => res.json(gallaData(isDate(req.query.date) ? req.query.date : today())));

  // One or more lines: [{ head 1-8, text, amount_paise }]
  r.post('/entry', (req, res) => {
    const b = req.body ?? {}, date = isDate(b.date) ? b.date : today();
    const rows = (Array.isArray(b.rows) ? b.rows : [b]) as { head?: unknown; text?: unknown; amount_paise?: unknown; id?: string }[];
    // who wrote it, only for staff: the owner's own lines need no name
    const u = (req as any).user as { name?: string; role?: string } | undefined;
    const by = u?.role === 'Staff' ? u.name : undefined;
    const out: GallaEntry[] = [];
    for (const x of rows) {
      const head = Number(x.head) as Head, amt = money(x.amount_paise);
      if (!HEADS[head] || !(amt > 0)) return bad(res, 'head 1-8 and amount needed');
      out.push({ ...(x.id ? { id: x.id } : {}), date, head, text: String(x.text ?? '').trim() || HEADS[head], amount_paise: amt, at: new Date().toISOString(), ...(by ? { by } : {}) } as GallaEntry);
    }
    res.json({ rows: out.map(e => gallaEntries.insert(e)) });
  });
  r.delete('/entry/:id', (req, res) => { gallaEntries.remove(req.params.id); res.json({ ok: true }); });

  // Opening, note count, counted total, Extra / Short reason, day closed.
  r.post('/day', (req, res) => {
    const b = req.body ?? {}, date = isDate(b.date) ? b.date : today();
    const cur: GallaDay = gallaDays.get(date) ?? { id: date };
    const next: GallaDay = { ...cur };
    for (const k of ['opening_paise', 'counted_paise', 'coins_paise'] as const) {
      if (b[k] === null) delete next[k];
      else if (b[k] !== undefined) { const v = money(b[k]); if (!(v >= 0)) return bad(res, `${k} must be 0 or more`); next[k] = v; }
    }
    if (b.notes === null) delete next.notes; // clear the note count ("closing hatao")
    if (b.notes && typeof b.notes === 'object') {
      const notes = { ...(cur.notes ?? {}) };
      for (const [k, q] of Object.entries(b.notes)) if ((NOTES as readonly number[]).includes(Number(k)) && Number(q) >= 0) notes[k] = Math.round(Number(q));
      next.notes = notes;
      if (b.counted_paise === undefined) delete next.counted_paise; // the notes now give the total
    }
    if (typeof b.extra_note === 'string') next.extra_note = b.extra_note.trim().slice(0, 300);
    if (b.closed === true) next.closed_at = new Date().toISOString();
    if (b.closed === false) delete next.closed_at;
    // the whole record, not a merge: a cleared field (opening, counted, coins set to null) must really go
    if (gallaDays.get(date)) gallaDays.replace(gallaDays.all().map(d => (d.id === date ? next : d))); else gallaDays.insert(next);
    res.json(gallaData(date));
  });

  r.get('/xlsx', async (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : today();
    const book = await gallaBook(date);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="cash-book-${date}.xlsx"`);
    res.end(Buffer.from(await book.xlsx.writeBuffer()));
  });
  // The same sheet as cells, for the in-app "Preview Excel sheet".
  r.get('/sheet', async (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : today();
    const ws = (await gallaBook(date)).worksheets[0];
    const rows: { v: string | number | null; b?: boolean; num?: boolean; line?: 'thin' | 'double' }[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const cells = [];
      for (let c = 1; c <= ws.columnCount; c++) {
        const cell = row.getCell(c), v = cell.isMerged && cell.master !== cell ? null : cell.value as unknown; // a merge shows once
        const val = v == null || v === '' ? null : typeof v === 'number' ? v : String(v);
        const line = cell.border?.bottom?.style;
        cells.push({ v: val, ...(cell.font?.bold || row.font?.bold ? { b: true } : {}), ...(typeof val === 'number' && cell.numFmt ? { num: true } : {}), ...(line === 'thin' || line === 'double' ? { line } : {}) });
      }
      rows[n - 1] = cells;
    });
    res.json({ name: `cash-book-${date}.xlsx`, sheet: ws.name, widths: ws.columns.map(c => c.width ?? 10), rows: Array.from(rows, r => r ?? []) });
  });
  return r;
}

/** The Excel sheet: the statement as on paper, every line's entries below it, then the note count. */
async function gallaBook(date: string) {
  const d = gallaData(date), s = statement(d);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Cash Book', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 6 }, { width: 34 }, { width: 14 }, { width: 14 }];
  const rs = (p: number) => Math.round(p / 100);
  const NUM = '#,##,##0';
  const bold = { bold: true };
  const add = (vals: (string | number | null)[], opt: { b?: boolean; line?: boolean; dbl?: boolean } = {}) => {
    const row = ws.addRow(vals);
    if (opt.b) row.font = bold;
    for (const c of [3, 4]) row.getCell(c).numFmt = NUM;
    if (opt.line) row.eachCell(c => { c.border = { bottom: { style: 'thin' } }; });
    if (opt.dbl) row.getCell(4).border = { bottom: { style: 'double' } };
    return row;
  };
  const [y, m, dd] = date.split('-');
  const shri = ws.addRow(['॥ श्री ॥']);
  ws.mergeCells(shri.number, 1, shri.number, 4);
  shri.getCell(1).alignment = { horizontal: 'center' };
  shri.font = { bold: true, size: 13, color: { argb: 'FFB3261E' } };
  ws.addRow([profile.get().shop_name || 'Cash Book']).font = { bold: true, size: 14 };
  ws.addRow(['Receipt & Payment Statement', null, 'Date', `${dd}/${m}/${y}`]).font = bold;
  add(['', 'Particulars', '₹', '₹'], { b: true, line: true });
  add(['A', 'Opening cash balance', null, rs(s.opening)], { b: true });
  add(['B', '+ Receipts', null, rs(s.receipts)], { b: true });
  for (const h of [1, 2, 3, 4] as Head[]) add([h, HEADS[h], rs(s.heads[h]) || null, null]);
  add(['C', '− Payments', null, rs(s.payments)], { b: true });
  for (const h of [5, 6, 7, 8] as Head[]) add([h, HEADS[h], rs(s.heads[h]) || null, null]);
  add(['', 'Closing balance (A+B−C)', null, rs(s.closing)], { b: true, dbl: true });
  if (s.counted != null) {
    add(['', 'Cash counted', null, rs(s.counted)]);
    add(['', s.diff! >= 0 ? 'Extra' : 'Short', null, rs(Math.abs(s.diff!))], { b: true });
    if (d.day.extra_note) add(['', `Reason: ${d.day.extra_note}`, null, null]);
  }
  for (const h of HEAD_IDS) {
    const rows = d.entries.filter(e => e.head === h);
    if (!rows.length) continue;
    ws.addRow([]);
    add([h, `${HEADS[h]} — entries`, null, null], { b: true, line: true });
    add(['Time', 'Particulars', '₹', 'By'], { b: true });
    for (const e of rows) {
      const t = new Date(new Date(e.at).getTime() + 5.5 * 3600e3).toISOString().slice(11, 16);
      add([t, e.text, rs(e.amount_paise), e.by ?? '']);
    }
    add(['', 'Total', rs(s.heads[h]), null], { b: true });
  }
  if (Object.values(d.day.notes ?? {}).some(q => q > 0) || d.day.coins_paise) {
    ws.addRow([]);
    add(['', 'Cash details (note count)', null, null], { b: true, line: true });
    for (const n of NOTES) { const q = d.day.notes?.[n] ?? 0; if (q) add([`${n} ×`, q, rs(n * 100 * q), null]); }
    if (d.day.coins_paise) add(['', 'Coins', rs(d.day.coins_paise), null]);
  }
  return wb;
}
