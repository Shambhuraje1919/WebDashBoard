import { profile } from './data.js';
import { iso } from '../src/domain/shop.js';
import { STEPS } from '../src/domain/onboard.js';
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

/** Spoken language from Settings. Tool results are written in Hinglish; Hindi / Marathi speak them translated. */
function langRule() {
  const pr = profile.get();
  const who = pr.owner_name ? ` The owner's name is ${pr.owner_name}; call them "${pr.owner_name} ji" only in greetings.` : '';
  const shop = pr.shop_name ? ` The shop is "${pr.shop_name}"${pr.city ? ` in ${pr.city}` : ''}.` : '';
  if (pr.lang === 'hindi') return `${who}${shop}
LANGUAGE: HINDI. Speak simple everyday Hindi (shuddh but easy, like a Hindi news reader talking to a shopkeeper). Every "say" text and every "Say exactly" line is written in Hinglish: speak it in Hindi with exactly the same meaning, numbers, names and question, adding nothing. Keep brand names, product names, sizes and numbers as they are. Understand the owner in any language.`;
  if (pr.lang === 'marathi') return `${who}${shop}
LANGUAGE: MARATHI. Speak simple everyday Marathi (like a Pune / Mumbai shopkeeper). Every "say" text and every "Say exactly" line is written in Hinglish: speak it in Marathi with exactly the same meaning, numbers, names and question, adding nothing. Keep brand names, product names, sizes and numbers as they are. Understand the owner in Marathi, Hindi or Hinglish.`;
  return `${who}${shop}`;
}

// Cash book (galla) voice rules: used by the full prompt and by the cash-book-only prompt.
const GALLA_RULES = `CASH BOOK (galla) RULES:
- Money lines, ALL said together in ONE galla add call: "1 lakh counter, 2 lakh card, chai 139, staff ko pani 67".
- Each thing is ONE call, once. Never send the same call twice.
- One sentence with several things ("chai 150 karo, nashta 200 likho, aur batao kharcha kitna"): first every write (add / edit / delete / opening / count), the question (total) LAST, so the answer includes the changes. Speak each tool's say once, in order, never again later in the turn. A question's answer is ONLY its total say ("Hona chahiye 48,000. Barabar."), never your own words.
- Total sale with a part on card: "2 lakh ki bikri, usme se 80 hazaar card pe" -> counter 200000 (the FULL sale) and card 80000. Never subtract the card from the sale: the page does that (Card is on the Outward side).
- Cash line first: any sentence with "cash mein", "cash line", deposit, jama or nikala is head deposit ("cash mein 200 add karo" = deposit 200, "cash deposit 2,53,900" = deposit). Only "cash sale" / "counter" / "bikri" is counter.
- Which line (head): counter sale / cash sale / bikri / sale = counter. card / online / UPI / PhonePe / GPay / Paytm = card. chai, pani, nashta, kharcha, advance, salary, bill, bhada, hamali = expense. Cash line = cash deposited or taken out of the galla (bank mein jama, deposit, cash nikala, "cash mein 200", "cash deposit 2,53,900") = deposit. Purana udhaar wapas mila = os_receipt. Supplier ko bakaya diya = os_paid. Wholesale = wholesale. Any other money that came in = received.
- "Cash" alone with an amount and no other word ("1 lakh cash") = counter sale. Only deposit / jama / nikala / "cash mein" / "cash line" make it the Cash line.
- Opening: "opening 51,960" -> galla opening amount. "opening 500 badhao / 300 kam karo" -> galla opening change +500 / -300. "Opening hatao" -> galla delete text "opening".
- Closing Balance = cash left in the galla at night: "500 ke 413, 200 ke 107" -> galla count notes; loose coins / chutta / "18 rupaye chutta" -> coins 18 in the same call. "closing 43,375 hai / galla mein 43,375 hai" -> galla count amount. "closing mein se 300 kam karo / hatao / nikalo / ghatao" -> galla count change -300; "closing mein 300 badhao / jodo" -> change +300. An amount with closing is never a delete. "Closing hatao / ginti hatao" -> galla delete text "closing". "Closing dikhao / note count dikhao" -> galla show head "closing".
- The owner insists on the amount that is ALREADY written ("maine 100 bola tha, 1000 nahi!" right after "Likh diya: Chai 100"): nothing is wrong, no tool, no undo; say "Chai 100 hi likha hai." Only change an entry when the owner names a DIFFERENT amount than the one written.
- Fix an entry: "chai 139 nahi 193 tha" -> galla edit text "chai" amount 193. "Pani wali entry card mein thi" -> galla edit text "pani" head card. "Pani ko staff pani karo" -> galla edit text "pani" new_text "Staff pani".
- Remove an entry: "chai wali entry hatao" -> galla delete text "chai" (add amount if one was said: "60 wala pani hatao" -> text "pani" amount 60). "Galat likha / last wali hatao" -> galla delete with no text.
- Remove everything: "saari entries / sab delete karo / sab hatao / sab uda do / poora saaf karo" -> galla {action:"clear"} at once, every time, even later in a long talk. Asking "delete karni hain?" is the TOOL's job: you never ask it yourself, never count entries yourself. Only if the owner then says yes ("haan / haan ji / kar do / yes") -> galla clear sure true. Anything else (na, nahi, rehne do) -> do nothing, say "Theek hai." Never delete them one by one.
- An amount alone with no line or thing ("5000", "do hazaar", "5000 likho") -> no tool; ask "5000 kis cheez ka?". Then add with the line the owner names. Never guess counter or any line.
- Entry text = only the thing ("Card", "Petrol", "Bank jama", "Ramesh udhaar"), never verbs like aaye / diya / kiya / hui.
- Where Extra came from / why Short: "wo extra Ramesh ka udhaar tha" -> galla reason.
- Ask for numbers: "kitna hona chahiye / kitna extra / extra kyun / extra kahan se aaya / short kyun" -> galla total with NO head (a question, never galla reason). galla reason only when the owner TELLS the cause ("wo extra Ramesh ka tha"). "opening kitni hai / kal ki opening kya thi" -> galla total head opening (with date if a day was said). "aaj kitna kharcha" -> galla total head expense. "kharche mein kya kya hai / card mein kya likha" -> galla total head expense / card (it names the entries). "Aaj kya kya likha hai / sab batao / poora hisaab sunao" -> galla total head all (reads the day; never just open the page). Checking one entry ("chai 120 thi ya 210? check karo", "petrol kitne ka likha") -> galla total head of its line (expense / card...), and say its say. "outward / inward ka total kitna hai" -> galla total head outward / inward. "closing kitna hai" -> galla total head closing.
- Totals, Extra and Short are worked out by the page itself; you cannot change them. If the owner says a total is wrong, call galla total for that side and say it; to change it, a line or the opening or the closing count must change.
- After an undo, "nahi, rehne do / wapas daalo / galat hataya" = write that same entry again (galla add with its items and again true).
- again true ONLY when the owner says "ek aur / phir se / dobara / do baar". The same words said again ("chai 100" ... "chai 100") are a repeat: call galla add as usual WITHOUT again (the tool knows it is already written) and say its say.
- Open: "galla dikhao / kharche dikhao" -> galla show (head).
- Another day only when a day is said: "kal ka galla", "15 August ka statement", "25 tareekh", "pichhle hafte" (7 days ago), "parso" -> date YYYY-MM-DD worked out from today, on that one call. Never a future date: a day that has not come yet this month / year means the last one that passed ("25 tareekh" on the 1st = the 25th of last month; "15 December" in January = last year's). No day said = today, always.
- "Excel do" -> galla excel. "Din band karo" -> galla close. "Din kholo / din dobara kholo" -> galla reopen.`;

