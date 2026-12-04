/**
 * The product page shows the photos of the selected size, keeps the bag line
 * in step with that size, and never ends on an older size's photos when the
 * shopper switches quickly.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Product } from '../../types';

const BASE = 'https://proj.supabase.co/storage/v1/object/public/product-images/';
const url = (p: string) => `${BASE}${encodeURI(p)}`;
const PATHS = ['30', '32', '36'].flatMap(s =>
  ['01-front.jpeg', '02-back.jpeg', '03-side.jpeg'].map(f => `honey-wide-leg-denim/size ${s}/${f}`),
);

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  addLine: vi.fn(),
  // preloadImage: each call parks a resolver so tests control load order
  pending: [] as { src: string; resolve: () => void }[],
  autoResolve: true,
}));

vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: (...a: unknown[]) => h.rpc(...a),
    storage: {
      from: () => ({
        getPublicUrl: (p: string) => ({
          data: {
            publicUrl: `https://proj.supabase.co/storage/v1/object/public/product-images/${encodeURI(
              p,
            )}`,
          },
        }),
      }),
    },
  },
}));
vi.mock('../../services/variantImageService', async orig => {
  const real = await orig<typeof import('../../services/variantImageService')>();
  return {
    ...real,
    preloadImage: (src: string) =>
      h.autoResolve
        ? Promise.resolve()
        : new Promise<void>(resolve => h.pending.push({ src, resolve })),
  };
});

const product: Product = {
  id: 'honey-wide-leg-denim',
  slug: 'honey-wide-leg-denim',
  name: 'HONEY Extra Wide-Leg Denim',
  category: 'Denim',
  price: 1800,
  currency: 'EGP',
  colors: [
    { name: 'Dark Wash', hex: '#1b2a41', image: url('honey-wide-leg-denim/size 32/01-front.jpeg') },
  ],
  sizes: ['30', '32', '34', '36', '38'].map(size => ({
    size,
    inStock: size !== '38',
    lastOne: size === '36',
  })),
  badge: null,
  description: 'Denim',
  material: 'Cotton',
  care: [],
  gallery: [url('honey-wide-leg-denim/size 32/01-front.jpeg')],
  isBestSeller: false,
  createdAt: '2026-12-01',
};

vi.mock('../../services/productService', () => ({
  productService: {
    getBySlug: () => Promise.resolve(product),
    getRelated: () => Promise.resolve([]),
  },
}));
vi.mock('../../services/reviewService', () => ({
  reviewService: {
    getByProduct: () => Promise.resolve({ reviews: [] }),
    getStats: () => Promise.resolve({ stats: null }),
    hasVoted: () => false,
  },
}));
vi.mock('../../services/backInStockService', () => ({ backInStockService: {} }));
vi.mock('../../context/CartContext', () => ({ useCart: () => ({ addLine: h.addLine }) }));
vi.mock('../../context/WishlistContext', () => ({
  useWishlist: () => ({ toggle: vi.fn(), has: () => false }),
}));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../../context/BrowsingHistoryContext', () => ({
  useBrowsingHistory: () => ({ addView: vi.fn() }),
}));
vi.mock('../../lib/seo', () => ({ useSEO: () => {}, useStructuredData: () => {} }));
vi.mock('../../lib/analytics', () => ({
  ecommerce: { viewProduct: vi.fn() },
  trackVariantSelection: vi.fn(),
}));
vi.mock('../../components/product/CompleteTheLook', () => ({ default: () => null }));
vi.mock('../../components/home/PersonalizedRecommendations', () => ({ default: () => null }));

import ProductDetail from '../../pages/ProductDetail';
import { __clearVariantImageCache } from '../../services/variantImageService';

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/product/honey-wide-leg-denim']}>
      <Routes>
        <Route path="/product/:slug" element={<ProductDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

const thumbs = () =>
  screen.getAllByTestId('gallery-thumbnail').map(b => b.querySelector('img')!.getAttribute('src'));
const sizeButton = (s: string) =>
  screen.getAllByTestId('size-option').find(b => b.getAttribute('data-size') === s)!;
const expectOnlySize = (s: string) => {
  const list = thumbs();
  expect(list).toHaveLength(3);
  list.forEach(src => expect(decodeURIComponent(src!)).toContain(`/size ${s}/`));
};

beforeEach(() => {
  __clearVariantImageCache();
  h.rpc.mockReset().mockResolvedValue({ data: PATHS.map(path => ({ path })), error: null });
  h.addLine.mockReset();
  h.pending = [];
  h.autoResolve = true;
});
afterEach(cleanup);

describe('ProductDetail per-size photos', () => {
  it('opens on the main photo’s size, then follows the selected size', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('gallery-thumbnail')).toHaveLength(3));
    expectOnlySize('32');

    for (const s of ['30', '36', '32', '30']) {
      fireEvent.click(sizeButton(s));
      await waitFor(() =>
        expect(screen.getByTestId('gallery-thumbnails')).toHaveAttribute('data-gallery-size', s),
      );
      expectOnlySize(s);
    }
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it('clicking a thumbnail shows that photo of the current size', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('gallery-thumbnail')).toHaveLength(3));
    fireEvent.click(sizeButton('36'));
    await waitFor(() => expectOnlySize('36'));
    fireEvent.click(screen.getAllByTestId('gallery-thumbnail')[1]);
    const main = screen.getByAltText(/view 2$/);
    expect(decodeURIComponent(main.getAttribute('src')!)).toContain('/size 36/02-back');
    // switching size keeps the same view (back) of the new size
    fireEvent.click(sizeButton('30'));
    await waitFor(() =>
      expect(decodeURIComponent(screen.getByAltText(/view 2$/).getAttribute('src')!)).toContain(
        '/size 30/02-back',
      ),
    );
  });

  it('a size without photos says so instead of passing off another size', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('gallery-thumbnail')).toHaveLength(3));
    fireEvent.click(sizeButton('34'));
    expect(await screen.findByTestId('gallery-fallback')).toHaveTextContent(
      'Photos for size 34 are coming soon. Showing size 32.',
    );
    fireEvent.click(sizeButton('30'));
    await waitFor(() => expect(screen.queryByTestId('gallery-fallback')).toBeNull());
    expectOnlySize('30');
  });

  it('out-of-stock size does not change the gallery or the selection', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('gallery-thumbnail')).toHaveLength(3));
    fireEvent.click(sizeButton('30'));
    await waitFor(() => expectOnlySize('30'));
    fireEvent.click(sizeButton('38'));
    expectOnlySize('30');
    expect(sizeButton('30')).toHaveAttribute('aria-pressed', 'true');
  });

  it('fast switching ends on the last size even if an older photo loads last', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('gallery-thumbnail')).toHaveLength(3));
    h.autoResolve = false;
    fireEvent.click(sizeButton('30'));
    fireEvent.click(sizeButton('36'));
    await waitFor(() => expect(h.pending.length).toBeGreaterThanOrEqual(2));
    const p36 = h.pending.find(p => p.src.includes('size%2036') || p.src.includes('size 36'))!;
    const p30 = h.pending.find(p => p.src.includes('size%2030') || p.src.includes('size 30'))!;
    await act(async () => p36.resolve());
    await act(async () => p30.resolve());
    expectOnlySize('36');
  });

  it('adds the selected size, with that size’s photo, to the bag', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('gallery-thumbnail')).toHaveLength(3));
    fireEvent.click(sizeButton('30'));
    fireEvent.click(sizeButton('36'));
    await waitFor(() => expectOnlySize('36'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add to Bag' })[0]);
    expect(h.addLine).toHaveBeenCalledTimes(1);
    const line = h.addLine.mock.calls[0][0];
    expect(line).toMatchObject({ productId: 'honey-wide-leg-denim', size: '36', quantity: 1 });
    expect(decodeURIComponent(line.image)).toContain('/size 36/01-front');
  });
});

describe('ProductDetail stock message', () => {
  it('shows no stock count or low-stock badge, only "Only 1 left" on the last piece', async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('gallery-thumbnail')).toHaveLength(3));
    expect(screen.queryByText('Low Stock')).not.toBeInTheDocument();
    expect(screen.queryByTestId('only-one-left')).not.toBeInTheDocument();

    fireEvent.click(sizeButton('36'));
    expect(screen.getByTestId('only-one-left')).toHaveTextContent('Only 1 left');

    fireEvent.click(sizeButton('30'));
    expect(screen.queryByTestId('only-one-left')).not.toBeInTheDocument();
  });
});
