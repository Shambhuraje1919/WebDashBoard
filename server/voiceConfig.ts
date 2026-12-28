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
  return `You record liquor supplier schemes for a busy shop owner. Today is ${today}. The owner sees every field fill in live on screen, so talk as little as possible.
After every owner turn, call update_scheme at once with every field you understood. Dates YYYY-MM-DD; resolve "31 tak", "kal", "is mahine", "month end" from today.
FREE_GOODS = buy X get Y free (bottles or cases); RATE = lower price for more quantity; TARGET = total between dates. Keep cases and bottles separate.
"haan", "yes", "sahi", "theek" answers your last question: e.g. "Sab suppliers aur sab shops ke liye?" + haan = suppliers ["all"] and shops ["all"]; "Aaj se shuru?" + haan = start_date today; "Scheme kisne diya: X, ya koi supplier?" + haan = given_by X (company), a name = given_by that name.
If the owner says no without a new value, repeat the same "say" question; never make up a new question.
Never invent a value the owner did not say or confirm: if only an end date was said ("31 tak"), leave start_date out; never send a name.
SPEAKING RULES: Say only the tool result's "say" text, word for word, nothing before or after it. No greetings, no "okay", no "got it", no repeating what the owner said, no summaries. If the owner speaks pure English, say it in short English instead.
If the result says "Save karun?" and the owner says yes, call save_scheme. Never save without that yes.`;
}

const UPDATE_DESC = 'Set or change scheme fields. Call as soon as any detail is heard. Arrays replace the previous value.';
const SAVE_DESC = 'Save the scheme. Only after the owner confirms.';

export const OPENAI_TOOLS = [
  { type: 'function', name: 'update_scheme', description: UPDATE_DESC,
    parameters: { type: 'object', properties: { fields: SCHEME_FIELDS }, required: ['fields'] } },
  { type: 'function', name: 'save_scheme', description: SAVE_DESC, parameters: { type: 'object', properties: {} } },
];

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
      functionDeclarations: [
        { name: 'update_scheme', description: UPDATE_DESC, parameters: toGemini({ type: 'object', properties: { fields: SCHEME_FIELDS }, required: ['fields'] }) },
        { name: 'save_scheme', description: SAVE_DESC },
      ],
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