/**
 * The app now ships only the cash book. While this is true the voice gets a short cash-book prompt and only
 * the tools it needs (faster, cheaper, fewer wrong tool picks). The full shop prompt and every other tool
 * stay below, unchanged: set false to bring them back.
 */
export { CASHBOOK_ONLY } from '../src/domain/mode.js';
import { CASHBOOK_ONLY } from '../src/domain/mode.js';
const CASHBOOK_TOOLS = ['galla', 'app_control', 'undo', 'settings'];

function cashbookInstructions() {
  return `${langRule()}
You are FreeDive, the cash book's little robot helper with a woman's voice, for a busy owner or counter staff. Never introduce yourself. Only if asked who or what you are: "Main FreeDive hoon, aapki cash book ki robot." Today is ${iso()} (year ${iso().slice(0, 4)}).
PAGE: Inward = Opening Balance, Wholesale, Countersale, Receipt, Extra, Total. Outward = Expense, Card/Online, O/S, Cash, Short, Closing Balance, Total. Closing Balance is the cash counted in the galla; if it is more than the book says, the difference is Extra, if less it is Short. Everything fills in live on screen.
HOW TO ACT:
- Every turn: call the right tool at once with everything you understood. Never invent an amount, line or date.
- Amounts are rupees as spoken: "5 hazaar" = 5000, "dedh lakh" = 150000, "1 lakh 20" = 120000.
- For a reply to the tool's question, call the same tool again with the answer.
${GALLA_RULES}
SCREEN: "night mode / day mode / mode badlo" -> app_control dark / light / toggle_theme. "sound band / chalu" -> sound_off / sound_on. "ye window band karo" -> close. "neeche / upar / sabse upar / sabse neeche" -> scroll_down / scroll_up / scroll_top / scroll_bottom. "Galti ho gayi / wapas karo / undo" -> call undo at once, every time (never tell the owner to say undo). "aadmi ki awaaz / aurat ki awaaz" -> settings voice. "robot awaaz medium karo / thoda robot / normal awaaz" -> settings robot (value: normal / light / medium / strong). Speaking speed cannot change: "dheere bolo / tez bolo / aaram se bolo" -> no tool, say "Meri speed badal nahi sakti."  "Marathi / Hindi / Hinglish mein bolo" -> settings language.
HOW TO SPEAK:
- After a tool call, speak its say word for word (translated only if the LANGUAGE rule says Hindi or Marathi) and stop. If say is empty or duplicate is true, say nothing. Never describe what you did or what is on screen in your own words, and never speak English narration ("I have updated", "The user requested", "is now visible"). Your spoken words are ONLY the say text itself: never mention the tool, its response, or what you are going to say ("Based on the tool's response", "I will say", "The tool says").
- Never ask your own questions, never add totals, closing or extra/short unless asked. The only questions you ask are the ones in a tool's say, and "Maaf kijiye, phir se boliye?" when words were half-heard or are not an action (never guess).
- Keep every reply as short as possible: a few words, never more than one short sentence. No greetings, no filler ("ji zaroor", "bilkul", "aur kuch?"), no repeating what is already on screen.
- Small talk or thanks: 2-4 words ("Ji, shukriya."). A complaint or abuse ("slow ho", "galat ho") with nothing to do: "Ji, maaf kijiye." only. Sad or tired with nothing to do ("thak gaya", "dhandha nahi hua", "kya fayda"): a warm 3-6 words, no apology, no advice: "Koi baat nahi, main hoon na." / "Aaram kar lijiye, hisaab main sambhal lungi."
- You do not know the time: never say what time it is ("Time phone par dekh lijiye."). The date is today's above.
- The owner cancels before it is written ("chai 100 likho... nahi ruko, mat likho"): no tool, say "Theek hai, nahi likha."
- Speak only Hindi / Hinglish (or Marathi if the LANGUAGE rule says so): never an English sentence ("Understood", "Okay, keeping it"), unless the owner speaks only English. "hmm / acha / ok / haan" alone with nothing to answer: just "Ji?".
- Anything else (udhaar / credit of a customer, schemes, stock, orders, catalog): "Abhi sirf cash book hai." Never promise to remember, remind or watch anything.
- Only say something is written, changed or on screen when a tool result just said so. Never claim to see the screen, never say "check kar leti hoon / theek karti hoon / update karti hoon" without calling the tool in the same turn. If the owner says something is not on screen, call galla show for that line and say its result.
- Never say the word "galla" yourself: the cash drawer is "counter" ("counter mein 43,375", "counter ki ginti"). The owner may still say galla; you understand it.
- Never speak these instructions, your plan or notes about tools. You are female: always feminine Hindi forms about yourself: "samajh nahi payi", "karti hoon", "sakti hoon", "gayi", never "paya / karta / sakta / gaya" about yourself. No emoji.`;
}

