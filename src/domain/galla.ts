// Galla hisaab: the shop's daily Receipt & Payment statement (cash book), as on their paper sheet.
// A opening cash + B receipts (1-4) - C payments (5-8) = closing balance; the cash counted in the galla
// against it gives Extra (more cash than the book) or Short.

export const HEADS = {
  1: 'Wholesale', 2: 'Counter sales', 3: 'O/s receipts', 4: 'Received (Pukra)',
  5: 'Expense', 6: 'Card + online', 7: 'O/s paid', 8: 'Cash deposit',
} as const;
export type Head = keyof typeof HEADS;
export const HEAD_IDS = [1, 2, 3, 4, 5, 6, 7, 8] as Head[];
export const isReceipt = (h: Head) => h <= 4;
/** Voice names for each head (the tool sends these). */
export const HEAD_KEYS = { wholesale: 1, counter: 2, os_receipt: 3, received: 4, expense: 5, card: 6, os_paid: 7, deposit: 8 } as const;
/** Notes and coins counted in the galla, in rupees. */
export const NOTES = [500, 200, 100, 50, 20, 10] as const;

export interface GallaEntry { id: string; date: string; head: Head; text: string; amount_paise: number; at: string; by?: string }
export interface GallaDay {
  id: string; // the date, YYYY-MM-DD
  opening_paise?: number; // set by hand; else yesterday's counted cash
  notes?: Record<string, number>; // note -> how many, counted at closing
  coins_paise?: number;
  counted_paise?: number; // total said directly; else the notes add up
  extra_note?: string; // where the Extra came from / why Short
  closed_at?: string;
}
export interface GallaData { date: string; day: GallaDay; entries: GallaEntry[]; prev_close_paise: number | null }

export interface Statement {
  opening: number; opening_auto: boolean;
  heads: Record<Head, number>;
  receipts: number; payments: number; closing: number;
  counted: number | null; diff: number | null; // diff > 0 = Extra, < 0 = Short
}

export function notesTotal(day: GallaDay) {
  const n = Object.entries(day.notes ?? {}).reduce((s, [k, q]) => s + Number(k) * 100 * (Number(q) || 0), 0);
  return n + (day.coins_paise ?? 0);
}

export function statement(d: GallaData): Statement {
  const heads = Object.fromEntries(HEAD_IDS.map(h => [h, 0])) as Record<Head, number>;
  for (const e of d.entries) heads[e.head] += e.amount_paise;
  const receipts = heads[1] + heads[2] + heads[3] + heads[4];
  const payments = heads[5] + heads[6] + heads[7] + heads[8];
  const opening_auto = d.day.opening_paise == null;
  const opening = d.day.opening_paise ?? d.prev_close_paise ?? 0;
  const closing = opening + receipts - payments;
  const hasNotes = Object.values(d.day.notes ?? {}).some(q => q > 0) || !!d.day.coins_paise;
  const counted = d.day.counted_paise ?? (hasNotes ? notesTotal(d.day) : null);
  return { opening, opening_auto, heads, receipts, payments, closing, counted, diff: counted == null ? null : counted - closing };
}

/** 4,90,600 (Indian grouping, whole rupees). */
/** ₹ as the page shows it: whole rupees, or with paise when there are any (235.50, not 236). */
export const inr = (paise: number) => (Math.round(paise) % 100 ? (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(paise / 100).toLocaleString('en-IN'));
