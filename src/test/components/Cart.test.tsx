import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { CartProvider, useCart } from '../../context/CartContext';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../context/ToastContext';
import type { CartLine } from '../../types';
import { cartService } from '../../services/cartService';

// Mock cartService
vi.mock('../../services/cartService', () => ({
  cartService: {
    mergeGuestCart: vi.fn().mockResolvedValue(undefined),
    fetchMine: vi.fn().mockResolvedValue([]),
    upsertLine: vi.fn().mockResolvedValue(undefined),
    removeLine: vi.fn().mockResolvedValue(undefined),
    updateQuantity: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn().mockResolvedValue(undefined),
  },
}));

// Mock AuthContext (tests can sign a user in via authState.user)
const authState = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }));
vi.mock('../../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    user: authState.user,
    loading: false,
  }),
}));

// Test component that uses cart
const CartTestComponent = () => {
  const cart = useCart();

  const testProduct: CartLine = {
    productId: 'product-1',
    name: 'Test Product',
    slug: 'test-product',
    image: '/test.jpg',
    price: 299.99,
    color: 'Black',
    size: 'M',
    quantity: 1,
  };

  return (
    <div data-testid="cart-test">
      <div data-testid="cart-count">{cart.count}</div>
      <div data-testid="cart-subtotal">{cart.subtotal}</div>
      <div data-testid="cart-items">{cart.lines.length}</div>
      <div data-testid="cart-open">{cart.isOpen ? 'open' : 'closed'}</div>

      <button data-testid="add-item" onClick={() => cart.addLine(testProduct)}>
        Add Item
      </button>

      <button data-testid="remove-item" onClick={() => cart.removeLine('product-1', 'Black', 'M')}>
        Remove Item
      </button>

      <button
        data-testid="update-quantity"
        onClick={() => cart.updateQuantity('product-1', 'Black', 'M', 3)}
      >
        Update Quantity
      </button>

      <button data-testid="clear-cart" onClick={() => cart.clear()}>
        Clear Cart
      </button>

      <button data-testid="open-cart" onClick={() => cart.openCart()}>
        Open Cart
      </button>

      <button data-testid="close-cart" onClick={() => cart.closeCart()}>
        Close Cart
      </button>

      <button
        data-testid="restore-lines"
        onClick={() =>
          cart.restoreLines([
            {
              productId: 'session-1',
              name: 'Session Product',
              slug: 'session-product',
              image: '/s.jpg',
              price: 50,
              color: 'Navy',
              size: 'M',
              quantity: 2,
            },
            {
              productId: 'session-1',
              name: 'Session Product',
              slug: 'session-product',
              image: '/s.jpg',
              price: 50,
              color: 'Navy',
              size: 'M',
              quantity: 1000,
            },
            {
              productId: 'bad',
              name: 'Bad',
              slug: 'bad',
              image: '',
              price: NaN,
              color: 'X',
              size: 'S',
              quantity: 1,
            },
          ])
        }
      >
        Restore Lines
      </button>

      <button data-testid="restore-empty" onClick={() => cart.restoreLines([])}>
        Restore Empty
      </button>

      {cart.lastAdded && (
        <div data-testid="last-added">
          {cart.lastAdded.name} - {cart.lastAdded.color} - {cart.lastAdded.size}
        </div>
      )}

      <div data-testid="cart-lines">
        {cart.lines.map((line, index) => (
          <div key={index} data-testid={`line-${index}`}>
            {line.name} - {line.color} - {line.size} - Qty: {line.quantity} - Price: {line.price}
          </div>
        ))}
      </div>
    </div>
  );
};

// CartProvider calls useToast (add-to-bag feedback), so ToastProvider must wrap
// it — mirrors the real provider order in App.tsx.
const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <BrowserRouter>
    <ToastProvider>
      <AuthProvider>
        <CartProvider>{children}</CartProvider>
      </AuthProvider>
    </ToastProvider>
  </BrowserRouter>
);

