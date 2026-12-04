import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { withProducts } from '../../hooks/useCatalogFacets';

/**
 * Only two products are on sale and neither belongs to a collection, so the
 * collection tiles led to empty pages. Tiles now follow the live catalog.
 */

const facets = vi.hoisted(() => ({
  value: null as null | { categories: Set<string>; collectionIds: Set<string> },
}));

vi.mock('../../services/productService', () => ({
  productService: { getCatalogFacets: () => Promise.resolve(facets.value) },
}));
vi.mock('../../lib/seo', () => ({ useSEO: () => {} }));

import Collections from '../../pages/Collections';

afterEach(cleanup);

const items = [{ id: 'core-essentials' }, { id: 'street-form' }];
const byCollection = (f: { collectionIds: Set<string> }) => f.collectionIds;

describe('withProducts', () => {
  it('shows nothing while the catalog is loading', () => {
    expect(withProducts(items, undefined, i => i.id, byCollection)).toEqual([]);
  });

  it('keeps everything when the catalog could not be read', () => {
    expect(withProducts(items, null, i => i.id, byCollection)).toEqual(items);
  });

  it('keeps only the items that have products on sale', () => {
    const f = { categories: new Set<string>(), collectionIds: new Set(['street-form']) };
    expect(withProducts(items, f, i => i.id, byCollection)).toEqual([{ id: 'street-form' }]);
  });
});

describe('Collections page', () => {
  it('says so instead of showing empty collections', async () => {
    facets.value = { categories: new Set(['Denim', 'Hoodies']), collectionIds: new Set() };
    render(
      <MemoryRouter>
        <Collections />
      </MemoryRouter>,
    );
    expect(await screen.findByText('No collections are available right now.')).toBeInTheDocument();
    expect(screen.queryByText('CORE ESSENTIALS')).not.toBeInTheDocument();
  });

  it('lists a collection that has products', async () => {
    facets.value = { categories: new Set(['T-Shirts']), collectionIds: new Set(['street-form']) };
    render(
      <MemoryRouter>
        <Collections />
      </MemoryRouter>,
    );
    expect(await screen.findByText('STREET FORM')).toBeInTheDocument();
    expect(screen.queryByText('CORE ESSENTIALS')).not.toBeInTheDocument();
  });
});