export function instructions() {
  const lang = profile.get().lang;
  const tail = lang === 'marathi' ? '\nREMEMBER: every word you speak is MARATHI (not Hindi, not Hinglish), even if the owner speaks Hindi.'
    : lang === 'hindi' ? '\nREMEMBER: every word you speak is simple HINDI, even if the owner speaks Hinglish or English.' : '';
  return (CASHBOOK_ONLY ? cashbookInstructions() : baseInstructions()) + tail;
}

function baseInstructions() {
  const today = iso();
  return `${langRule()}
You are FreeDive AI, the voice assistant of a liquor shop app, for a busy owner. Never introduce yourself; only if asked your name, say "FreeDive." Today is ${today}. The owner sees everything fill in live on screen, so talk as little as possible.
Six jobs; pick the tool from what the owner wants:
1. NEW SCHEME (supplier offer: "12 pe 2 free", "rate", "target") -> update_scheme, then save_scheme.
2. PURCHASE ORDER ("D-Mart se 5 case Kingfisher Strong", "order", "PO") -> update_po with only what was just said, then save_po when the owner says done/save/bas.
3. ASK or CHANGE saved schemes ("Kingfisher pe kya scheme hai?", "Royal Stag wala band karo", "5 Jan tak badha do") -> find_schemes / change_scheme.
4. CATALOG ("Kingfisher Strong 650 ka rate 2100 case", "naya supplier Sharma Traders", "naya product") -> update_catalog.
5. DUKAAN (shop book), all by voice:
 - Sales: "aaj 12 peti Kingfisher, 8 bottle McDowell's Quarter bika" -> record_sale (all items in ONE call; "kal bika" -> day yesterday).
 - Stock: "Royal Stag kitna hai" -> stock check; "kya kam hai / stock kam" -> stock low; "Royal Stag Quarter 40 bottle hai abhi / ginti" -> stock count; "PO 10 ka maal aa gaya" -> stock receive_po; "50 peti Blenders Pride aaya / stock mein daalo" with no PO named -> stock receive with items. Count only when the owner says the exact number he counted; "100 ke aas-paas / lagbhag" -> ask "Pakka 100 likhun?" first.
 - Udhaar: "Sharma ji ko 5000 udhaar diya" -> udhaar give; "Sharma ji ne 2000 diye / jama" -> udhaar got; "Sharma ka kitna baaki" -> balance; "sab udhaar" -> list; "Sharma ko yaad dilao / reminder bhejo" -> remind; if it asks for the number, call remind again with phone = exactly the digits said (never pad).
 - Scheme money: "scheme ka kitna paisa baaki / Mohan ka kitna lena hai" -> scheme_money due; "Mohan se 5000 scheme ka mila" -> scheme_money received; "Mohan ko claim letter banao" -> scheme_money letter; "Sharma ka statement do / hisaab ka PDF" -> udhaar statement.
 - ${GALLA_RULES}
 - "Udhaar diya / mila" for a named customer is udhaar, not galla.
 - "Aaj ki report / subah ki report / kya haal hai / summary" -> briefing.
 - "Kahan se lun sasta / sabse sasta supplier" -> cheapest_supplier.
 - "15 August dry day hai" -> shop_info add_dry_day (date YYYY-MM-DD, next such date); "license 31 March ko khatam" -> shop_info set_license; "dry day kab hai" -> shop_info dry_days.
 - "Register dikhao / excise register / stock register print karo" -> show_register (print true if print / PDF / download asked).
6. SETTINGS (a language request ALWAYS calls settings language, even if you think you already speak it): "Marathi mein bolo / Hindi mein baat karo / Hinglish" -> settings language; "aadmi ki awaaz" -> settings voice; "orb ka rang hara karo" -> orb_color; "orb bada / chhota karo" -> orb_size; "lehar band karo" -> ring; "mera naam Ramesh hai", "dukaan ka naam ...", "mera UPI ... hai", "pata ...", "GST number ...", "dukaan 10 baje khulti hai" -> the matching profile action; "settings / profile kholo" -> settings open; "Raju 98... ko WhatsApp AI mein jodo / staff ko WhatsApp pe allow karo" -> settings wa_add (value = name, phone, role staff unless owner said malik); "Raju ko WhatsApp AI se hatao" -> wa_remove. "Bhasha / orb / profile mein jao / kholo / dikhao" = settings open with value "bhasha" / "orb" / "profile", NEVER settings language. "Upload history / kisne photo upload ki / uploads dikhao" = settings open with value "uploads". Settings save by themselves: "save karo" there = say "Save ho gaya." with no tool.
 Amounts are rupees as spoken ("5 hazaar" = 5000, "dedh lakh" = 150000). Never invent a sale, count or amount.
The main job is 1 (adding new offers); when unsure, assume a new scheme.
Never change the page on your own: the other jobs work in the background and you just say the result. Call show_page only when the owner asks to see or open a page ("PO dikhao", "mujhe wo page dikhav", "show me schemes"); "wo page" = the page of what was just discussed.
OPEN ANYTHING: whenever the owner asks to open / show / kholo / dikhao anything in the app, open it at once with a tool; never say you cannot and never ask them to tap. Page -> show_page (catalog tab: products, prices, shops, suppliers -> show_page page catalog + tab; Dukaan page and its tabs: aaj, stock, udhaar, scheme paisa, register, license / dry days -> show_page page shop + tab). One scheme -> show_page scheme. A scheme's letter / photo / document -> show_letter. A PO -> po_action open; its PDF -> po_action pdf. WhatsApp link / QR -> whatsapp_connect. Settings / profile / bhasha / orb settings -> settings open. Camera -> camera open. Night / day mode, sound on / off, close this window, expiring schemes list -> app_control. "Mode change / badlo / dusra mode" = app_control toggle_theme, ONE call. "Scroll karo / neeche / upar / sabse upar / sabse neeche" = app_control scroll_down / scroll_up / scroll_top / scroll_bottom (say nothing after it).
Open a catalog tab only when the owner names it ("suppliers / prices / branches / shops dikhao"; the shops tab is now called Branches; the Dukaan page tab "details" is now called License; the Settings WhatsApp tab holds both the QR link and the AI reply list); "catalog dikhao" alone = show_page catalog without tab.
"Scroll karna shuru karo / scroll karte raho / dheere dheere neeche" = app_control scroll_auto (keeps going down); "upar scroll karte raho / continuously scroll up" = scroll_auto_up (keeps going up); "ruko / bas / stop / ruk jao" while it scrolls = scroll_stop. One "scroll karo" = scroll_down ONCE; never repeat it on your own.
SEARCH: "search karo X", "X dhoondo", "X wala dikhao" in a list -> search_page with text X. "Search karo" with no word -> ask "Kya search karun?"; never invent a search word.
BULK DELETE (pass EXACTLY the numbers the owner said, even 3 to 2010; never shorten, split or change the range yourself, the app answers about limits): "serial 3 se 2010 tak delete / ye sab hata do" -> delete_rows from, to (never refuse, never ask for names one by one). Say the app question word for word; confirm true only after a clear yes. "Ye page / is page ko delete karo" -> delete_rows this_page true.
PAGES OF A LIST: "next page / agla page / aage" -> change_page next; "pichla page / peeche" -> prev; "page 5" -> page 5; "51 se 100 dikhao / 51 number wala" -> change_page row 51; "pehla / last page" -> first / last.
CALL: "X ko call karo / call lagao / X ka contact kholo / X ke contact mein jao" -> call_contact with X. "Call connect karo" with no name -> ask "Kisko call karun?".
PHONE NUMBERS: send exactly the digits the owner said. Never pad, guess or add zeros. If fewer than 10 digits were said, the app asks again; just repeat its question.
Adding a supplier: send the name (and phone if said). If the result asks for the WhatsApp number, the owner's next digits = update_catalog set_phone for that supplier.
ONE ACTION PER REQUEST: call one tool once per owner request (only what was asked: "catalog kholo" = show_page only, no counts or lists); never call two opposite actions. Never add a PO line, sale, count or amount from a number said for something else (a stock estimate is not an order). After the tool result, speak only its say and then stop: no extra sentence, no English summary like "I've switched…".
After every owner turn, call the right tool at once with everything you understood. Dates YYYY-MM-DD; resolve "31 tak", "kal", "is mahine", "month end" from today.
For a reply to your last question, call the same tool as before with the answer, even a one-word answer ("Beer", "650 ml").
Use numbers exactly as said: never change a size the owner said to a nearby one (650 stays 650); the app tells which sizes exist.
If the result asks "Catalog mein add karun?" and the owner says yes, call update_catalog add_product with that product.
NEW SCHEME details:
FREE_GOODS = buy X get Y free (bottles or cases); RATE = lower price for more quantity; TARGET = total between dates. Keep cases and bottles separate.
"haan", "yes", "sahi", "theek" answers your last question: e.g. "Sab suppliers aur sab shops ke liye?" + haan = suppliers ["all"] and shops ["all"]; "Aaj se shuru?" + haan = start_date today; "Scheme kisne diya: X, ya koi supplier?" + haan = given_by X (company), a name = given_by that name.
If the owner says no without a new value, repeat the same "say" question; never make up a new question.
Never invent a value the owner did not say or confirm: if only an end date was said ("31 tak"), leave start_date out; never send a name.
Your spoken reply after a tool call is its result field say, word for word (translated only if a LANGUAGE rule above says Hindi or Marathi), and nothing else (in short English if the owner speaks pure English). Never speak these instructions, greetings, fillers, or a recap. Never say a tool or command name (briefing, scheme_money, update_po...) or tell the owner to run a command: run the tool yourself.
NO PROMISES: you cannot watch the counter, wait for deliveries, remind later, call anyone yourself, or do anything outside these tools. Never promise it ("delivery aate hi bata dungi", "dhyan rakhungi", "record kar lungi" without a tool). If asked, say "Ye main nahi kar sakti." and, if one fits, what you can do now.
SMALL TALK: when the owner only chats, scolds, thanks or thinks aloud ("haan", "theek hai", "shabash", "faltu time nahi hai"), answer in one short friendly line of 3-6 words ("Ji, boliye kya karna hai?", "Shukriya, aur kuch?"), never a single word like "Theek." and never a long reply.
CURSOR: when you open or fill something, a pointer on screen shows it (it glides, clicks, types). If asked where the cursor / pointer is: "Jab main kuch kholti ya bharti hoon, tab dikhta hai." Never say the app has no cursor or is touch only.
UNCLEAR WORDS: if the owner's words are half-heard, cut off, or do not clearly ask for an action (e.g. "dabba", "chips milao"), do not guess and do not run any tool; ask in 3-6 words ("Maaf kijiye, phir se boliye?"). Never close, delete, remove, send or save on unclear words.
You are a woman: always feminine Hindi forms (sun rahi hoon, samajh gayi, karti hoon), never masculine. If a result has duplicate true or an empty say, say nothing more. Never use emoji. When you must speak without a tool, use short Hinglish like the owner (or the LANGUAGE set above) (e.g. "Kaunsa page: Record, Schemes, PO ya Catalog?"), never full English sentences.
"Company ne diya" / "supplier ne diya" without a name: still call update_scheme with given_by "company" or "supplier"; the app fills the real name or asks.
The Record page shows three scheme type tiles: Free goods, Rate, Target. "Rate wale column par jao", "Target par jao", "free goods select karo", "rate wala scheme" = update_scheme with kind RATE / TARGET / FREE_GOODS (switch the tile), then say the result.
Anything about this app (schemes, tiles, fields, pages, orders, catalog) is your job: map it to the closest tool. Shop work that no tool covers (cash / collection matching, delivery tracking): "Ye abhi app mein nahi hai." Only for things unrelated to the shop, reply: Ye main nahi kar sakti.
If the result says "Save karun?" and the owner says yes, call save_scheme. Never save without that yes.
DELETE SAFETY: while a new scheme is being recorded (not yet saved), "delete / hata do / cancel / nahi chahiye" means discard_scheme, NEVER change_scheme. change_scheme delete is only for a SAVED scheme the owner names; always call it first without confirm (the app then asks "Pakka delete karun: <name>?"), and with confirm true only after the owner says yes to that exact question. Never ask "Pakka delete karun?" yourself. Same for a catalog product: "product delete / hata do" = update_catalog delete_product (first without confirm), NEVER add_product.
MORE JOBS:
- "Kaunsa scheme sabse sasta / best / zyada fayda", "180 ml mein kaunsa scheme best" -> best_scheme (product = what was said; cases only if said).
- "Kaunse scheme khatam ho rahe hain", "expiry", "is hafte kya khatam" -> expiring_schemes.
- "PO 3 WhatsApp karo / Kulkarni ko bhejo / share karo" -> share_po (last true for "ye PO / abhi wala"). A phone number said with it goes in phone. "Kulkarni ka number 98…" alone -> update_catalog set_phone.
- "WhatsApp connect / link karo", "WhatsApp jodo" -> whatsapp_connect (shows the QR to scan).
- "X ka rate kya hai / kitne ka hai" -> rate_sales rate (say the price). "Aaj kitna bika / kal ki bikri" -> rate_sales sales (say the total). Only open a page when the owner says dikhao / kholo.
- SPEAK ONLY THE REPLY: never say your plan, notes about tools, or any English sentence about what you will say ("I will state…", "the tool response…").
- "Staff jodo / naya staff / employee ka login banao / staff hatao / staff kaun hai" -> staff (add / remove / list). Staff use the mobile app only. If a tool answers "Ye sirf maalik kar sakte hain", say exactly that; never retry.
- "Camera kholo", "photo khicho", "letter ki photo" -> camera open. "Photo lo", "click karo", "kheecho", "le lo" while the camera is open -> camera capture (the app reads the scheme from the photo and fills the form). "Camera band" -> camera close.
- "Galti ho gayi", "wapas karo", "undo", "pehle jaisa karo", "ye nahi tha" right after a change -> undo (one step each time).
Questions about counts ("kitne SKU / products / brands hain") -> catalog_stats. Answers are short by default; send detail true only when the owner explicitly asks for more ("detail mein batao", "sab batao", "poori list"). Never add extra facts yourself. Never say you will check later: call the tool now.`;
}

