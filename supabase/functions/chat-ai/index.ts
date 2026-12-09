// supabase/functions/chat-ai/index.ts
//
// AI chatbot using Google Gemini. Handles conversations, order tracking, and
// escalations. Authorization: if the caller presents a valid JWT, customer
// context is scoped to that user (auth.uid()). Guests are limited to a
// per-conversation session — they cannot enumerate other users' orders/tickets
// or hijack conversations. Conversation ownership is enforced.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { getCorsHeaders } from '../_shared/cors.ts';
import { PerformanceTimer, logEvent } from '../_shared/monitoring.ts';
import { clientIp, distributedRateLimit, getRateLimitHeaders } from '../_shared/ratelimit.ts';
import { validateRequestSize } from '../_shared/validation.ts';
import { callGemini, geminiModels, type ChatTurn } from './gemini.ts';
import {
  buildSystemPrompt,
  chatHistory,
  cleanResponse,
  detectTopic,
  needsEscalation,
  type CatalogProduct,
  type CustomerOrder,
  type CustomerTicket,
} from './knowledge.ts';

const GEMINI_API_KEY =
  Deno.env.get('GOOGLE_GEMINI_API_KEY') ?? Deno.env.get('OPENAI_API_KEY') ?? '';
// The main model, then the models tried when Google refuses it (gemini.ts).
const GEMINI_MODELS = geminiModels(
  Deno.env.get('GEMINI_MODEL'),
  Deno.env.get('GEMINI_FALLBACK_MODELS'),
);

interface ChatRequest {
  conversationId?: string;
  email: string;
  customerName?: string;
  message: string;
}

interface ChatResponse {
  conversationId: string;
  response: string;
  confidence: number;
  requiresEscalation: boolean;
  suggestedTicketTopic?: string;
}

