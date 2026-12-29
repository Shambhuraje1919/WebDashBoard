// Data model from "Inventory Types, Supplier Schemes and PO Scheme Recommendation" (Sanket Wani, 2026-12-28).
// Money is integer paise everywhere it is stored.

export const CATEGORIES = ['Whiskey', 'Scotch', 'Vodka', 'Gin', 'Rum', 'Brandy', 'Wine', 'Beer', 'Tequila', 'Soju', 'Liqueur', 'Other'] as const; // O17: more can be added
export type Packing = 'Bottle' | 'Can';
export type RangeType = 'Regular' | 'Imported';

/** One item. Each detail kept separately (Part 1). Bottle and can are different products (O18). */
export interface Product {
  id: string;
  sku: string;
  company: string;
  brand: string;
  category: string;
  name: string;
  size_name: string | null;   // Quarter, Pint, Nip …
  volume_ml: number | null;   // O15: blank when unknown, never guessed
  type: RangeType | null;
  packing: Packing;
  case_sizes: number[];       // O16: several allowed; employee chooses on the PO line
}

/** Price for a product at one case size. supplier_id 'central' = fallback when the supplier's is missing. */
export interface Price {
  product_id: string;
  supplier_id: string;
  case_size: number;
  bottle_paise: number | null;
  case_paise: number | null;  // not bottle × case size (Part 1)
}

export interface Shop { id: string; name: string; phone?: string }
/** phone: WhatsApp number with country code (digits only), for sending POs. */
export interface Supplier { id: string; name: string; phone?: string }

/** A scheme letter: photo (cropped to the paper), PDF or other file, served at /api/docs/<path>. */
export interface SchemeDoc { name: string; path: string; kind?: 'image' | 'pdf' | 'file'; cropped?: boolean }

export type Unit = 'UNIT' | 'CASE';
export type PriceKind = 'FIXED_PRICE' | 'PERCENT_OFF' | 'AMOUNT_OFF';

/** FIXED_PRICE / AMOUNT_OFF value in paise; PERCENT_OFF value is a percent (may be decimal). */
export interface Slab { min_qty: number; price_kind: PriceKind; value: number }

interface Base {
  id: string;
  name: string;
  given_by: string;
  given_by_kind: 'company' | 'supplier';
  product_ids: string[];
  start_date: string;          // YYYY-MM-DD, inclusive (O9)
  end_date: string;            // inclusive (O9)
  suppliers: string[];         // ids, or ['*'] (O6)
  shops: string[];             // ids, or ['*'] (O6)
  combine: 'separate' | 'together' | null; // O5: several products add up?
  status: 'draft' | 'active';
  notes?: string;
  documents?: SchemeDoc[];
  created_at?: string;
}

/** Bottle-wise and case-wise (Part 2, types 1–2). buy_unit tells them apart. */
export interface FreeGoodsScheme extends Base {
  kind: 'FREE_GOODS';
  buy_unit: Unit;
  buy_qty: number;
  free_qty: number;
  free_unit: Unit;
  free_product_id: string;     // 'same' = the product bought (O5)
  case_size: number | null;    // needed when a quantity is in cases (O3)
}

/** Rate-wise (type 3). STEP = method A, WHOLE = method B. */
export interface RateScheme extends Base {
  kind: 'RATE';
  method: 'STEP' | 'WHOLE';
  slabs: Slab[];
  upto: number | null;                       // end of the last STEP slab, if the scheme states one
  above_last: 'last' | 'normal' | null;      // O10
  below_first: 'normal' | null;              // O10
}

/** Date-range target (type 4). Benefit is the supplier's text, never a rupee value (O8). */
export interface TargetScheme extends Base {
  kind: 'TARGET';
  unit: Unit;
  case_size: number | null;
  levels: { target: number; benefit_text: string }[];
}

export type Scheme = FreeGoodsScheme | RateScheme | TargetScheme;

export interface POLine {
  key: string;
  product_id: string;
  case_size: number;
  cases: number;
  loose: number;
  chosen_scheme_id: string | null; // one scheme per product per PO
}

export interface PO {
  id: string;
  shop_id: string;
  supplier_id: string;
  po_date: string;
  lines: POLine[];
  /** Permanent number shown as "PO 3"; never reused, so voice can say "PO 3 kholo". */
  no?: number;
  created_at?: string;
  updated_at?: string;
  /** Copy of terms, prices and result at save time; later changes never alter an old PO. */
  snapshot?: Record<string, unknown>;
}

/** Omit that keeps a union's members apart (plain Omit merges them). */
export type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