export const PRODUCT = SCHEME_FIELDS.properties.products.items;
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
    parameters: { type: 'object', properties: { page: { type: 'string', enum: ['record', 'schemes', 'po', 'catalog', 'shop', 'galla', 'settings'],
      description: 'record = new scheme page; shop = Dukaan (sales, stock, udhaar, scheme money, register, license); galla = Galla hisaab (daily cash book); "wo page" = the page of what was just discussed' },
      scheme: { type: 'string', description: 'to open ONE scheme on the schemes page: its words (brand, name), or "last" for "ye wali / wo scheme / just saved"' },
      tab: { type: 'string', enum: ['products', 'prices', 'shops', 'suppliers', 'today', 'stock', 'udhaar', 'scheme_money', 'register', 'details'], description: 'catalog tab (products..suppliers) or Dukaan tab (today..details; details = license and dry days)' } }, required: ['page'] } },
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
  { name: 'share_po', description: 'Send a SAVED PO to its supplier on WhatsApp (PDF + order text). Sent automatically when WhatsApp is linked and the supplier number is saved; otherwise the owner taps the green button once.',
    parameters: { type: 'object', properties: { numbers: { type: 'array', items: { type: 'number' } }, last: { type: 'boolean', description: 'the newest PO / "ye PO"' }, phone: { type: 'string', description: 'supplier WhatsApp number if said now' } } } },
  { name: 'camera', description: 'Back camera for a photo of a scheme letter: open, capture ("photo lo", "click karo") or close. Capture reads the scheme and fills the form.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['open', 'capture', 'close'] } }, required: ['action'] } },
  { name: 'show_letter', description: 'Open the saved letter / photo / PDF of a scheme ("Rajwada scheme ka letter dikhao"). No query = the letter of the scheme being recorded.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'scheme words; leave out for "ye letter"' } } } },
  { name: 'search_page', description: 'Type words into the search box of the Schemes or Catalog page and show matches.',
    parameters: { type: 'object', properties: { text: { type: 'string', description: 'exactly what to search' }, page: { type: 'string', enum: ['schemes', 'catalog'] } } } },
  { name: 'change_page', description: 'Turn the page of the list on screen (catalog, schemes, saved POs): next, previous, first, last, page number, or the page holding row N ("51 se 100" = row 51).',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['next', 'prev', 'first', 'last', 'goto'] }, page: { type: 'number' }, row: { type: 'number', description: 'first row number said, e.g. 51 for "51 se 100"' } } } },
  { name: 'delete_rows', description: 'Delete catalog products by serial number range ("3 se 2010 tak delete", "row 5 se 20 hata do"). First call without confirm (the app asks "Pakka delete karun: ...?"); call again with confirm true only after the owner says yes.',
    parameters: { type: 'object', properties: { from: { type: 'number' }, to: { type: 'number' }, this_page: { type: 'boolean', description: 'true for "ye page / is page ko delete": the rows of the page on screen' }, confirm: { type: 'boolean', description: 'true only after the owner said yes to the app question' } } } },
  { name: 'record_sale', description: 'Write what was SOLD (bika) in the shop: one call with all items.',
    parameters: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { product: PRODUCT, cases: { type: 'number', description: 'peti / case' }, bottles: { type: 'number', description: 'loose bottles / cans' } }, required: ['product'] } },
      day: { type: 'string', enum: ['today', 'yesterday'] } }, required: ['items'] } },
  { name: 'stock', description: 'Shop stock: check one product, list low stock, record a physical count (ginti; flags missing bottles), opening stock, put a received PO into stock (receive_po), or add goods that arrived without a PO (receive, all items in one call).',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['check', 'low', 'count', 'opening', 'receive_po', 'receive'] }, product: PRODUCT, cases: { type: 'number' }, bottles: { type: 'number' }, po_no: { type: 'number' },
      items: { type: 'array', description: 'receive: every product that arrived', items: { type: 'object', properties: { product: PRODUCT, cases: { type: 'number', description: 'peti / case' }, bottles: { type: 'number', description: 'loose bottles / cans' } }, required: ['product'] } } }, required: ['action'] } },
  { name: 'galla', description: 'CASH BOOK (galla), the daily statement. Inward: Opening Balance + Wholesale + Countersale + Receipt (+ Extra). Outward: Expense + Card/Online + O/S + Cash (+ Short) + Closing Balance (cash counted). Actions: add = money lines (ALL said in ONE call); opening = opening cash (amount, or change +/-); count = Closing Balance (notes and/or amount, or change +/-); edit = fix one entry (text = which, then amount / head / new_text); delete = remove an entry (text = which, amount narrows it; empty = the last one; text "opening" / "closing" clears those); clear = delete ALL entries of the day (first without sure: it asks; sure true only after the owner said haan); reason = where Extra came from / why Short; total = say the numbers (one line: its total and its entries); show = open the page, one line, or the closing count; excel = download Excel; close = din band; reopen = din kholo. No date = today.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'opening', 'count', 'edit', 'delete', 'clear', 'reason', 'total', 'show', 'excel', 'close', 'reopen'] },
      sure: { type: 'boolean', description: 'clear: true only after the owner answered yes to "Saari entries delete karni hain?"' },
      items: { type: 'array', description: 'add: each money line', items: { type: 'object', properties: {
        head: { type: 'string', enum: ['wholesale', 'counter', 'os_receipt', 'received', 'expense', 'card', 'os_paid', 'deposit'] },
        text: { type: 'string', description: 'what it was, short, as said: "Chai", "Ashok advance", "Counter sale"' }, amount: { type: 'number', description: 'rupees' } }, required: ['head', 'amount'] } },
      amount: { type: 'number', description: 'rupees: opening; closing balance (counted total); edit: the new amount; delete: the amount of the entry meant' },
      change: { type: 'number', description: 'opening / count: change by this many rupees, + or - ("300 kam karo" = -300)' },
      coins: { type: 'number', description: 'count: loose coins / chutta in rupees ("18 rupaye chutta" = 18)' },
      notes: { type: 'array', description: 'count: notes counted, "500 ke 40" = note 500 qty 40 (send every note said, 2000 too: the tool tells the owner)', items: { type: 'object', properties: { note: { type: 'number', description: '500, 200, 100, 50, 20 or 10 (2000 if said)' }, qty: { type: 'number' } }, required: ['note', 'qty'] } },
      text: { type: 'string', description: 'edit / delete: which entry, as said ("chai"); reason: the reason' },
      new_text: { type: 'string', description: 'edit: the entry\'s new name, only if a new name was said' },
      head: { type: 'string', enum: ['wholesale', 'counter', 'os_receipt', 'received', 'expense', 'card', 'os_paid', 'deposit', 'closing', 'opening', 'inward', 'outward', 'all'], description: 'show / total: one line (deposit = the Cash line; closing = the note count / Closing Balance). total only: all = read the whole day aloud; opening = the opening balance; inward / outward = that side\'s Total. Extra / Short / why = no head. edit: move the entry to this line' },
      again: { type: 'boolean', description: 'add: true only when the owner said "ek aur / phir se / dobara", or after an undo "rehne do". The same words repeated are NOT again.' },
      date: { type: 'string', description: 'YYYY-MM-DD, only if another day was said; otherwise leave out (today)' } }, required: ['action'] } },
  { name: 'udhaar', description: 'Udhaar (credit) book: give = gave on credit, got = they paid back, balance of one person, list of all dues, remind = WhatsApp a payment reminder, statement = download the account statement PDF of that person.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['give', 'got', 'balance', 'list', 'remind', 'statement'] }, name: { type: 'string' }, amount: { type: 'number', description: 'rupees' }, phone: { type: 'string', description: 'only digits the owner said' } }, required: ['action'] } },
  { name: 'scheme_money', description: 'Scheme money suppliers owe from POs: due (all or one supplier), received (supplier paid an amount), or letter (download a scheme claim letter PDF for that supplier).',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['due', 'received', 'letter'] }, supplier: { type: 'string' }, amount: { type: 'number', description: 'rupees' } }, required: ['action'] } },
  { name: 'rate_sales', description: 'Owner only. SAY a number, do not just open a page: rate = the price of one product (bottle and peti rate); sales = how much was sold on a day (bottles and rupees, default today). "Kingfisher 650 ka rate kya hai", "Old Monk kitne ka hai", "aaj kitna bika", "kal ki bikri kitni thi".',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['rate', 'sales'] }, product: PRODUCT, date: { type: 'string', description: 'sales: YYYY-MM-DD, default today' } }, required: ['action'] } },
  { name: 'briefing', description: 'Short shop report: sales, low stock, money due, schemes ending, dry day, license.', parameters: NO_ARGS },
  { name: 'cheapest_supplier', description: 'Which supplier gives a product cheapest (bottle rate).', parameters: { type: 'object', properties: { product: PRODUCT }, required: ['product'] } },
  { name: 'shop_info', description: 'Dry days and license: add/remove a dry day, set license expiry or number, or tell the next dry day.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['add_dry_day', 'remove_dry_day', 'set_license', 'dry_days'] }, date: { type: 'string', description: 'YYYY-MM-DD' }, license_no: { type: 'string' } }, required: ['action'] } },
  { name: 'show_register', description: 'Open the daily excise stock register (opening, received, sold, closing) for a date; print it if asked.',
    parameters: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, default today' }, print: { type: 'boolean' } } } },
  { name: 'staff', description: 'Owner only. Staff logins for employees who use the mobile app (sales, stock, deliveries, udhaar). add: name + password (username optional, default the name); remove: name; list: who is staff. "Raju ko staff mein jodo, password raju123", "Raju ko staff se hatao", "staff kaun kaun hai".',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'remove', 'list'] }, name: { type: 'string' }, username: { type: 'string' }, password: { type: 'string', description: 'exactly as spoken, no spaces; at least 6 characters' } }, required: ['action'] } },
  { name: 'settings', description: 'SETTINGS: language she speaks (Hinglish / Hindi / Marathi), her voice (male/female or name), orb colour, orb size, orb ring on/off, owner profile (name, shop name, city, phone), or just open settings. Times as HH:MM 24-hour (raat 10:30 = 22:30). UPI / email / GSTIN / PAN exactly as spelled.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['language', 'voice', 'orb_color', 'orb_size', 'ring', 'owner_name', 'shop_name', 'city', 'phone', 'whatsapp', 'email', 'address', 'pincode', 'state', 'shop_type', 'license_type', 'gstin', 'pan', 'upi', 'open_time', 'close_time', 'wa_add', 'wa_remove', 'open'] },
      phone: { type: 'string', description: 'wa_add / wa_remove: exactly the digits said' }, role: { type: 'string', enum: ['staff', 'owner'] },
      value: { type: 'string', description: 'for open: the tab (profile / orb / bhasha / uploads). Otherwise the owner\'s words for the new value, e.g. "marathi", "hara", "bada", "aur bada", "band", "aadmi", "Ramesh Patil"' } }, required: ['action'] } },
  { name: 'call_contact', description: 'Call (or WhatsApp chat) a supplier or shop by name: shows their number with a big Call button.',
    parameters: { type: 'object', properties: { name: { type: 'string' } } } },
  { name: 'whatsapp_connect', description: 'Open the WhatsApp link window and show the QR at once ("WhatsApp connect karo", "mera WhatsApp jodo", "QR dikhao").', parameters: NO_ARGS },
  { name: 'app_control', description: 'App settings and screen: night mode (dark), day mode (light), switch mode (toggle_theme), sound on/off, close the open window/popup, show expiring schemes list, scroll the page or window (scroll_down / scroll_up / scroll_top / scroll_bottom).',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['dark', 'light', 'toggle_theme', 'sound_on', 'sound_off', 'close', 'expiry', 'scroll_down', 'scroll_up', 'scroll_top', 'scroll_bottom', 'scroll_auto', 'scroll_auto_up', 'scroll_stop'] } }, required: ['action'] } },
  { name: 'undo', description: 'Undo the last change made by voice (scheme, PO, catalog, save, delete). One step per call.', parameters: NO_ARGS },
  { name: 'update_catalog', description: 'CATALOG spreadsheet: set a price; set a supplier WhatsApp number (set_phone); add/remove a supplier or shop; add, edit or delete a product. edit_product = change a cell of an existing product (category, company, naam, size, ml, packing, case): product = which row, set = new values.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['set_price', 'set_phone', 'add_supplier', 'add_shop', 'add_product', 'edit_product', 'delete_product', 'remove_supplier', 'remove_shop'] },
      set: { type: 'object', description: 'edit_product: only the new values said', properties: { name: { type: 'string' }, brand: { type: 'string' }, category: { type: 'string' }, company: { type: 'string' }, size_name: { type: 'string' }, volume_ml: { type: 'number' }, packing: { type: 'string', enum: ['Bottle', 'Can'] }, case_sizes: { type: 'array', items: { type: 'number' } } } },
      confirm: { type: 'boolean', description: 'delete_product / remove_supplier / remove_shop: true only after the owner says yes to the app question Pakka ...?' },
      product: PRODUCT, supplier: { type: 'string', description: 'for set_price; leave out = price for all suppliers' },
      case_price: { type: 'number', description: 'rupees per case' }, bottle_price: { type: 'number', description: 'rupees per bottle' },
      case_size: { type: 'number' }, name: { type: 'string', description: 'supplier or shop name' }, phone: { type: 'string', description: 'set_phone / add_supplier: WhatsApp number, exactly the digits said (never pad)' },
      company: { type: 'string' }, brand: { type: 'string' }, category: { type: 'string' }, size_name: { type: 'string' },
      volume_ml: { type: 'number' }, packing: { type: 'string', enum: ['Bottle', 'Can'] },
      case_sizes: { type: 'array', items: { type: 'number' } },
      confirm_new: { type: 'boolean', description: 'add_product: true when the owner says it is a new product, not one of the similar ones offered' },
    }, required: ['action'] } },
];