serve(async req => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  const timer = new PerformanceTimer('chat-ai');

  try {
    if (!GEMINI_API_KEY) {
      console.error('GOOGLE_GEMINI_API_KEY / OPENAI_API_KEY not set');
      timer.end();
      return json({ error: 'AI service not configured' }, 500, corsHeaders);
    }

    // ---- Input validation ----
    const sizeErr = validateRequestSize(req, 50);
    if (sizeErr.length > 0) {
      timer.end();
      return json({ error: 'Request too large' }, 413, corsHeaders);
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    let body: ChatRequest;
    try {
      body = (await req.json()) as ChatRequest;
    } catch {
      timer.end();
      return json({ error: 'Invalid request body' }, 400, corsHeaders);
    }

    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const emailRaw = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const customerName =
      typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 100) : undefined;
    const conversationId =
      typeof body.conversationId === 'string' ? body.conversationId.trim() : undefined;

    if (!message || message.length < 1 || message.length > 2000) {
      timer.end();
      return json({ error: 'Message must be 1-2000 characters' }, 400, corsHeaders);
    }
    // Basic email format check; full validation is server-side on order flows.
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailRaw);
    if (!emailOk || emailRaw.length > 254) {
      timer.end();
      return json({ error: 'Valid email is required' }, 400, corsHeaders);
    }
    if (conversationId && !/^[0-9a-f-]{36}$/i.test(conversationId)) {
      timer.end();
      return json({ error: 'Invalid conversationId' }, 400, corsHeaders);
    }

    // ---- Auth: try to resolve caller from JWT ----
    let authUserId: string | null = null;
    let authEmail: string | null = null;
    let authName: string | undefined;
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace('Bearer ', '').trim();
    // Only attempt verification if token looks like a JWT (not the anon publishable key)
    if (token && !token.startsWith('sb_publishable_') && !token.startsWith('sb_secret_')) {
      try {
        const { data: userData } = await supabase.auth.getUser(token);
        if (userData?.user) {
          authUserId = userData.user.id;
          // Only a confirmed address may see that address's orders.
          authEmail = userData.user.email_confirmed_at
            ? userData.user.email?.toLowerCase() ?? null
            : null;
          const meta = userData.user.user_metadata as Record<string, unknown> | undefined;
          authName = typeof meta?.first_name === 'string' ? meta.first_name : undefined;
        }
      } catch {
        // invalid token — treat as guest
      }
    }

    // ---- Distributed rate limiting (per user or per IP for guests) ----
    const rateId = authUserId ? `chat-user:${authUserId}` : `chat-ip:${clientIp(req)}`;
    const rateLimit = await distributedRateLimit(supabase, rateId, {
      windowMs: 60000,
      maxRequests: 20,
    });
    if (!rateLimit.allowed) {
      timer.end();
      return new Response(JSON.stringify({ error: 'Too many messages. Please wait a minute.' }), {
        status: 429,
        headers: {
          ...corsHeaders,
          ...getRateLimitHeaders(rateLimit),
          'Content-Type': 'application/json',
        },
      });
    }

    // ---- Conversation ownership enforcement ----
    let conversation = conversationId;
    if (conversation) {
      const { data: existing } = await supabase
        .from('chat_conversations')
        .select('id, user_id, email')
        .eq('id', conversation)
        .maybeSingle();

      if (!existing) {
        timer.end();
        return json({ error: 'Conversation not found' }, 404, corsHeaders);
      }

      // If conversation is owned by a user, only that user (or service) may append.
      // Guest conversations have user_id = null — allow if email matches (guest session).
      if (existing.user_id) {
        if (!authUserId || existing.user_id !== authUserId) {
          timer.end();
          return json(
            { error: 'Forbidden — conversation belongs to another user' },
            403,
            corsHeaders,
          );
        }
      } else {
        // Guest conversation — require email match to prevent hijack by guessing UUID.
        if (existing.email.toLowerCase() !== emailRaw) {
          timer.end();
          return json({ error: 'Forbidden — email does not match conversation' }, 403, corsHeaders);
        }
      }
    }

    // Get or create conversation
    if (!conversation) {
      const insertRow: Record<string, unknown> = {
        email: emailRaw,
        customer_name: customerName,
      };
      if (authUserId) insertRow.user_id = authUserId;

      const { data: newConv, error: convError } = await supabase
        .from('chat_conversations')
        .insert(insertRow)
        .select()
        .single();

      if (convError || !newConv) {
        console.error('Failed to create conversation:', convError);
        timer.end();
        return json({ error: 'Failed to start conversation' }, 500, corsHeaders);
      }
      conversation = newConv.id;
    }

    // ---- Scoped customer context: only for the verified, signed-in owner ----
    // Guests (and a signed-in user writing as another address) get none, so
    // the chat cannot be used to read someone else's orders.
    const verified = Boolean(authUserId && authEmail && authEmail === emailRaw);
    const [customerData, products, history] = await Promise.all([
      verified ? loadCustomerContext(supabase, emailRaw) : { orders: [], tickets: [] },
      loadCatalog(supabase),
      supabase
        .from('chat_messages')
        .select('sender, content, created_at')
        .eq('conversation_id', conversation)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    const systemPrompt = buildSystemPrompt({
      customer: verified ? { email: emailRaw, name: customerName || authName } : null,
      orders: customerData.orders,
      tickets: customerData.tickets,
      products,
    });

    const conversationHistory: ChatTurn[] = [
      ...chatHistory(history.data ?? []),
      { role: 'user', content: message },
    ];

    const aiResponse = await callGemini({
      apiKey: GEMINI_API_KEY,
      models: GEMINI_MODELS,
      systemPrompt,
      messages: conversationHistory,
    });

    if (!aiResponse) {
      timer.end();
      return json(
        { error: 'AI service temporarily unavailable. Please try again.' },
        503,
        corsHeaders,
      );
    }

    const { response, tokensUsed, model } = aiResponse;

    const requiresEscalation = needsEscalation(response);
    const cleanedResponse = cleanResponse(response) || response.trim();

    await supabase.from('chat_messages').insert([
      { conversation_id: conversation, sender: 'user', content: message.slice(0, 2000) },
      {
        conversation_id: conversation,
        sender: 'ai',
        content: cleanedResponse,
        ai_model: model,
        ai_confidence: 0.85,
        tokens_used: tokensUsed,
      },
    ]);

    const topic = detectTopic(message, cleanedResponse);

    await supabase.rpc('update_conversation_metadata', {
      p_conversation_id: conversation,
      p_topic: topic,
    });

    logEvent({
      type: 'info',
      category: 'CHAT_AI',
      message: 'Chat response generated',
      data: {
        conversation_id: conversation,
        email: emailRaw,
        model,
        tokens: tokensUsed,
        escalation_needed: requiresEscalation,
      },
    });

    timer.end();
    return json(
      {
        conversationId: conversation,
        response: cleanedResponse,
        confidence: 0.85,
        requiresEscalation,
        suggestedTicketTopic: topic,
      } as ChatResponse,
      200,
      corsHeaders,
    );
  } catch (err) {
    console.error('Chat AI error:', err instanceof Error ? err.message : String(err));
    timer.end();
    return json({ error: 'Failed to process message' }, 500, getCorsHeaders(req));
  }
});

type Supabase = ReturnType<typeof createClient>;

interface CatalogCache {
  at: number;
  products: CatalogProduct[];
}
let catalogCache: CatalogCache | null = null;
const CATALOG_TTL_MS = 5 * 60_000;

