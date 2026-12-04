import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';
import { CartProvider, useCart } from '../../context/CartContext';
import { ToastProvider } from '../../context/ToastContext';

/**
 * A guest bag saved before a price change kept the old price, while checkout
 * charges the database price. The bag now refreshes prices from the database.
 */

const currentPrices = vi.hoisted(() => vi.fn());

vi.mock('../../services/cartService', () => ({
  cartService: {
    currentPrices,
    mergeGuestCart: vi.fn().mockResolvedValue(undefined),
    fetchMine: vi.fn().mockResolvedValue([]),
    upsertLine: vi.fn().mockResolvedValue(undefined),
    removeLine: vi.fn().mockResolvedValue(undefined),
    updateQuantity: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useAuth: () => ({ user: null, loading: false }),
}));

function Probe() {
  const { subtotal, lines } = useCart();
  return (
    <>
      <p data-testid="subtotal">{subtotal}</p>
      <p data-testid="price">{lines[0]?.price}</p>
    </>
  );
}

const savedBag = [
  {
    productId: 'heavy-ribbed-cardigan',
    name: 'Heavy-Ribbed Cardigan',
    slug: 'heavy-ribbed-cardigan',
    image: '/c.jpg',
    price: 2450,
    color: 'Ivory Cream',
    size: 'M',
    quantity: 2,
  },
];

const renderCart = () =>
  render(
    <ToastProvider>
      <CartProvider>
        <Probe />
      </CartProvider>
    </ToastProvider>,
  );

beforeEach(() => {
  sessionStorage.setItem('nerve.cart', JSON.stringify(savedBag));
  currentPrices.mockReset();
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

describe('guest bag prices', () => {
  it('replaces a saved price with the current database price', async () => {
    currentPrices.mockResolvedValue(new Map([['heavy-ribbed-cardigan', 1300]]));
    renderCart();
    await waitFor(() => expect(screen.getByTestId('subtotal')).toHaveTextContent('2600'));
    expect(currentPrices).toHaveBeenCalledWith(['heavy-ribbed-cardigan']);
  });

  it('keeps the saved price if prices cannot be read', async () => {
    currentPrices.mockRejectedValue(new Error('offline'));
    renderCart();
    await waitFor(() => expect(currentPrices).toHaveBeenCalled());
    expect(screen.getByTestId('price')).toHaveTextContent('2450');
  });
});
