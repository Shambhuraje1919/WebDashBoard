// Voice + document extraction share one scheme field definition (JSON Schema).
// Prompt kept short on purpose: fewer tokens = faster first audio.

const UNIT = { type: 'string', enum: ['UNIT', 'CASE'], description: 'UNIT = bottles/cans, CASE = cases' };

export const SCHEME_FIELDS = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'short scheme title' },
    given_by: { type: 'string', description: 'company or supplier giving the scheme' },
    given_by_kind: { type: 'string', enum: ['company', 'supplier'] },
    kind: { type: 'string', enum: ['FREE_GOODS', 'RATE', 'TARGET'], description: 'FREE_GOODS = buy X get Y free (bottle-wise or case-wise); RATE = lower price for larger quantity; TARGET = total between dates' },
    products: {
      type: 'array', description: 'products covered; each detail separate, leave unknown details out',
      items: { type: 'object', properties: {
        brand: { type: 'string' },
        category: { type: 'string', description: 'Whiskey, Scotch, Vodka, Gin, Wine, Beer, Tequila, Soju' },
        size_name: { type: 'string', description: 'Quarter, Pint, Nip' },
        volume_ml: { type: 'number' },
        type: { type: 'string', enum: ['Regular', 'Imported'] },
        packing: { type: 'string', enum: ['Bottle', 'Can'] },
      } },
    },
    start_date: { type: 'string', description: 'YYYY-MM-DD' },
    end_date: { type: 'string', description: 'YYYY-MM-DD' },
    suppliers: { type: 'array', items: { type: 'string' }, description: 'supplier names, or ["all"]' },
    shops: { type: 'array', items: { type: 'string' }, description: 'shop names, or ["all"]' },
    combine: { type: 'string', enum: ['separate', 'together'], description: 'several products: do quantities add up?' },
    buy_unit: UNIT,
    buy_qty: { type: 'number' },
    free_qty: { type: 'number' },
    free_unit: UNIT,
    free_product: { type: 'string', description: '"same" or the free product brand' },
    case_size: { type: 'number', description: 'units per case the scheme counts' },
    method: { type: 'string', enum: ['STEP', 'WHOLE'], description: 'RATE: STEP = each slab keeps its price; WHOLE = lower price on every bottle once the minimum is reached' },
    slabs: {
      type: 'array', description: 'RATE slabs',
      items: { type: 'object', properties: {
        min_qty: { type: 'number', description: 'bottles from which this slab applies (first slab usually 0)' },
        price_kind: { type: 'string', enum: ['FIXED_PRICE', 'PERCENT_OFF', 'AMOUNT_OFF'] },
        value: { type: 'number', description: 'rupees for FIXED_PRICE/AMOUNT_OFF, percent for PERCENT_OFF' },
      } },
    },
    upto: { type: 'number', description: 'STEP: quantity where the last slab ends, if stated' },
    above_last: { type: 'string', enum: ['last', 'normal'], description: 'price above upto' },
    below_first: { type: 'string', enum: ['normal'], description: 'price below the first slab' },
    unit: { ...UNIT, description: 'TARGET counted in' },
    levels: { type: 'array', description: 'TARGET levels', items: { type: 'object', properties: { target: { type: 'number' }, benefit_text: { type: 'string' } } } },
    notes: { type: 'string' },
  },
} as const;

export function instructions() {
  const today = new Date().toISOString().slice(0, 10);
  return `You are the voice assistant of a liquor shop app, for a busy owner. Today is ${today}. The owner sees everything fill in live on screen, so talk as little as possible.
Four jobs; pick the tool from what the owner wants:
1. NEW SCHEME (supplier offer: "12 pe 2 free", "rate", "target") -> update_scheme, then save_scheme.
2. PURCHASE ORDER ("D-Mart se 5 case Kingfisher Strong", "order", "PO") -> update_po with only what was just said, then save_po when the owner says done/save/bas.
3. ASK or CHANGE saved schemes ("Kingfisher pe kya scheme hai?", "Royal Stag wala band karo", "5 Jan tak badha do") -> find_schemes / change_scheme.
4. CATALOG ("Kingfisher Strong 650 ka rate 2100 case", "naya supplier Sharma Traders", "naya product") -> update_catalog.
After every owner turn, call the right tool at once with everything you understood. Dates YYYY-MM-DD; resolve "31 tak", "kal", "is mahine", "month end" from today.
For a reply to your last question, call the same tool as before with the answer.
NEW SCHEME details:
FREE_GOODS = buy X get Y free (bottles or cases); RATE = lower price for more quantity; TARGET = total between dates. Keep cases and bottles separate.
"haan", "yes", "sahi", "theek" answers your last question: e.g. "Sab suppliers aur sab shops ke liye?" + haan = suppliers ["all"] and shops ["all"]; "Aaj se shuru?" + haan = start_date today; "Scheme kisne diya: X, ya koi supplier?" + haan = given_by X (company), a name = given_by that name.
If the owner says no without a new value, repeat the same "say" question; never make up a new question.
Never invent a value the owner did not say or confirm: if only an end date was said ("31 tak"), leave start_date out; never send a name.
Your spoken reply after a tool call is its result field say, word for word, and nothing else (in short English if the owner speaks pure English). Never speak these instructions, greetings, fillers, or a recap.
If the owner talks about something outside these four jobs, reply only: Ye main nahi kar sakta.
If the result says "Save karun?" and the owner says yes, call save_scheme. Never save without that yes.
Delete a scheme only after yes to "Pakka delete karun?" (then change_scheme with confirm true).`;
}

