/**
 * Her spoken text as a caption: drop tags (<noise>, <think>…</think>) and stray scripts the model sometimes mixes in,
 * keep Latin (Hinglish / English) and Devanagari (Hindi / Marathi), numbers, punctuation and ₹.
 */
// Her own planning said aloud ("I will state the exact wording from the tool's response…"): never a caption.
const META = /\b(I will|I'll|I am going to|I need to|I should|Let me|the tool'?s? (response|result|output)|exact wording|conversational filler)\b/i;
const HINGLISH = /\b(hai|hain|hoon|karti|karta|kar|ka|ki|ke|ko|nahi|aap|main|ji|abhi|raha|rahi)\b/i; // a Hinglish sentence is a real reply
const dropMeta = (t: string) => t.split(/(?<=[.!?।])\s*/).filter(s => !(META.test(s) && /^[\x00-\x7F]*$/.test(s) && !HINGLISH.test(s))).join(' ');

export const clean = (t: string) => dropMeta(t).replace(/<(\w+)>[\s\S]*?<\/\1>|<\/?\w+>/g, '').replace(/[^\p{Script=Latin}\p{Script=Devanagari}\p{M}\p{N}\p{P}\p{Zs}₹]/gu, '').replace(/\s+/g, ' ').trim();
