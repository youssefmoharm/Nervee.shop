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
  productService: {
    getCatalogFacets: () => Promise.resolve(facets.value),
    getCollections: () => Promise.resolve([]),
  },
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
  const renderPage = () =>
    render(
      <MemoryRouter>
        <Collections />
      </MemoryRouter>,
    );

  it('shows all three collections, marking empty ones Coming soon instead of linking', async () => {
    facets.value = { categories: new Set(['Denim', 'Cardigans']), collectionIds: new Set() };
    renderPage();
    expect(await screen.findAllByText('Coming soon')).toHaveLength(3);
    expect(screen.getByText('CORE ESSENTIALS')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('links a collection that has products to its page', async () => {
    facets.value = { categories: new Set(['Denim']), collectionIds: new Set(['street-form']) };
    renderPage();
    const link = await screen.findByRole('link', { name: /STREET FORM/ });
    expect(link).toHaveAttribute('href', '/collections/street-form');
    expect(screen.getAllByText('Coming soon')).toHaveLength(2);
  });

  it('uses the collection photos from the product-images bucket', async () => {
    facets.value = { categories: new Set(), collectionIds: new Set(['core-essentials']) };
    renderPage();
    await screen.findByRole('link', { name: /CORE ESSENTIALS/ });
    const photos = screen.getAllByTestId('collection-photo');
    expect(photos).toHaveLength(3);
    for (const img of photos) {
      expect(decodeURIComponent(img.getAttribute('src') ?? '')).toContain(
        '/storage/v1/object/public/product-images/',
      );
    }
  });
});
