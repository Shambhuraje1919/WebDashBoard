// Mints short-lived, single-use voice tokens. The browser then talks to the provider directly.
import { GoogleGenAI } from '@google/genai';
import { instructions, OPENAI_TOOLS, geminiLiveConfig } from './voiceConfig.js';

export type Provider = 'openai' | 'gemini';

export function availableProviders(): Provider[] {
  const p: Provider[] = [];
  if (process.env.OPENAI_API_KEY) p.push('openai');
  if (process.env.GEMINI_API_KEY) p.push('gemini');
  return p;
}

export async function openaiSession() {
  const model = process.env.REALTIME_MODEL || 'gpt-realtime';
  const r = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expires_after: { anchor: 'created_at', seconds: 600 },
      session: {
        type: 'realtime',
        model,
        instructions: instructions(),
        tools: OPENAI_TOOLS,
        tool_choice: 'auto',
        audio: {
          input: {
            turn_detection: { type: 'semantic_vad', eagerness: 'high', interrupt_response: true, create_response: true },
            transcription: { model: 'gpt-4o-mini-transcribe' },
            noise_reduction: { type: 'near_field' },
          },
          output: { voice: process.env.REALTIME_VOICE || 'marin' },
        },
      },
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || 'OpenAI session failed');
  return { provider: 'openai' as const, token: data.value as string, model };
}

let genai: GoogleGenAI | null = null;

export async function geminiSession(handle?: string, mode: 'app' | 'onboard' = 'app') {
  genai ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const model = process.env.GEMINI_LIVE_MODEL || 'gemini-4-live';
  const config = geminiLiveConfig(handle, mode);
  const now = Date.now();
  const token = await genai.authTokens.create({
    config: {
      uses: 1,
      expireTime: new Date(now + 30 * 60_000).toISOString(), // max session length
      newSessionExpireTime: new Date(now + 10 * 60_000).toISOString(), // prefetched token stays valid 10 min
      liveConnectConstraints: { model, config: config as any }, // token only works with our prompt/tools
      httpOptions: { apiVersion: 'v1alpha' },
    },
  });
  if (!token.name) throw new Error('Gemini token failed');
  return { provider: 'gemini' as const, token: token.name, model, config };
}

export async function createSession(want?: string, resume?: string, mode: 'app' | 'onboard' = 'app') {
  const avail = availableProviders();
  if (!avail.length) throw new Error('No voice key: set OPENAI_API_KEY or GEMINI_API_KEY in .env');
  // Onboarding has its own prompt and tool, built for Gemini Live only.
  const order: Provider[] = mode === 'onboard' ? ['gemini'] : want === 'gemini' || want === 'openai' ? [want] : avail;
  let last: Error | null = null;
  for (const p of order) {
    if (!avail.includes(p)) { last = new Error(`${p} key not set`); continue; }
    try {
      return p === 'openai' ? await openaiSession() : await geminiSession(resume, mode);
    } catch (e) {
      last = e as Error;
      console.warn(`[voice] ${p} session failed:`, last.message);
    }
  }
  throw last!;
}