describe('Cart Context', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  describe('Initial State', () => {
    it('starts with empty cart', () => {
      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      expect(screen.getByTestId('cart-count')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-items')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-open')).toHaveTextContent('closed');
    });

    it('loads cart from sessionStorage', () => {
      const storedCart: CartLine[] = [
        {
          productId: 'stored-product',
          name: 'Stored Product',
          slug: 'stored-product',
          image: '/stored.jpg',
          price: 199.99,
          color: 'Red',
          size: 'L',
          quantity: 2,
        },
      ];
      sessionStorage.setItem('nerve.cart', JSON.stringify(storedCart));

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      expect(screen.getByTestId('cart-count')).toHaveTextContent('2');
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('399.98');
      expect(screen.getByTestId('cart-items')).toHaveTextContent('1');
    });
  });

  describe('Adding Items', () => {
    it('adds new item to cart', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('add-item'));

      expect(screen.getByTestId('cart-count')).toHaveTextContent('1');
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('299.99');
      expect(screen.getByTestId('cart-items')).toHaveTextContent('1');
      expect(screen.getByTestId('cart-open')).toHaveTextContent('open');
      expect(screen.getByTestId('last-added')).toHaveTextContent('Test Product - Black - M');
    });

    it('increases quantity when adding same item', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('add-item'));
      await user.click(screen.getByTestId('add-item'));

      expect(screen.getByTestId('cart-count')).toHaveTextContent('2');
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('599.98');
      expect(screen.getByTestId('cart-items')).toHaveTextContent('1');
      expect(screen.getByTestId('line-0')).toHaveTextContent('Qty: 2');
    });

    it('adds different variants as separate lines', async () => {
      const user = userEvent.setup();

      const CartWithVariants = () => {
        const cart = useCart();

        const product1: CartLine = {
          productId: 'product-1',
          name: 'Test Product',
          slug: 'test-product',
          image: '/test.jpg',
          price: 299.99,
          color: 'Black',
          size: 'M',
          quantity: 1,
        };

        const product2: CartLine = {
          productId: 'product-1',
          name: 'Test Product',
          slug: 'test-product',
          image: '/test.jpg',
          price: 299.99,
          color: 'Red',
          size: 'M',
          quantity: 1,
        };

        return (
          <div>
            <div data-testid="cart-items">{cart.lines.length}</div>
            <div data-testid="cart-count">{cart.count}</div>
            <button onClick={() => cart.addLine(product1)}>Add Black M</button>
            <button onClick={() => cart.addLine(product2)}>Add Red M</button>
          </div>
        );
      };

      render(
        <TestWrapper>
          <CartWithVariants />
        </TestWrapper>,
      );

      await user.click(screen.getByRole('button', { name: 'Add Black M' }));
      await user.click(screen.getByRole('button', { name: 'Add Red M' }));

      expect(screen.getByTestId('cart-items')).toHaveTextContent('2');
      expect(screen.getByTestId('cart-count')).toHaveTextContent('2');
    });
  });

  describe('Removing Items', () => {
    it('removes specific item from cart', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('add-item'));
      expect(screen.getByTestId('cart-items')).toHaveTextContent('1');

      await user.click(screen.getByTestId('remove-item'));
      expect(screen.getByTestId('cart-items')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-count')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('0');
    });

    it('removes only matching variant', async () => {
      const user = userEvent.setup();

      const CartWithVariants = () => {
        const cart = useCart();

        const product1: CartLine = {
          productId: 'product-1',
          name: 'Test Product',
          slug: 'test-product',
          image: '/test.jpg',
          price: 299.99,
          color: 'Black',
          size: 'M',
          quantity: 1,
        };

        const product2: CartLine = {
          productId: 'product-1',
          name: 'Test Product',
          slug: 'test-product',
          image: '/test.jpg',
          price: 299.99,
          color: 'Red',
          size: 'M',
          quantity: 1,
        };

        return (
          <div>
            <div data-testid="cart-items">{cart.lines.length}</div>
            <button onClick={() => cart.addLine(product1)}>Add Black M</button>
            <button onClick={() => cart.addLine(product2)}>Add Red M</button>
            <button onClick={() => cart.removeLine('product-1', 'Black', 'M')}>
              Remove Black M
            </button>
          </div>
        );
      };

      render(
        <TestWrapper>
          <CartWithVariants />
        </TestWrapper>,
      );

      await user.click(screen.getByRole('button', { name: 'Add Black M' }));
      await user.click(screen.getByRole('button', { name: 'Add Red M' }));
      expect(screen.getByTestId('cart-items')).toHaveTextContent('2');

      await user.click(screen.getByRole('button', { name: 'Remove Black M' }));
      expect(screen.getByTestId('cart-items')).toHaveTextContent('1');
    });
  });

  describe('Updating Quantities', () => {
    it('updates item quantity', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('add-item'));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('1');

      await user.click(screen.getByTestId('update-quantity'));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('3');
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('899.97');
    });

    it('enforces minimum quantity of 1', async () => {
      const user = userEvent.setup();

      const CartWithNegativeQuantity = () => {
        const cart = useCart();

        const product: CartLine = {
          productId: 'product-1',
          name: 'Test Product',
          slug: 'test-product',
          image: '/test.jpg',
          price: 299.99,
          color: 'Black',
          size: 'M',
          quantity: 1,
        };

        return (
          <div>
            <div data-testid="cart-count">{cart.count}</div>
            <button onClick={() => cart.addLine(product)}>Add Item</button>
            <button onClick={() => cart.updateQuantity('product-1', 'Black', 'M', -5)}>
              Set Negative
            </button>
            <button onClick={() => cart.updateQuantity('product-1', 'Black', 'M', 0)}>
              Set Zero
            </button>
          </div>
        );
      };

      render(
        <TestWrapper>
          <CartWithNegativeQuantity />
        </TestWrapper>,
      );

      await user.click(screen.getByRole('button', { name: 'Add Item' }));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('1');

      await user.click(screen.getByRole('button', { name: 'Set Negative' }));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('1');

      await user.click(screen.getByRole('button', { name: 'Set Zero' }));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('1');
    });
  });

  describe('Cart State Management', () => {
    it('opens and closes cart', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      expect(screen.getByTestId('cart-open')).toHaveTextContent('closed');

      await user.click(screen.getByTestId('open-cart'));
      expect(screen.getByTestId('cart-open')).toHaveTextContent('open');

      await user.click(screen.getByTestId('close-cart'));
      expect(screen.getByTestId('cart-open')).toHaveTextContent('closed');
    });

    it('opens cart automatically when item added', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      expect(screen.getByTestId('cart-open')).toHaveTextContent('closed');

      await user.click(screen.getByTestId('add-item'));
      expect(screen.getByTestId('cart-open')).toHaveTextContent('open');
    });

    it('clears cart completely', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('add-item'));
      await user.click(screen.getByTestId('add-item'));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('2');

      await user.click(screen.getByTestId('clear-cart'));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-items')).toHaveTextContent('0');
    });
  });

  describe('Calculations', () => {
    it('calculates subtotal correctly', async () => {
      const user = userEvent.setup();

      const CartWithMultipleItems = () => {
        const cart = useCart();

        const product1: CartLine = {
          productId: 'product-1',
          name: 'Product 1',
          slug: 'product-1',
          image: '/test1.jpg',
          price: 100.0,
          color: 'Black',
          size: 'M',
          quantity: 2,
        };

        const product2: CartLine = {
          productId: 'product-2',
          name: 'Product 2',
          slug: 'product-2',
          image: '/test2.jpg',
          price: 150.5,
          color: 'Red',
          size: 'L',
          quantity: 1,
        };

        return (
          <div>
            <div data-testid="cart-subtotal">{cart.subtotal}</div>
            <button onClick={() => cart.addLine(product1)}>Add Product 1</button>
            <button onClick={() => cart.addLine(product2)}>Add Product 2</button>
          </div>
        );
      };

      render(
        <TestWrapper>
          <CartWithMultipleItems />
        </TestWrapper>,
      );

      await user.click(screen.getByRole('button', { name: 'Add Product 1' }));
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('200');

      await user.click(screen.getByRole('button', { name: 'Add Product 2' }));
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('350.5');
    });

    it('calculates item count correctly', async () => {
      const user = userEvent.setup();

      const CartWithVaryingQuantities = () => {
        const cart = useCart();

        const product1: CartLine = {
          productId: 'product-1',
          name: 'Product 1',
          slug: 'product-1',
          image: '/test1.jpg',
          price: 100.0,
          color: 'Black',
          size: 'M',
          quantity: 3,
        };

        const product2: CartLine = {
          productId: 'product-2',
          name: 'Product 2',
          slug: 'product-2',
          image: '/test2.jpg',
          price: 150.5,
          color: 'Red',
          size: 'L',
          quantity: 2,
        };

        return (
          <div>
            <div data-testid="cart-count">{cart.count}</div>
            <button onClick={() => cart.addLine(product1)}>Add Product 1 (qty 3)</button>
            <button onClick={() => cart.addLine(product2)}>Add Product 2 (qty 2)</button>
          </div>
        );
      };

      render(
        <TestWrapper>
          <CartWithVaryingQuantities />
        </TestWrapper>,
      );

      await user.click(screen.getByRole('button', { name: 'Add Product 1 (qty 3)' }));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('3');

      await user.click(screen.getByRole('button', { name: 'Add Product 2 (qty 2)' }));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('5');
    });
  });

  describe('SessionStorage Integration', () => {
    it('persists cart to sessionStorage for guest users', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('add-item'));

      const storedCart = JSON.parse(sessionStorage.getItem('nerve.cart') || '[]');
      expect(storedCart).toHaveLength(1);
      expect(storedCart[0]).toMatchObject({
        productId: 'product-1',
        name: 'Test Product',
        color: 'Black',
        size: 'M',
        quantity: 1,
      });
    });

    it('handles storage errors gracefully', async () => {
      const user = userEvent.setup();

      // Mock sessionStorage to throw an error
      const originalSetItem = sessionStorage.setItem;
      sessionStorage.setItem = vi.fn().mockImplementation(() => {
        throw new Error('Storage full');
      });

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      // Should not throw error even if storage fails
      await user.click(screen.getByTestId('add-item'));
      expect(screen.getByTestId('cart-count')).toHaveTextContent('1');

      // Restore original implementation
      sessionStorage.setItem = originalSetItem;
    });

    it('handles corrupted sessionStorage data gracefully', () => {
      sessionStorage.setItem('nerve.cart', 'invalid-json');

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      // Should start with empty cart despite corrupted data
      expect(screen.getByTestId('cart-count')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-items')).toHaveTextContent('0');
    });
  });

  describe('Error Handling', () => {
    it('handles missing context gracefully', () => {
      const CartWithoutProvider = () => {
        try {
          useCart();
          return <div>Should not render</div>;
        } catch {
          return <div data-testid="error">Context error caught</div>;
        }
      };

      render(<CartWithoutProvider />);
      expect(screen.getByTestId('error')).toBeInTheDocument();
    });
  });

  describe('Edge Cases', () => {
    it('handles decimal prices correctly', async () => {
      const user = userEvent.setup();

      const CartWithDecimalPrices = () => {
        const cart = useCart();

        const product: CartLine = {
          productId: 'product-1',
          name: 'Decimal Product',
          slug: 'decimal-product',
          image: '/test.jpg',
          price: 99.99,
          color: 'Black',
          size: 'M',
          quantity: 3,
        };

        return (
          <div>
            <div data-testid="cart-subtotal">{cart.subtotal}</div>
            <button onClick={() => cart.addLine(product)}>Add Decimal Product</button>
          </div>
        );
      };

      render(
        <TestWrapper>
          <CartWithDecimalPrices />
        </TestWrapper>,
      );

      await user.click(screen.getByRole('button', { name: 'Add Decimal Product' }));
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('299.97');
    });

    it('handles zero price items', async () => {
      const user = userEvent.setup();

      const CartWithFreeItem = () => {
        const cart = useCart();

        const freeProduct: CartLine = {
          productId: 'free-product',
          name: 'Free Product',
          slug: 'free-product',
          image: '/free.jpg',
          price: 0,
          color: 'Black',
          size: 'M',
          quantity: 1,
        };

        return (
          <div>
            <div data-testid="cart-subtotal">{cart.subtotal}</div>
            <div data-testid="cart-count">{cart.count}</div>
            <button onClick={() => cart.addLine(freeProduct)}>Add Free Item</button>
          </div>
        );
      };

      render(
        <TestWrapper>
          <CartWithFreeItem />
        </TestWrapper>,
      );

      await user.click(screen.getByRole('button', { name: 'Add Free Item' }));
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-count')).toHaveTextContent('1');
    });

    it('clamps very large quantities to the per-item limit of 10', async () => {
      const user = userEvent.setup();

      const CartWithLargeQuantity = () => {
        const cart = useCart();

        const product: CartLine = {
          productId: 'product-1',
          name: 'Test Product',
          slug: 'test-product',
          image: '/test.jpg',
          price: 10.0,
          color: 'Black',
          size: 'M',
          quantity: 1000,
        };

        return (
          <div>
            <div data-testid="cart-count">{cart.count}</div>
            <div data-testid="cart-subtotal">{cart.subtotal}</div>
            <button onClick={() => cart.addLine(product)}>Add Large Quantity</button>
          </div>
        );
      };

      render(
        <TestWrapper>
          <CartWithLargeQuantity />
        </TestWrapper>,
      );

      await user.click(screen.getByRole('button', { name: 'Add Large Quantity' }));
      // addLine clamps to the edge validation cap (max 10 per item), so an
      // unclamped bulk add can never create a line the server rejects (FLOW-04).
      expect(screen.getByTestId('cart-count')).toHaveTextContent('10');
      expect(screen.getByTestId('cart-subtotal')).toHaveTextContent('100');
    });
  });

  describe('restoreLines (FLOW-06)', () => {
    it('restores saved session lines into an empty cart, validated and clamped', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('restore-lines'));

      // duplicate variant merges (2 + clamp(1000)=10 -> capped at 10);
      // the NaN-price line is dropped as invalid
      expect(screen.getByTestId('cart-items')).toHaveTextContent('1');
      expect(screen.getByTestId('line-0')).toHaveTextContent(
        'Session Product - Navy - M - Qty: 10 - Price: 50',
      );
      // guest carts are mirrored back into sessionStorage by the persist effect
      expect(sessionStorage.getItem('nerve.cart')).toContain('session-1');
    });

    it('restores session lines as authoritative even when cart has items', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('add-item'));
      await user.click(screen.getByTestId('restore-lines'));

      // After fix: restoreLines() always uses session data as authoritative
      // to fix cart inconsistency after comparison page navigation
      expect(screen.getByTestId('cart-items')).toHaveTextContent('1');
      expect(screen.getByTestId('line-0')).toHaveTextContent(
        'Session Product - Navy - M - Qty: 10 - Price: 50',
      );
    });

    it('ignores an empty payload', async () => {
      const user = userEvent.setup();

      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );

      await user.click(screen.getByTestId('restore-empty'));
      expect(screen.getByTestId('cart-items')).toHaveTextContent('0');
      expect(screen.getByTestId('cart-count')).toHaveTextContent('0');
    });
    it('never merges a saved session into a signed-in DB cart (Comparison -> Checkout double quantity)', async () => {
      authState.user = { id: 'user-1', email: 'u@example.test' };
      try {
        const user = userEvent.setup();
        render(
          <TestWrapper>
            <CartTestComponent />
          </TestWrapper>,
        );
        await user.click(screen.getByTestId('restore-lines'));
        expect(cartService.mergeGuestCart).not.toHaveBeenCalledWith(
          expect.arrayContaining([expect.objectContaining({ productId: 'session-1' })]),
        );
      } finally {
        authState.user = null;
      }
    });

    it('mirrors an emptied bag to the checkout session so removed items cannot come back', async () => {
      const user = userEvent.setup();
      render(
        <TestWrapper>
          <CartTestComponent />
        </TestWrapper>,
      );
      await user.click(screen.getByTestId('add-item'));
      expect(
        JSON.parse(localStorage.getItem('nerve.checkout-session') ?? '{}').cartLines,
      ).toHaveLength(1);
      await user.click(screen.getByTestId('remove-item'));
      expect(
        JSON.parse(localStorage.getItem('nerve.checkout-session') ?? '{}').cartLines,
      ).toHaveLength(0);
    });
  });
});
