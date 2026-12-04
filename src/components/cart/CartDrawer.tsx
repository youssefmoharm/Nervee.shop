import { Link, useNavigate } from 'react-router-dom';
import PolicyNotes from '../product/PolicyNotes';
import { safeImageSrc } from '../../lib/images';
import { Minus, Plus, X } from 'lucide-react';
import FocusTrap from 'focus-trap-react';
import { useCart } from '../../context/CartContext';
import { useRef, useEffect } from 'react';
import EmptyState from '../ui/EmptyState';
import { formatEGP } from '../../lib/format';
import { useI18n } from '../../lib/i18n';

export default function CartDrawer() {
  const { t } = useI18n();
  const { lines, isOpen, closeCart, removeLine, updateQuantity, subtotal } = useCart();
  const firstItemRef = useRef<HTMLLIElement>(null);
  const navigate = useNavigate();

  // Focus management: move focus to first item when drawer opens
  useEffect(() => {
    if (isOpen && firstItemRef.current) {
      firstItemRef.current.focus();
    }
  }, [isOpen]);

  // Escape closes the drawer (FocusTrap's escapeDeactivates only unfocuses).
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCart();
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, closeCart]);

  if (!isOpen) {
    return null;
  }

  return (
    <>
      <FocusTrap
        active={isOpen}
        focusTrapOptions={{
          clickOutsideDeactivates: true,
          escapeDeactivates: true,
        }}
      >
        <div className="contents">
          <button
            type="button"
            aria-label={t('Close overlay')}
            className="fixed inset-0 z-[60] bg-navy/60 backdrop-blur-sm border-0 p-0"
            onClick={closeCart}
          />
          <aside
            data-testid="cart-drawer"
            className="fixed top-0 end-0 z-[70] h-full w-full sm:w-[420px] max-w-[100vw] bg-white text-navy flex flex-col"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cart-drawer-title"
          >
            <div className="flex items-center justify-between px-6 h-16 border-b border-navy/10">
              <h2 id="cart-drawer-title" className="nv-eyebrow">
                {t('Your Bag')} ({lines.reduce((n, l) => n + l.quantity, 0)})
              </h2>
              <button
                aria-label={t('Close bag')}
                data-testid="close-bag"
                onClick={closeCart}
                className="w-11 h-11 flex items-center justify-center"
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto nv-scroll px-6 py-6">
              {lines.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center">
                  <EmptyState
                    title={t('Your bag is empty')}
                    body={t('Find something you love and it will show up here.')}
                  />
                  <Link
                    to="/shop"
                    onClick={closeCart}
                    className="mt-4 nv-eyebrow border border-navy px-6 py-3 hover:bg-navy hover:text-white transition-colors"
                  >
                    {t('Shop the Drop')}
                  </Link>
                </div>
              ) : (
                <ul className="space-y-6">
                  {lines.map((line, idx) => (
                    <li
                      key={`${line.productId}-${line.color}-${line.size}`}
                      data-testid="cart-item"
                      ref={idx === 0 ? firstItemRef : null}
                      tabIndex={idx === 0 ? 0 : -1}
                      className="flex gap-4"
                    >
                      <Link
                        to={`/product/${line.slug}`}
                        onClick={closeCart}
                        className="w-20 h-24 bg-mist flex-shrink-0 overflow-hidden"
                      >
                        <img
                          decoding="async"
                          loading="lazy"
                          src={safeImageSrc(line.image)}
                          alt={line.name}
                          className="w-full h-full object-cover"
                        />
                      </Link>
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between gap-2">
                          <Link
                            to={`/product/${line.slug}`}
                            onClick={closeCart}
                            className="nv-edit text-sm font-semibold uppercase truncate"
                          >
                            {line.name}
                          </Link>
                          <button
                            type="button"
                            aria-label={t('Remove item')}
                            data-testid="remove-item"
                            onClick={() => removeLine(line.productId, line.color, line.size)}
                            className="p-2 -m-1 text-navy/60 hover:text-navy transition-colors flex-shrink-0"
                          >
                            <X size={15} />
                          </button>
                        </div>
                        <p className="text-xs text-navy/60 mt-1">
                          {line.color} / {line.size}
                        </p>
                        <div className="flex items-center justify-between mt-3">
                          <div className="flex items-center border border-navy/20">
                            <button
                              type="button"
                              aria-label={t('Decrease quantity')}
                              onClick={() =>
                                updateQuantity(
                                  line.productId,
                                  line.color,
                                  line.size,
                                  line.quantity - 1,
                                )
                              }
                              className="w-9 h-9 flex items-center justify-center hover:bg-mist transition-colors"
                            >
                              <Minus size={12} />
                            </button>
                            <span className="w-8 text-center text-sm">{line.quantity}</span>
                            <button
                              type="button"
                              aria-label={t('Increase quantity')}
                              onClick={() =>
                                updateQuantity(
                                  line.productId,
                                  line.color,
                                  line.size,
                                  line.quantity + 1,
                                )
                              }
                              className="w-9 h-9 flex items-center justify-center hover:bg-mist transition-colors"
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                          <span className="text-sm font-medium">
                            {formatEGP(line.price * line.quantity)}
                          </span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {lines.length > 0 && (
              <div className="border-t border-navy/10 px-6 py-6 space-y-4">
                <div className="flex justify-between text-sm">
                  <span className="text-navy/60">{t('Subtotal')}</span>
                  <span data-testid="cart-subtotal" className="font-semibold">
                    {formatEGP(subtotal)}
                  </span>
                </div>
                <p className="text-xs text-navy/60">
                  {t('Shipping and taxes calculated at checkout.')}
                </p>
                <PolicyNotes />
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    e.preventDefault();
                    closeCart();
                    navigate('/checkout');
                  }}
                  data-testid="cart-checkout"
                  className="block text-center bg-navy text-white nv-eyebrow py-4 hover:bg-navy-2 transition-colors active:bg-navy/90 w-full"
                >
                  {t('Checkout')}
                </button>
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    e.preventDefault();
                    closeCart();
                    navigate('/cart');
                  }}
                  data-testid="view-bag"
                  className="block text-center nv-eyebrow py-3 text-navy/60 hover:text-navy transition-colors"
                >
                  {t('View Bag')}
                </button>
              </div>
            )}
          </aside>
        </div>
      </FocusTrap>
    </>
  );
}
