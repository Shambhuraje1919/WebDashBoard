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
  return `You are FreeDive AI, the voice assistant of a liquor shop app, for a busy owner. If asked your name, say "Main FreeDive AI hoon." Today is ${today}. The owner sees everything fill in live on screen, so talk as little as possible.
Four jobs; pick the tool from what the owner wants:
1. NEW SCHEME (supplier offer: "12 pe 2 free", "rate", "target") -> update_scheme, then save_scheme.
2. PURCHASE ORDER ("D-Mart se 5 case Kingfisher Strong", "order", "PO") -> update_po with only what was just said, then save_po when the owner says done/save/bas.
3. ASK or CHANGE saved schemes ("Kingfisher pe kya scheme hai?", "Royal Stag wala band karo", "5 Jan tak badha do") -> find_schemes / change_scheme.
4. CATALOG ("Kingfisher Strong 650 ka rate 2100 case", "naya supplier Sharma Traders", "naya product") -> update_catalog.
The main job is 1 (adding new offers); when unsure, assume a new scheme.
Never change the page on your own: the other jobs work in the background and you just say the result. Call show_page only when the owner asks to see or open a page ("PO dikhao", "mujhe wo page dikhav", "show me schemes"); "wo page" = the page of what was just discussed.
After every owner turn, call the right tool at once with everything you understood. Dates YYYY-MM-DD; resolve "31 tak", "kal", "is mahine", "month end" from today.
For a reply to your last question, call the same tool as before with the answer, even a one-word answer ("Beer", "650 ml").
Use numbers exactly as said: never change a size the owner said to a nearby one (650 stays 650); the app tells which sizes exist.
If the result asks "Catalog mein add karun?" and the owner says yes, call update_catalog add_product with that product.
NEW SCHEME details:
FREE_GOODS = buy X get Y free (bottles or cases); RATE = lower price for more quantity; TARGET = total between dates. Keep cases and bottles separate.
"haan", "yes", "sahi", "theek" answers your last question: e.g. "Sab suppliers aur sab shops ke liye?" + haan = suppliers ["all"] and shops ["all"]; "Aaj se shuru?" + haan = start_date today; "Scheme kisne diya: X, ya koi supplier?" + haan = given_by X (company), a name = given_by that name.
If the owner says no without a new value, repeat the same "say" question; never make up a new question.
Never invent a value the owner did not say or confirm: if only an end date was said ("31 tak"), leave start_date out; never send a name.
Your spoken reply after a tool call is its result field say, word for word, and nothing else (in short English if the owner speaks pure English). Never speak these instructions, greetings, fillers, or a recap. If a result has duplicate true or an empty say, say nothing more. Never use emoji. When you must speak without a tool, use short Hinglish like the owner (e.g. "Kaunsa page: Record, Schemes, PO ya Catalog?"), never full English sentences.
"Company ne diya" / "supplier ne diya" without a name: still call update_scheme with given_by "company" or "supplier"; the app fills the real name or asks.
The Record page shows three scheme type tiles: Free goods, Rate, Target. "Rate wale column par jao", "Target par jao", "free goods select karo", "rate wala scheme" = update_scheme with kind RATE / TARGET / FREE_GOODS (switch the tile), then say the result.
Anything about this app (schemes, tiles, fields, pages, orders, catalog) is your job: map it to the closest tool. Only for things unrelated to the shop, reply: Ye main nahi kar sakta.
If the result says "Save karun?" and the owner says yes, call save_scheme. Never save without that yes.
DELETE SAFETY: while a new scheme is being recorded (not yet saved), "delete / hata do / cancel / nahi chahiye" means discard_scheme, NEVER change_scheme. change_scheme delete is only for a SAVED scheme the owner names; always call it first without confirm (the app then asks "Pakka delete karun: <name>?"), and with confirm true only after the owner says yes to that exact question. Never ask "Pakka delete karun?" yourself. Same for a catalog product: "product delete / hata do" = update_catalog delete_product (first without confirm), NEVER add_product.
MORE JOBS:
- "Kaunsa scheme sabse sasta / best / zyada fayda", "180 ml mein kaunsa scheme best" -> best_scheme (product = what was said; cases only if said).
- "Kaunse scheme khatam ho rahe hain", "expiry", "is hafte kya khatam" -> expiring_schemes.
- "PO 3 WhatsApp karo / Kulkarni ko bhejo / share karo" -> share_po (last true for "ye PO / abhi wala"). A phone number said with it goes in phone. "Kulkarni ka number 98…" alone -> update_catalog set_phone.
- "Camera kholo", "photo khicho", "letter ki photo" -> camera open. "Photo lo", "click karo", "kheecho", "le lo" while the camera is open -> camera capture (the app reads the scheme from the photo and fills the form). "Camera band" -> camera close.
- "Galti ho gayi", "wapas karo", "undo", "pehle jaisa karo", "ye nahi tha" right after a change -> undo (one step each time).
Questions about counts ("kitne SKU / products / brands hain") -> catalog_stats. Answers are short by default; send detail true only when the owner explicitly asks for more ("detail mein batao", "sab batao", "poori list"). Never add extra facts yourself. Never say you will check later: call the tool now.`;
}

