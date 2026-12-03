/**
 * The support chat asks Google's Gemini for every answer. From 01:20 UTC on
 * 2026-12-03 Google refused gemini-3.6-flash with HTTP 503 ("This model is
 * currently experiencing high demand") for hours, and the chat answered
 * every customer with an error. chat-ai now tries fallback models when the
 * main model refuses, fails, times out or answers with nothing.
 *
 * Gemini is replaced by a stubbed fetch: no network, no API key.
 *
 * Run: npm run test:deno
 */

import {
  callGemini,
  DEFAULT_FALLBACK_MODELS,
  DEFAULT_GEMINI_MODEL,
  GEMINI_API_URL,
  geminiModels,
  type GeminiOptions,
} from '../../supabase/functions/chat-ai/gemini.ts';

const MAIN = DEFAULT_GEMINI_MODEL;
const [FIRST_FALLBACK, SECOND_FALLBACK] = DEFAULT_FALLBACK_MODELS;
const ALL_MODELS = [MAIN, ...DEFAULT_FALLBACK_MODELS];

function assertEquals(actual: unknown, expected: unknown, what: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}

function answer(text: string, tokens = 42): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }], role: 'model' } }],
      usageMetadata: { totalTokenCount: tokens },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

/** Google's answer during the 2026-12-03 outage. */
function highDemand(): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 503,
        message:
          'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
        status: 'UNAVAILABLE',
      },
    }),
    { status: 503, headers: { 'content-type': 'application/json' } },
  );
}

/** Waits until the caller's timeout aborts the request, like a hung connection. */
function hang(init: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () =>
      reject(new DOMException('The signal has been aborted', 'AbortError')),
    );
  });
}

type Handler = (init: RequestInit) => Response | Promise<Response>;

/** A fetch that answers per model and records which models were asked, in order. */
function stubGemini(byModel: Record<string, Handler>) {
  const asked: string[] = [];
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const prefix = `${GEMINI_API_URL}/models/`;
    if (!url.startsWith(prefix) || !url.endsWith(':generateContent')) {
      throw new Error(`unexpected URL ${url}`);
    }
    const model = url.slice(prefix.length, -':generateContent'.length);
    asked.push(model);
    requests.push({ url, init: init ?? {} });
    const handler = byModel[model];
    if (!handler) throw new Error(`no stub for model ${model}`);
    return await handler(init ?? {});
  }) as typeof fetch;
  return { fetchFn, asked, requests };
}

/** Collects console.error / console.warn output, which ends up in the function log. */
async function withLog<T>(run: () => Promise<T>): Promise<{ result: T; log: string }> {
  const lines: string[] = [];
  const { error, warn } = console;
  const record = (...args: unknown[]) =>
    lines.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  console.error = record;
  console.warn = record;
  try {
    return { result: await run(), log: lines.join('\n') };
  } finally {
    console.error = error;
    console.warn = warn;
  }
}

function options(fetchFn: typeof fetch, extra: Partial<GeminiOptions> = {}): GeminiOptions {
  return {
    apiKey: 'test-key',
    models: ALL_MODELS,
    systemPrompt: 'You are the store assistant.',
    messages: [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello! How can I help?' },
      { role: 'user', content: 'Where is my order?' },
    ],
    fetchFn,
    ...extra,
  };
}

Deno.test('chat-ai asks gemini-3.6-flash first, then two fallback models', () => {
  assertEquals(MAIN, 'gemini-3.6-flash', 'main model');
  assertEquals(geminiModels(undefined, undefined), ALL_MODELS, 'models with no settings');
  if (DEFAULT_FALLBACK_MODELS.length < 2) throw new Error('expected two fallback models');
  if (DEFAULT_FALLBACK_MODELS.includes(MAIN)) {
    throw new Error('a fallback must be a different model from the main one');
  }
});

Deno.test('GEMINI_MODEL and GEMINI_FALLBACK_MODELS change the models, without repeats', () => {
  assertEquals(
    geminiModels(
      ' gemini-3.8-flash ',
      'gemini-3.5-flash-lite, ,gemini-3.8-flash,gemini-3.1-flash-lite,gemini-3.5-flash-lite',
    ),
    ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    'custom models',
  );
  assertEquals(geminiModels('', undefined), ALL_MODELS, 'empty GEMINI_MODEL');
  assertEquals(geminiModels(undefined, 'none'), [MAIN], 'fallbacks turned off');
  assertEquals(geminiModels(undefined, ' NONE '), [MAIN], 'fallbacks turned off, any case');
});

Deno.test('a model name that is not a plain model id never reaches the request URL', async () => {
  const { result: models, log } = await withLog(() =>
    Promise.resolve(geminiModels('../files/x?key=1', 'gemini-3.5-flash-lite,Gemini 3,a/b')),
  );
  assertEquals(models, ['gemini-3.5-flash-lite'], 'models kept');
  if (!log.includes('not a plain model id')) throw new Error(`expected a log line, got: ${log}`);
});

Deno.test('the main model answers when it is up, and only it is asked', async () => {
  const gemini = stubGemini({ [MAIN]: () => answer('Your order ships tomorrow.', 57) });
  const reply = await callGemini(options(gemini.fetchFn));

  assertEquals(
    reply,
    { response: 'Your order ships tomorrow.', tokensUsed: 57, model: MAIN },
    'reply',
  );
  assertEquals(gemini.asked, [MAIN], 'models asked');

  const { init } = gemini.requests[0];
  const headers = new Headers(init.headers);
  if (init.method !== 'POST') throw new Error(`expected POST, got ${init.method}`);
  if (headers.get('x-goog-api-key') !== 'test-key') throw new Error('API key header missing');
  const body = JSON.parse(String(init.body));
  assertEquals(
    body.system_instruction,
    { parts: [{ text: 'You are the store assistant.' }] },
    'system instruction',
  );
  assertEquals(
    body.contents.map((c: { role: string }) => c.role),
    ['user', 'model', 'user'],
    'conversation roles',
  );
  assertEquals(body.generationConfig, { temperature: 0.7, maxOutputTokens: 500 }, 'settings');
});

