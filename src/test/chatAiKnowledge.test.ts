import { describe, it, expect } from 'vitest';
import {
  STORE,
  SIZE_CHARTS,
  buildSystemPrompt,
  catalogText,
  chatHistory,
  cleanResponse,
  detectTopic,
  needsEscalation,
  type CatalogProduct,
} from '../../supabase/functions/chat-ai/knowledge';
import { FREE_SHIPPING_THRESHOLD, STANDARD_SHIPPING_COST } from '../lib/storeConfig';
import { DELIVERY_WINDOW, EXCHANGE_DAYS } from '../lib/storePolicies';
import { cardiganSizeChart, pantsSizeChart } from '../data/sizingData';

/**
 * The support chat's prompt held no store facts, so Gemini made them up: it
 * named a "NERVE Signature Tee" as the best seller, answered Arabic in
 * English, and promised order look-ups it could not do. These tests keep the
 * chat's facts equal to the storefront's and check what Gemini is told.
 */

const cardigan: CatalogProduct = {
  name: 'Heavy-Ribbed Cardigan',
  slug: 'heavy-ribbed-cardigan',
  category: 'Cardigans',
  price: 1200,
  isBestSeller: true,
  sizes: [
    { size: 'S', inStock: true },
    { size: 'M', inStock: false },
  ],
  colors: ['Ivory Cream'],
};

describe('chat-ai store knowledge', () => {
  it('matches the storefront policies and size charts', () => {
    expect(STORE.standardShippingCost).toBe(STANDARD_SHIPPING_COST);
    expect(STORE.freeShippingThreshold).toBe(FREE_SHIPPING_THRESHOLD);
    expect(STORE.deliveryWindow).toBe(DELIVERY_WINDOW);
    expect(STORE.exchangeDays).toBe(EXCHANGE_DAYS);
    for (const [chat, site] of [
      [SIZE_CHARTS[0], cardiganSizeChart],
      [SIZE_CHARTS[1], pantsSizeChart],
    ] as const) {
      expect(chat.rows.map(r => [r.size, ...r.values])).toEqual(
        site.rows.map(r => [r.size, ...site.columns.map(c => r.values[c.key])]),
      );
      // The chat knows the models' facts; their pictures are storefront-only.
      expect(chat.models).toEqual(site.models.map(({ image: _image, ...facts }) => facts));
    }
  });

  it('lists live products with price, stock, colours and link', () => {
    const text = catalogText([cardigan]);
    expect(text).toContain('Heavy-Ribbed Cardigan [BEST SELLER]');
    expect(text).toContain('1,200 EGP');
    expect(text).toContain('sizes in stock: S');
    expect(text).toContain('sold out: M');
    expect(text).toContain('link: /product/heavy-ribbed-cardigan');
    expect(catalogText(null)).toMatch(/Do not name or price any product/);
  });

  it('tells Gemini the facts, the language rule, and that guests have no order access', () => {
    const prompt = buildSystemPrompt({
      customer: null,
      orders: [],
      tickets: [],
      products: [cardigan],
    });
    expect(prompt).toContain('100 EGP');
    expect(prompt).toContain('2,000 EGP');
    expect(prompt).toContain('Egyptian Arabic');
    expect(prompt).toContain('GUEST');
    expect(prompt).toContain('/track-order');
    expect(prompt).not.toMatch(/guest-.*@nerveey\.shop/);
  });

  it("gives a signed-in shopper's orders with tracking", () => {
    const prompt = buildSystemPrompt({
      customer: { email: 'nour@example.test', name: 'Nour' },
      orders: [
        {
          orderNumber: 'NRV-1001',
          status: 'shipped',
          total: 1300,
          trackingUrl: 'https://courier.test/t/1',
          items: ['1x HONEY Extra Wide-Leg Denim (size 32)'],
        },
      ],
      tickets: [],
      products: [],
    });
    expect(prompt).toContain('#NRV-1001 | status shipped | total 1,300 EGP');
    expect(prompt).toContain('tracking link https://courier.test/t/1');
    expect(prompt).toContain('1x HONEY Extra Wide-Leg Denim (size 32)');
  });

  it('escalates only on the marker and never leaves a gap in the sentence', () => {
    expect(needsEscalation('Happy to help with human support info.')).toBe(false);
    expect(needsEscalation('Sorry about that.\n[ESCALATE]')).toBe(true);
    expect(cleanResponse('Sorry about that.\n[ESCALATE]')).toBe('Sorry about that.');
    expect(cleanResponse('Would you like me to [ESCALATE] this to our team?')).toBe(
      'Would you like me to escalate this to our team?',
    );
    expect(cleanResponse('Our **best seller** is here')).toBe('Our best seller is here');
  });

  it('keeps the latest turns in order, question before answer', () => {
    const at = '2026-12-09T20:10:46.784Z';
    const history = chatHistory([
      { sender: 'ai', content: 'answer 2', created_at: '2026-12-09T20:11:00Z' },
      { sender: 'ai', content: 'answer 1', created_at: at },
      { sender: 'user', content: 'question 2', created_at: '2026-12-09T20:11:00Z' },
      { sender: 'user', content: 'question 1', created_at: at },
    ]);
    expect(history.map(h => h.content)).toEqual([
      'question 1',
      'answer 1',
      'question 2',
      'answer 2',
    ]);
    expect(
      chatHistory(
        history.map((h, i) => ({
          sender: 'user',
          content: h.content,
          created_at: `2026-01-0${i + 1}`,
        })),
        2,
      ),
    ).toHaveLength(2);
  });

  it('files Arabic questions under the right topic', () => {
    expect(detectTopic('عايز ارجع البنطلون', '')).toBe('returns');
    expect(detectTopic('الشحن بكام لأسوان', '')).toBe('shipping');
    expect(detectTopic('Where is my order', '')).toBe('orders');
  });
});
