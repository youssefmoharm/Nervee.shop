import { describe, it, expect, vi } from 'vitest';

/**
 * The storefront reads only in_stock and last_one from product_availability:
 * no stock quantities and no low-stock flags (the owner tracks numbers in
 * Supabase only).
 */
const h = vi.hoisted(() => ({ tables: [] as string[], selects: [] as string[] }));

vi.mock('../../lib/supabase', () => {
  const rows: Record<string, unknown[]> = {
    products: [
      {
        id: 'p1',
        slug: 'p1',
        name: 'P1',
        category: 'Denim',
        price: 100,
        product_colors: [],
        is_active: true,
      },
    ],
    product_availability: [
      { product_id: 'p1', size: '30', in_stock: true, last_one: true },
      { product_id: 'p1', size: '32', in_stock: true, last_one: false },
      { product_id: 'p1', size: '34', in_stock: false, last_one: false },
    ],
  };
  const query = (table: string) => {
    const result = { data: rows[table] ?? [], error: null };
    const q: Record<string, unknown> = {};
    for (const m of ['eq', 'in', 'order', 'limit', 'range', 'ilike', 'or', 'gte', 'lte', 'neq'])
      q[m] = () => q;
    q.select = (cols: string) => {
      h.selects.push(`${table}:${cols}`);
      return q;
    };
    q.maybeSingle = () => Promise.resolve({ data: (rows[table] ?? [])[0] ?? null, error: null });
    q.single = q.maybeSingle;
    q.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(res, rej);
    return q;
  };
  return {
    isSupabaseConfigured: true,
    supabase: {
      from: (table: string) => {
        h.tables.push(table);
        return query(table);
      },
    },
  };
});

import { productService } from '../../services/productService';

describe('product availability on the storefront', () => {
  it('maps last_one to "Only 1 left" and never reads stock levels', async () => {
    const product = await productService.getBySlug('p1');
    expect(product?.sizes).toEqual([
      { size: '30', inStock: true, lastOne: true },
      { size: '32', inStock: true, lastOne: false },
      { size: '34', inStock: false, lastOne: false },
    ]);
    expect(h.tables).not.toContain('product_stock_status');
    expect(h.tables).not.toContain('product_inventory');
  });
});
