// supabase/functions/chat-ai/gemini.ts
//
// Asks Google's Gemini for the support chat's answer. Models are tried in
// order: the main model first, then the fallbacks. Google can refuse one
// model for hours ("This model is currently experiencing high demand", HTTP
// 503: the chat could not answer from 01:20 UTC on 2026-12-03), while other
// models keep answering, so a refusal, an error, a timeout or an empty answer
// moves on to the next model.
//
// No Supabase access here, so the tests in tests/deno/chat_ai_gemini.test.ts
// can run it with a stubbed fetch.

export const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';

/**
 * Stable models outside the main model's tier, tried in this order when the
 * main model fails. GEMINI_FALLBACK_MODELS replaces the list ("none" turns
 * fallbacks off).
 */
export const DEFAULT_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

/** The longest wait for one model. A normal answer took 17 s on 2026-12-03. */
export const MODEL_TIMEOUT_MS = 25_000;

/** The longest wait for all models together. */
export const TOTAL_BUDGET_MS = 50_000;

const MODEL_NAME = /^[a-z0-9][a-z0-9.-]{0,63}$/;

export interface ChatTurn {
  role: string;
  content: string;
}

export interface GeminiReply {
  response: string;
  tokensUsed: number;
  /** The model that answered, stored with the message. */
  model: string;
}

export interface GeminiOptions {
  apiKey: string;
  models: string[];
  systemPrompt: string;
  messages: ChatTurn[];
  timeoutMs?: number;
  budgetMs?: number;
  fetchFn?: typeof fetch;
  now?: () => number;
}

/**
 * The models to try: the main model (GEMINI_MODEL), then the fallbacks
 * (GEMINI_FALLBACK_MODELS, comma-separated), without repeats. A name that is
 * not a plain model id is skipped, since it becomes part of the request URL.
 */
export function geminiModels(primary?: string, fallbacks?: string): string[] {
  const fallbackList =
    fallbacks === undefined
      ? DEFAULT_FALLBACK_MODELS
      : fallbacks.trim().toLowerCase() === 'none'
      ? []
      : fallbacks.split(',');
  const models: string[] = [];
  for (const raw of [primary?.trim() || DEFAULT_GEMINI_MODEL, ...fallbackList]) {
    const name = raw.trim();
    if (!name) continue;
    if (!MODEL_NAME.test(name)) {
      console.error('Gemini: skipping a model name that is not a plain model id', {
        name: name.slice(0, 64),
      });
      continue;
    }
    if (!models.includes(name)) models.push(name);
  }
  return models;
}

type Attempt =
  | { ok: true; response: string; tokensUsed: number }
  | { ok: false; reason: string; status?: number; body?: string; final?: boolean };

/**
 * Returns the first model's answer, or null when no model answered. Each
 * failure is logged with the model and Google's reason; an answer from a
 * fallback is logged too, so the function log shows when the main model is
 * down.
 */
export async function callGemini(options: GeminiOptions): Promise<GeminiReply | null> {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? MODEL_TIMEOUT_MS;
  const deadline = now() + (options.budgetMs ?? TOTAL_BUDGET_MS);

  const body = JSON.stringify({
    system_instruction: { parts: [{ text: options.systemPrompt }] },
    contents: options.messages
      .filter(m => m.role !== 'system')
      .map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
    // Support answers should be factual: low temperature, room for a short list.
    generationConfig: { temperature: 0.4, maxOutputTokens: 800 },
  });

  const failed: string[] = [];
  for (const model of options.models) {
    const remaining = deadline - now();
    if (remaining <= 0) {
      console.error('Gemini: no time left to try the remaining models', { model, failed });
      return null;
    }

    const attempt = await askModel(
      fetchFn,
      options.apiKey,
      model,
      body,
      Math.min(timeoutMs, remaining),
    );
    if (attempt.ok) {
      if (failed.length > 0) {
        console.warn('Gemini: answered by a fallback model', { model, failed });
      }
      return { response: attempt.response, tokensUsed: attempt.tokensUsed, model };
    }

    console.error('Gemini API error:', {
      model,
      reason: attempt.reason,
      status: attempt.status,
      body: attempt.body,
    });
    failed.push(`${model}: ${attempt.status ?? attempt.reason}`);
    if (attempt.final) return null;
  }
  return null;
}

async function askModel(
  fetchFn: typeof fetch,
  apiKey: string,
  model: string,
  body: string,
  timeoutMs: number,
): Promise<Attempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let status: number;
  let raw: string;
  try {
    const res = await fetchFn(`${GEMINI_API_URL}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body,
      signal: controller.signal,
    });
    status = res.status;
    raw = await res.text();
  } catch (err) {
    return controller.signal.aborted
      ? { ok: false, reason: `no answer within ${timeoutMs} ms` }
      : { ok: false, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }

  if (status < 200 || status > 299) {
    return { ok: false, reason: 'error status', status, body: raw.slice(0, 500) };
  }

  let data: {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    promptFeedback?: { blockReason?: string };
    usageMetadata?: { totalTokenCount?: number };
  };
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'answer is not JSON', status, body: raw.slice(0, 200) };
  }

  // Google refused the conversation itself; every model applies the same
  // safety policy, so asking the next one would only repeat the refusal.
  if (data.promptFeedback?.blockReason) {
    return {
      ok: false,
      reason: `prompt blocked: ${data.promptFeedback.blockReason}`,
      status,
      final: true,
    };
  }

  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter(part => !part.thought && typeof part.text === 'string')
    .map(part => part.text)
    .join('')
    .trim();
  if (!text) {
    return { ok: false, reason: 'no text in the answer', status, body: raw.slice(0, 500) };
  }
  return { ok: true, response: text, tokensUsed: data.usageMetadata?.totalTokenCount ?? 0 };
}