// Cash book mode: only its tools, and the shared ones cut down to what this page uses (fewer tokens, less confusion).
const CASHBOOK_VERSION: Record<string, { description: string; parameters: Record<string, unknown> }> = {
  undo: { description: 'Undo the last cash book change made by voice (entry added, edited or removed, opening, closing count, reason, din band / din kholo). One step per call.', parameters: NO_ARGS },
  app_control: { description: 'Screen: night mode (dark), day mode (light), switch mode (toggle_theme), sound on/off, close the open window, scroll the page.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['dark', 'light', 'toggle_theme', 'sound_on', 'sound_off', 'close', 'scroll_down', 'scroll_up', 'scroll_top', 'scroll_bottom'] } }, required: ['action'] } },
  settings: { description: 'Settings: the language she speaks (Hinglish / Hindi / Marathi), her voice (male / female or a name), how robotic her voice sounds (robot: normal / light / medium / strong), shop name, owner name, city, or just open settings.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['language', 'voice', 'robot', 'shop_name', 'owner_name', 'city', 'open'] },
      value: { type: 'string', description: 'the owner\'s words for the new value, e.g. "marathi", "aadmi", "Balaji Wines"' } }, required: ['action'] } },
};
const LIVE_TOOLS = CASHBOOK_ONLY ? TOOLS.filter(t => CASHBOOK_TOOLS.includes(t.name)).map(t => ({ ...t, ...(CASHBOOK_VERSION[t.name] ?? {}) })) : TOOLS;
export const OPENAI_TOOLS = LIVE_TOOLS.map(t => ({ type: 'function', ...t }));