/**
 * Active products with their in-stock sizes and colours, cached for five
 * minutes per function instance. Null when the catalogue cannot be read, so
 * the prompt tells Gemini not to name products instead of guessing.
 */
async function loadCatalog(supabase: Supabase): Promise<CatalogProduct[] | null> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return catalogCache.products;
  }
  const { data, error } = await supabase
    .from('products')
    .select(
      'name, slug, category, price, compare_at_price, is_best_seller, description, material, fit_notes, status, product_inventory(size, in_stock, stock_quantity), product_colors(name, sort_order)',
    )
    .eq('is_active', true)
    .order('is_best_seller', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(40);
  if (error || !data) {
    console.error('chat-ai: could not read the catalogue', error?.message);
    return catalogCache?.products ?? null;
  }
  const sizeOrder = (size: string) => {
    const known = ['XS', 'S', 'M', 'L', 'XL', 'XXL'].indexOf(size.toUpperCase());
    return known >= 0 ? known : 100 + (Number(size) || 0);
  };
  const products = (data as Array<Record<string, unknown>>)
    .filter(p => !p.status || p.status === 'active')
    .map(p => {
      const inventory = (p.product_inventory as Array<Record<string, unknown>> | null) ?? [];
      const colors = (p.product_colors as Array<Record<string, unknown>> | null) ?? [];
      return {
        name: String(p.name),
        slug: String(p.slug),
        category: (p.category as string | null) ?? null,
        price: Number(p.price),
        compareAtPrice: p.compare_at_price == null ? null : Number(p.compare_at_price),
        isBestSeller: Boolean(p.is_best_seller),
        description: (p.description as string | null) ?? null,
        material: (p.material as string | null) ?? null,
        fitNotes: (p.fit_notes as string | null) ?? null,
        sizes: inventory
          .map(i => ({
            size: String(i.size),
            inStock:
              Boolean(i.in_stock) && (i.stock_quantity == null || Number(i.stock_quantity) > 0),
          }))
          .sort((a, b) => sizeOrder(a.size) - sizeOrder(b.size)),
        colors: [...colors]
          .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
          .map(c => String(c.name)),
      };
    });
  catalogCache = { at: Date.now(), products };
  return products;
}

/**
 * The signed-in shopper's latest orders (with tracking and items) and open
 * tickets. get_ai_context picks the orders that belong to the address; the
 * details are then read by order number.
 */
async function loadCustomerContext(
  supabase: Supabase,
  email: string,
): Promise<{ orders: CustomerOrder[]; tickets: CustomerTicket[] }> {
  const { data: context, error } = await supabase.rpc('get_ai_context', { p_email: email });
  if (error || !context) {
    console.error('chat-ai: could not read the customer context', error?.message);
    return { orders: [], tickets: [] };
  }
  const c = context as {
    recent_orders?: Array<{
      order_number: string;
      status: string;
      total?: number;
      placed_at?: string;
    }>;
    open_tickets?: Array<{ ticket_number: string; status: string }>;
  };
  const summaries = c.recent_orders ?? [];
  const tickets = (c.open_tickets ?? []).map(t => ({
    ticketNumber: t.ticket_number,
    status: t.status,
  }));

  let details: Array<Record<string, unknown>> = [];
  if (summaries.length > 0) {
    const { data } = await supabase
      .from('orders')
      .select(
        'order_number, status, total, placed_at, shipped_at, delivered_at, tracking_number, tracking_url, order_items(product_name, size, quantity)',
      )
      .in(
        'order_number',
        summaries.map(o => o.order_number),
      );
    details = (data as Array<Record<string, unknown>> | null) ?? [];
  }

  const orders = summaries.map(summary => {
    const d = details.find(row => row.order_number === summary.order_number) ?? {};
    const items = ((d.order_items as Array<Record<string, unknown>> | undefined) ?? []).map(
      i => `${i.quantity ?? 1}x ${i.product_name}${i.size ? ` (size ${i.size})` : ''}`,
    );
    return {
      orderNumber: summary.order_number,
      status: summary.status,
      total: summary.total ?? null,
      placedAt: summary.placed_at ?? null,
      shippedAt: (d.shipped_at as string | null) ?? null,
      deliveredAt: (d.delivered_at as string | null) ?? null,
      trackingNumber: (d.tracking_number as string | null) ?? null,
      trackingUrl: (d.tracking_url as string | null) ?? null,
      items,
    };
  });
  return { orders, tickets };
}

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  const h = extraHeaders;
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...h, 'Content-Type': 'application/json' },
  });
}