Deno.test('the 2026-12-03 outage: Google refuses the main model, a fallback answers', async () => {
  const gemini = stubGemini({
    [MAIN]: highDemand,
    [FIRST_FALLBACK]: () => answer('Your order ships tomorrow.'),
  });
  const { result: reply, log } = await withLog(() => callGemini(options(gemini.fetchFn)));

  assertEquals(
    reply,
    { response: 'Your order ships tomorrow.', tokensUsed: 42, model: FIRST_FALLBACK },
    'reply',
  );
  assertEquals(gemini.asked, [MAIN, FIRST_FALLBACK], 'models asked');
  assertEquals(
    gemini.requests[1].init.body,
    gemini.requests[0].init.body,
    'the fallback gets the same conversation',
  );
  for (const expected of [MAIN, '503', 'high demand', 'answered by a fallback model']) {
    if (!log.includes(expected)) throw new Error(`function log lacks "${expected}": ${log}`);
  }
});

Deno.test(
  'rate limits, unknown models, errors and empty answers move on to the next model',
  async () => {
    const failures: Record<string, Handler> = {
      'rate limit (429)': () => new Response('{"error":{"code":429}}', { status: 429 }),
      'unknown or retired model (404)': () =>
        new Response('{"error":{"code":404}}', { status: 404 }),
      'server error (500)': () => new Response('{"error":{"code":500}}', { status: 500 }),
      'network error': () => {
        throw new TypeError('error sending request: connection reset');
      },
      'no candidates': () => new Response('{"candidates":[]}', { status: 200 }),
      'answer that is not JSON': () => new Response('<html>busy</html>', { status: 200 }),
      'only a thought part': () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'hmm', thought: true }] } }],
          }),
          { status: 200 },
        ),
    };
    for (const [failure, handler] of Object.entries(failures)) {
      const gemini = stubGemini({ [MAIN]: handler, [FIRST_FALLBACK]: () => answer('Fallback.') });
      const { result: reply } = await withLog(() => callGemini(options(gemini.fetchFn)));
      assertEquals(reply?.model, FIRST_FALLBACK, `${failure}: model that answered`);
      assertEquals(gemini.asked, [MAIN, FIRST_FALLBACK], `${failure}: models asked`);
    }
  },
);

Deno.test('a model that does not answer in time is abandoned for the next one', async () => {
  const gemini = stubGemini({ [MAIN]: hang, [FIRST_FALLBACK]: () => answer('Fallback.') });
  const { result: reply, log } = await withLog(() =>
    callGemini(options(gemini.fetchFn, { timeoutMs: 20 })),
  );

  assertEquals(reply?.model, FIRST_FALLBACK, 'model that answered');
  if (!log.includes('no answer within 20 ms')) throw new Error(`expected a timeout log: ${log}`);
});

Deno.test('every model is asked once before the chat reports that it cannot answer', async () => {
  const gemini = stubGemini({
    [MAIN]: highDemand,
    [FIRST_FALLBACK]: highDemand,
    [SECOND_FALLBACK]: () => new Response('{"error":{"code":429}}', { status: 429 }),
  });
  const { result: reply } = await withLog(() => callGemini(options(gemini.fetchFn)));

  assertEquals(reply, null, 'reply');
  assertEquals(gemini.asked, ALL_MODELS, 'models asked');
});

Deno.test('no model is started once the time budget for the answer is spent', async () => {
  let clock = 0;
  const slowRefusal: Handler = () => {
    clock += 30_000;
    return highDemand();
  };
  const gemini = stubGemini({
    [MAIN]: slowRefusal,
    [FIRST_FALLBACK]: slowRefusal,
    [SECOND_FALLBACK]: () => answer('Too late.'),
  });
  const { result: reply, log } = await withLog(() =>
    callGemini(options(gemini.fetchFn, { budgetMs: 50_000, timeoutMs: 25_000, now: () => clock })),
  );

  assertEquals(reply, null, 'reply');
  assertEquals(gemini.asked, [MAIN, FIRST_FALLBACK], 'models asked');
  if (!log.includes('no time left')) throw new Error(`expected a log line: ${log}`);
});

Deno.test('a conversation Google blocks is not sent to the other models', async () => {
  const gemini = stubGemini({
    [MAIN]: () =>
      new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }), {
        status: 200,
      }),
    [FIRST_FALLBACK]: () => answer('Should not be asked.'),
  });
  const { result: reply, log } = await withLog(() => callGemini(options(gemini.fetchFn)));

  assertEquals(reply, null, 'reply');
  assertEquals(gemini.asked, [MAIN], 'models asked');
  if (!log.includes('prompt blocked: SAFETY')) throw new Error(`expected a log line: ${log}`);
});

Deno.test('chat-ai uses the fallback models and stores the model that answered', async () => {
  const source = await Deno.readTextFile(
    new URL('../../supabase/functions/chat-ai/index.ts', import.meta.url),
  );
  for (const required of [
    "from './gemini.ts'",
    "Deno.env.get('GEMINI_FALLBACK_MODELS')",
    'models: GEMINI_MODELS',
    'ai_model: model',
  ]) {
    if (!source.includes(required)) throw new Error(`chat-ai/index.ts lacks: ${required}`);
  }
  // Calling Gemini directly from index.ts would skip the fallbacks.
  if (source.includes('generateContent')) {
    throw new Error('chat-ai/index.ts calls Gemini directly instead of through gemini.ts');
  }
});