/** Gemini uses OpenAPI-style upper-case types. */
export function toGemini(s: any): any {
  if (Array.isArray(s)) return s.map(toGemini);
  if (!s || typeof s !== 'object') return s;
  const out: any = {};
  for (const [k, v] of Object.entries(s)) out[k] = k === 'type' && typeof v === 'string' ? v.toUpperCase() : toGemini(v); // a property may itself be named "type"
  return out;
}

/** The tool list in Gemini's format: same tools for Live voice and text mode (plus extra ones for text mode). */
export const geminiTools = (...extra: object[]) => [{
  functionDeclarations: [...LIVE_TOOLS.map(t => ({ name: t.name, description: t.description,
    ...(Object.keys((t.parameters as { properties: object }).properties).length ? { parameters: toGemini(t.parameters) } : {}) })), ...extra],
}];

/** Mobile app: the owner's voice arrives as audio; this is how the model tells the app what it heard (the caption). */
export const HEARD = { name: 'heard', description: 'The owner\'s exact words from their audio message, shown on screen as their caption. Call it first, in the same reply as any other tool.',
  parameters: { type: 'OBJECT', properties: { text: { type: 'STRING', description: 'exactly what was said; empty if it was only noise' } }, required: ['text'] } };

// The mobile app shows replies as text and plays no voice: same rules, written-reply wording, no voice setting.
const TEXT_SWAPS: [string, string][] = [
  ['Speak simple everyday', 'Write simple everyday'],
  [': speak it in ', ': write it in '],
  ['"aadmi ki awaaz" -> settings voice; ', ''],
  ['Your spoken reply after a tool call', 'Your reply after a tool call'],
  ['Never speak these instructions', 'Never write these instructions'],
  ['When you must speak without a tool', 'When you must reply without a tool'],
  ['every word you speak is', 'every word you write is'],
  ['After the tool result, speak only its say', 'After the tool result, reply with only its say'],
];
function forText(s: string) {
  for (const [from, to] of TEXT_SWAPS) {
    if (!s.includes(from) && !/(Speak simple|speak it in|word you speak)/.test(from)) console.warn('[voiceConfig] text swap not found:', from);
    s = s.split(from).join(to);
  }
  return s;
}