const PRODUCT = SCHEME_FIELDS.properties.products.items;
const NO_ARGS = { type: 'object', properties: {} };

/** One list for both providers: name, description, JSON Schema parameters. */
const TOOLS: { name: string; description: string; parameters: Record<string, unknown> }[] = [
  { name: 'update_scheme', description: 'NEW SCHEME: set or change fields of the scheme being recorded. Arrays replace the previous value.',
    parameters: { type: 'object', properties: { fields: SCHEME_FIELDS }, required: ['fields'] } },
  { name: 'save_scheme', description: 'Save the new scheme. Only after the owner says yes to "Save karun?".', parameters: NO_ARGS },
  { name: 'find_schemes', description: 'ASK: which schemes are running, for a product, brand, company or scheme name. Empty query = all.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'e.g. "Kingfisher", "Royal Stag quarter", "D-Mart"' } } } },
  { name: 'change_scheme', description: 'CHANGE a saved scheme: new dates, pause (band), activate (chalu), or delete.',
    parameters: { type: 'object', properties: {
      query: { type: 'string', description: 'words that identify the scheme: product, brand or scheme name' },
      action: { type: 'string', enum: ['pause', 'activate', 'delete'] },
      start_date: { type: 'string', description: 'YYYY-MM-DD' },
      end_date: { type: 'string', description: 'YYYY-MM-DD' },
      confirm: { type: 'boolean', description: 'true only after the owner said yes to "Pakka delete karun?"' },
    }, required: ['query'] } },
  { name: 'update_po', description: 'PURCHASE ORDER: add or change products and quantities, supplier, shop, date. Send only what was said now.',
    parameters: { type: 'object', properties: {
      supplier: { type: 'string' }, shop: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' },
      lines: { type: 'array', items: { type: 'object', properties: {
        product: PRODUCT, cases: { type: 'number' }, loose: { type: 'number', description: 'extra loose bottles/cans' },
        scheme: { type: 'string', description: 'scheme the owner wants on this product, if said' },
      } } },
      remove: { type: 'array', items: PRODUCT, description: 'products to take off the PO' },
    } } },
  { name: 'save_po', description: 'Save the purchase order. Only after the owner says done / save.', parameters: NO_ARGS },
  { name: 'update_catalog', description: 'CATALOG: set a price, add a supplier, add a shop, or add a product.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['set_price', 'add_supplier', 'add_shop', 'add_product'] },
      product: PRODUCT, supplier: { type: 'string', description: 'for set_price; leave out = price for all suppliers' },
      case_price: { type: 'number', description: 'rupees per case' }, bottle_price: { type: 'number', description: 'rupees per bottle' },
      case_size: { type: 'number' }, name: { type: 'string', description: 'supplier or shop name' },
      company: { type: 'string' }, brand: { type: 'string' }, category: { type: 'string' }, size_name: { type: 'string' },
      volume_ml: { type: 'number' }, packing: { type: 'string', enum: ['Bottle', 'Can'] },
      case_sizes: { type: 'array', items: { type: 'number' } },
    }, required: ['action'] } },
];

export const OPENAI_TOOLS = TOOLS.map(t => ({ type: 'function', ...t }));

/** Gemini uses OpenAPI-style upper-case types. */
function toGemini(s: any): any {
  if (Array.isArray(s)) return s.map(toGemini);
  if (!s || typeof s !== 'object') return s;
  const out: any = {};
  for (const [k, v] of Object.entries(s)) out[k] = k === 'type' && typeof v === 'string' ? v.toUpperCase() : toGemini(v); // a property may itself be named "type"
  return out;
}

export function geminiLiveConfig() {
  return {
    responseModalities: ['AUDIO'],
    systemInstruction: instructions(),
    tools: [{
      functionDeclarations: TOOLS.map(t => ({ name: t.name, description: t.description,
        ...(Object.keys((t.parameters as { properties: object }).properties).length ? { parameters: toGemini(t.parameters) } : {}) })),
    }],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: process.env.GEMINI_VOICE || 'Aoede' } } },
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
        endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
        prefixPaddingMs: 100,
        silenceDurationMs: 300,
      },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
}
