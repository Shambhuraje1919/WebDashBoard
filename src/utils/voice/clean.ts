/**
 * Her spoken text as a caption: drop tags (<noise>, <think>…</think>) and stray scripts the model sometimes mixes in,
 * keep Latin (Hinglish / English) and Devanagari (Hindi / Marathi), numbers, punctuation and ₹.
 */
export const clean = (t: string) => t.replace(/<(\w+)>[\s\S]*?<\/\1>|<\/?\w+>/g, '').replace(/[^\p{Script=Latin}\p{Script=Devanagari}\p{M}\p{N}\p{P}\p{Zs}₹]/gu, '').replace(/\s+/g, ' ').trim();