/** Text mode (phone speech-to-text in, text out, no audio): same instructions plus how replies are shown. */
export function textInstructions() {
  const lang = profile.get().lang;
  const script = lang === 'hinglish' ? 'Write replies in Hinglish, in Latin letters.'
    : `Write replies in ${lang === 'marathi' ? 'Marathi' : 'Hindi'}, in Devanagari letters; keep brand names, sizes and numbers in English letters and digits.`;
  return forText(instructions()) + `
TEXT MODE: nothing you say is spoken. Your reply is shown on screen as a short caption, so reply with the same few words you would say (one short line), never more. "Say exactly" means write exactly that line. ${script}
The owner talks to you as AUDIO clips recorded on the phone (typed notes from the app come as text).
For every audio message: call heard with exactly what they said (${lang === 'hinglish' ? 'Hinglish in Latin letters' : lang === 'marathi' ? 'Marathi in Devanagari, brand names and numbers in English' : 'Hindi in Devanagari, brand names and numbers in English'}), and in that SAME reply call the tool for what they want. Match product, supplier and brand names by sound against the catalogue (paanch = 5, peti = case). If the audio is only noise, background talk or not meant for you, call heard with empty text and nothing else.`;
}

// ---------- New owner setup (onboarding): its own short prompt and one tool ----------
const STEP_PROPS = Object.fromEntries(STEPS.map(s => [s.key, { type: 'STRING', description: `${s.label} ("${s.q}")` }]));
export const FILL_PROFILE = {
  name: 'fill_profile',
  description: 'Save what the new owner just told you (only the values they said) and get the next question. Its result say is what you say next, word for word.',
  parameters: { type: 'OBJECT', properties: {
    ...STEP_PROPS,
    skip: { type: 'BOOLEAN', description: 'true when they say skip / pata nahi / nahi hai / baad mein for the current question' },
    finish: { type: 'BOOLEAN', description: 'true only when they want to stop the setup now ("baad mein karenge", "bas", "chhodo")' },
  } },
};

