import { describe, expect, it } from 'vitest';
import {
  buildPayload,
  discountPercent,
  draftSignature,
  emptyDraft,
  fieldLabel,
  slugify,
  validateDraft,
  wholeNumber,
  type ProductDraft,
} from '../../admin/lib/productForm';

const opts = { status: 'draft' as const, includeCost: false, isNew: true, canAddStock: true };

function valid(overrides: Partial<ProductDraft> = {}): ProductDraft {
  return {
    ...emptyDraft(),
    name: 'Oversized Tee',
    slug: 'oversized-tee',
    price: '650',
    ...overrides,
  };
}

describe('productForm helpers', () => {
  it('slugify makes URL handles', () => {
    expect(slugify('Oversized Tee — Navy')).toBe('oversized-tee-navy');
    expect(slugify('  Café  Crème ')).toBe('cafe-creme');
  });

  it('wholeNumber distinguishes blank, whole and invalid input', () => {
    expect(wholeNumber('')).toBeNull();
    expect(wholeNumber(' 12 ')).toBe(12);
    expect(wholeNumber('1.5')).toBeNaN();
    expect(wholeNumber('abc')).toBeNaN();
  });

  it('discountPercent only reports a real markdown', () => {
    expect(discountPercent(750, 1000)).toBe(25);
    expect(discountPercent(1000, 1000)).toBeNull();
    expect(discountPercent(null, 1000)).toBeNull();
  });

  it('fieldLabel names grouped keys', () => {
    expect(fieldLabel('size:M')).toBe('Size M');
    expect(fieldLabel('color:u1')).toBe('Colors');
    expect(fieldLabel('compare_at')).toBe('Compare-at price');
  });
});

describe('validateDraft', () => {
  it('accepts a minimal draft', () => {
    expect(validateDraft(valid(), opts)).toEqual({});
  });

  it('requires name, handle and a whole price', () => {
    const e = validateDraft(valid({ name: 'A', slug: 'Bad Slug', price: '10.5' }), opts);
    expect(Object.keys(e).sort()).toEqual(['name', 'price', 'slug']);
  });

  it('rejects a compare-at price that is not above the price', () => {
    const e = validateDraft(valid({ compare_at: '650' }), opts);
    expect(e.compare_at).toBe('Compare-at price must be higher than the selling price.');
    expect(validateDraft(valid({ compare_at: '900' }), opts).compare_at).toBeUndefined();
  });

  it('only checks cost when the user may see costs', () => {
    expect(validateDraft(valid({ unit_cost: '-5' }), opts).unit_cost).toBeUndefined();
    expect(
      validateDraft(valid({ unit_cost: '-5' }), { ...opts, includeCost: true }).unit_cost,
    ).toBeDefined();
  });

  it('blocks publishing without description, photo and sizes', () => {
    const e = validateDraft(valid(), { ...opts, status: 'active' });
    expect(e.description).toBeDefined();
    expect(e.colors).toBeDefined();
    expect(e.sizes).toBeDefined();
    const ready = valid({
      description: 'Heavyweight cotton tee.',
      colors: [
        { uid: 'c1', name: 'Navy', hex: '#0a1f44', image: 'https://x/img.webp', hover_image: '' },
      ],
      sizes: [{ size: 'M', existing: false, stock: 0, initial: '5', threshold: '3' }],
    });
    expect(validateDraft(ready, { ...opts, status: 'active' })).toEqual({});
  });

  it('flags duplicate colours and bad stock values', () => {
    const e = validateDraft(
      valid({
        colors: [
          { uid: 'a', name: 'Navy', hex: '#000000', image: '', hover_image: '' },
          { uid: 'b', name: 'navy', hex: '#000000', image: '', hover_image: '' },
        ],
        sizes: [{ size: 'L', existing: false, stock: 0, initial: '-1', threshold: '2' }],
      }),
      opts,
    );
    expect(e['color:b']).toContain('twice');
    expect(e['size:L']).toContain('Opening stock');
  });

  it('stops roles without inventory rights from adding stock on an existing product', () => {
    const d = valid({
      sizes: [{ size: 'S', existing: false, stock: 0, initial: '4', threshold: '2' }],
    });
    expect(validateDraft(d, { ...opts, isNew: false, canAddStock: false })['size:S']).toContain(
      'cannot add stock',
    );
  });
});

describe('buildPayload', () => {
  it('maps the draft to admin_save_product input', () => {
    const d = valid({
      sku: 'tee-01',
      compare_at: '900',
      unit_cost: '200',
      care: 'Wash cold\n\nHang dry',
      gallery: [
        { uid: 'g1', url: 'https://x/1.webp', alt: 'Front' },
        { uid: 'g2', url: 'https://x/2.webp', alt: ' ' },
      ],
      sizes: [
        { size: 'M', existing: true, stock: 4, initial: '', threshold: '3' },
        { size: 'L', existing: false, stock: 0, initial: '6', threshold: '2' },
      ],
    });
    const p = buildPayload(d, { id: 'oversized-tee', status: 'active', includeCost: true });
    expect(p.id).toBe('oversized-tee');
    expect(p.sku).toBe('TEE-01');
    expect(p.compare_at_price).toBe(900);
    expect(p.unit_cost).toBe(200);
    expect(p.care).toEqual(['Wash cold', 'Hang dry']);
    expect(p.image_alts).toEqual({ 'https://x/1.webp': 'Front' });
    // Existing sizes never send a quantity: stock changes go through the ledger.
    expect(p.sizes).toEqual([
      { size: 'M', low_stock_threshold: 3 },
      { size: 'L', initial_quantity: 6, low_stock_threshold: 2 },
    ]);
  });

  it('omits cost for roles without finance access', () => {
    const p = buildPayload(valid({ unit_cost: '200' }), { status: 'draft', includeCost: false });
    expect('unit_cost' in p).toBe(false);
  });
});

describe('draftSignature', () => {
  it('ignores generated ids but notices real edits', () => {
    const a = valid({ gallery: [{ uid: 'x1', url: 'u', alt: '' }] });
    const b = valid({ gallery: [{ uid: 'x2', url: 'u', alt: '' }] });
    expect(draftSignature(a)).toBe(draftSignature(b));
    expect(draftSignature(a)).not.toBe(draftSignature({ ...a, price: '700' }));
  });
});