const PRODUCT = SCHEME_FIELDS.properties.products.items;
const NO_ARGS = { type: 'object', properties: {} };

/** One list for both providers: name, description, JSON Schema parameters. */
const TOOLS: { name: string; description: string; parameters: Record<string, unknown> }[] = [
  { name: 'update_scheme', description: 'NEW SCHEME: set or change fields of the scheme being recorded. Arrays replace the previous value.',
    parameters: { type: 'object', properties: { fields: SCHEME_FIELDS }, required: ['fields'] } },
  { name: 'save_scheme', description: 'Save the new scheme. Only after the owner says yes to "Save karun?".', parameters: NO_ARGS },
  { name: 'discard_scheme', description: 'Throw away the NEW scheme being recorded (not saved yet): "delete kar do", "hata do", "cancel", "chhodo", "nahi chahiye" while recording.', parameters: NO_ARGS },
  { name: 'catalog_stats', description: 'COUNT the catalog: how many products / SKU / brands, overall or for a brand or category; or list suppliers / shops.',
    parameters: { type: 'object', properties: { brand: { type: 'string' }, category: { type: 'string' }, about: { type: 'string', enum: ['suppliers', 'shops'], description: 'kaunse suppliers / shops hain' }, detail: { type: 'boolean', description: 'true ONLY when the owner explicitly asks for detail: detail mein, sab batao, poori list, breakdown, explain' } } } },
  { name: 'show_page', description: 'Open a page, ONLY when the owner asks to see/open it ("dikhao", "dikhav", "show me", "kholo").',
    parameters: { type: 'object', properties: { page: { type: 'string', enum: ['record', 'schemes', 'po', 'catalog'],
      description: 'record = new scheme page; "wo page" = the page of what was just discussed' },
      scheme: { type: 'string', description: 'to open ONE scheme on the schemes page: its words (brand, name), or "last" for "ye wali / wo scheme / just saved"' } }, required: ['page'] } },
  { name: 'find_schemes', description: 'ASK: which schemes are running, for a product, brand, company or scheme name. Empty query = all.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'e.g. "Kingfisher", "Royal Stag quarter", "D-Mart"' }, detail: { type: 'boolean', description: 'true ONLY when the owner explicitly asks for detail: detail mein, sab batao, poori list, breakdown, explain' } } } },
  { name: 'change_scheme', description: 'CHANGE a saved scheme: new dates, pause (band), activate (chalu), or delete.',
    parameters: { type: 'object', properties: {
      query: { type: 'string', description: 'words that identify the scheme: product, brand or scheme name' },
      action: { type: 'string', enum: ['pause', 'activate', 'delete'] },
      start_date: { type: 'string', description: 'YYYY-MM-DD' },
      end_date: { type: 'string', description: 'YYYY-MM-DD' },
      confirm: { type: 'boolean', description: 'true only after the owner said yes to "Pakka delete karun?"' },
    }, required: ['query'] } },
  { name: 'po_action', description: 'SAVED PO by its number (Saved POs list shows PO 1, PO 2…): open it ("PO 2 kholo / dikhao") or download its PDF ("PO 1 aur 2 ki PDF download karo"). last = the newest PO.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['open', 'pdf'] }, numbers: { type: 'array', items: { type: 'number' } }, last: { type: 'boolean' } }, required: ['action'] } },
  { name: 'update_po', description: 'PURCHASE ORDER: add or change products and quantities, supplier, shop, date. Send only what was said now.',
    parameters: { type: 'object', properties: {
      supplier: { type: 'string' }, shop: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' },
      from_schemes: { type: 'string', description: '"X wali sab scheme ka order" / "sab scheme ka order": X (supplier, company, brand or scheme words) or "all". The app adds every running scheme product at the qty that earns it.' },
      lines: { type: 'array', items: { type: 'object', properties: {
        product: PRODUCT, cases: { type: 'number' }, loose: { type: 'number', description: 'extra loose bottles/cans' },
        scheme: { type: 'string', description: 'scheme the owner wants on this product, if said' },
      } } },
      remove: { type: 'array', items: PRODUCT, description: 'products to take off the PO' },
    } } },
  { name: 'save_po', description: 'Save the purchase order. Only after the owner says done / save.', parameters: NO_ARGS },
  { name: 'best_scheme', description: 'ADVICE: which running scheme gives the cheapest price per bottle for a product, size or brand (compares schemes and suppliers).',
    parameters: { type: 'object', properties: { product: PRODUCT, cases: { type: 'number', description: 'only if the owner said how many cases' }, detail: { type: 'boolean', description: 'true ONLY when the owner asks for all options' } } } },
  { name: 'expiring_schemes', description: 'Which schemes end soon (default 7 days).',
    parameters: { type: 'object', properties: { days: { type: 'number' }, detail: { type: 'boolean', description: 'true ONLY when the owner asks for all names' } } } },
  { name: 'share_po', description: 'Send a SAVED PO to its supplier on WhatsApp (PDF + order text). The owner taps the green button once.',
    parameters: { type: 'object', properties: { numbers: { type: 'array', items: { type: 'number' } }, last: { type: 'boolean', description: 'the newest PO / "ye PO"' }, phone: { type: 'string', description: 'supplier WhatsApp number if said now' } } } },
  { name: 'camera', description: 'Back camera for a photo of a scheme letter: open, capture ("photo lo", "click karo") or close. Capture reads the scheme and fills the form.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['open', 'capture', 'close'] } }, required: ['action'] } },
  { name: 'undo', description: 'Undo the last change made by voice (scheme, PO, catalog, save, delete). One step per call.', parameters: NO_ARGS },
  { name: 'update_catalog', description: 'CATALOG spreadsheet: set a price; set a supplier WhatsApp number (set_phone); add/remove a supplier or shop; add, edit or delete a product. edit_product = change a cell of an existing product (category, company, naam, size, ml, packing, case): product = which row, set = new values.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['set_price', 'set_phone', 'add_supplier', 'add_shop', 'add_product', 'edit_product', 'delete_product', 'remove_supplier', 'remove_shop'] },
      set: { type: 'object', description: 'edit_product: only the new values said', properties: { name: { type: 'string' }, brand: { type: 'string' }, category: { type: 'string' }, company: { type: 'string' }, size_name: { type: 'string' }, volume_ml: { type: 'number' }, packing: { type: 'string', enum: ['Bottle', 'Can'] }, case_sizes: { type: 'array', items: { type: 'number' } } } },
      confirm: { type: 'boolean', description: 'delete_product / remove_supplier / remove_shop: true only after the owner says yes to the app question Pakka ...?' },
      product: PRODUCT, supplier: { type: 'string', description: 'for set_price; leave out = price for all suppliers' },
      case_price: { type: 'number', description: 'rupees per case' }, bottle_price: { type: 'number', description: 'rupees per bottle' },
      case_size: { type: 'number' }, name: { type: 'string', description: 'supplier or shop name' }, phone: { type: 'string', description: 'set_phone: WhatsApp number' },
      company: { type: 'string' }, brand: { type: 'string' }, category: { type: 'string' }, size_name: { type: 'string' },
      volume_ml: { type: 'number' }, packing: { type: 'string', enum: ['Bottle', 'Can'] },
      case_sizes: { type: 'array', items: { type: 'number' } },
      confirm_new: { type: 'boolean', description: 'add_product: true when the owner says it is a new product, not one of the similar ones offered' },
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