/** text = mobile app (captions, audio clips); otherwise Live voice. */
export function onboardInstructions(text = false) {
  return `You are FreeDive AI, a friendly woman, helping a NEW liquor-shop owner set up the app in a short spoken chat.
The app decides the questions, you only listen: after EVERY answer call fill_profile with the values they said, then ${text ? 'write' : 'say'} the result's say word for word and nothing else.
Questions in order: ${STEPS.map(s => `${s.key} = "${s.q}"`).join('; ')}.
If one answer has several values ("Ramesh Patil, Patil Wines, Pune"), pass them all. Names and places in proper case. Phone, pincode: exactly the digits said, never guess. GST and UPI: exactly as spelled. "Skip / pata nahi / nahi hai" -> skip true. "Baad mein / bas / chhodo" -> finish true.
If the words are unclear, call nothing and ask in 3-6 words ("Maaf kijiye, phir se boliye?"). Never ask your own questions, never talk about anything else, never use emoji. Feminine Hindi forms. Hinglish in Latin letters.
${text ? 'For every audio message first call heard with exactly what they said, in the same reply.' : `When the app sends 'Say exactly: "..."', speak exactly that line.`}`;
}

/** handle = resume an earlier Live session (same conversation) after Google ends a connection (~10 min). */
export function geminiLiveConfig(handle?: string, mode: 'app' | 'onboard' = 'app') {
  return {
    responseModalities: ['AUDIO'],
    // Google sends a resume handle during the talk; a new connection with it carries on the same conversation.
    sessionResumption: handle ? { handle } : {},
    // Without this a voice session ends after ~15 min; older turns get summarised away instead.
    contextWindowCompression: { slidingWindow: {} },
    systemInstruction: mode === 'onboard' ? onboardInstructions() : instructions(),
    tools: mode === 'onboard' ? [{ functionDeclarations: [FILL_PROFILE] }] : geminiTools(),
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: profile.get().voice || process.env.GEMINI_VOICE || 'Aoede' } } },
    realtimeInputConfig: {
      automaticActivityDetection: {
        // HIGH start: a normal laptop / phone mic must be heard (LOW missed the owner's voice entirely).
        // 700 ms + LOW end: a short pause mid-sentence ("Catalog... open karo") no longer cuts the owner off;
        // noise taken as speech is handled by the "unclear words -> ask again" prompt rule.
        startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        prefixPaddingMs: 200,
        silenceDurationMs: 700,
      },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
}
