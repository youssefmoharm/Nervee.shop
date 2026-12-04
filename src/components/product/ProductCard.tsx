import { useState, memo } from 'react';
import { Link } from 'react-router-dom';
import { Heart, Plus, Eye, BarChart3, Ruler } from 'lucide-react';
import type { Product, Size } from '../../types';
import { useCart } from '../../context/CartContext';
import { useWishlist } from '../../context/WishlistContext';
import { useToast } from '../../context/ToastContext';
import { useQuickView } from '../../context/QuickViewContext';
import { useComparison } from '../../hooks/useComparison';
import OptimizedImage from '../ui/OptimizedImage';
import { optimizedSrcSet } from '../../services/variantImageService';
import { formatEGP } from '../../lib/format';
import { useI18n } from '../../lib/i18n';

const ProductCard = memo(function ProductCard({
  product,
  priority = false,
  thumbnail,
}: {
  product: Product;
  /**
   * Photo chosen in Admin → Content for this spot (home page). Shown for the
   * first colour until the shopper hovers or picks another colour.
   */
  thumbnail?: string | null;
  /** First row of a grid: load eagerly with high priority (it is the LCP image). */
  priority?: boolean;
}) {
  const { t } = useI18n();
  const [colorIdx, setColorIdx] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const { addLine } = useCart();
  const { toggle, has } = useWishlist();
  const { showToast } = useToast();
  const { open: openQuickView } = useQuickView();
  const {
    add: addToComparison,
    remove: removeFromComparison,
    has: inComparison,
    isFull,
  } = useComparison();

  const color = product.colors[colorIdx] ??
    product.colors[0] ?? { name: '', hex: '#ccc', image: '/placeholder-product.svg' };
  const wished = has(product.id);
  const cardImage =
    hovered && color.hoverImage
      ? color.hoverImage
      : thumbnail && colorIdx === 0
      ? thumbnail
      : color.image;

  const isSoldOut = product.sizes.length > 0 && product.sizes.every(s => !s.inStock);

  // Check if product is new (created within last 7 days)
  const createdDate = new Date(product.createdAt);
  const daysSinceCreation = Math.floor(
    (new Date().getTime() - createdDate.getTime()) / (1000 * 60 * 60 * 24),
  );
  const isNew = daysSinceCreation <= 7;

  // Mock trending indicator (would be based on views/sales in real app)
  const isTrending = product.isBestSeller || product.badge === 'BEST SELLER';

  const handleQuickAdd = (size: Size) => {
    addLine({
      productId: product.id,
      name: product.name,
      slug: product.slug,
      image: color.image,
      price: product.price,
      color: color.name,
      size,
      quantity: 1,
      category: product.category,
    });
    showToast(`${t('Added')} ${product.name} ${t('to bag')}`, 'success', 3000);
    setQuickAddOpen(false);
  };

  const handleToggleComparison = () => {
    if (inComparison(product.id)) {
      removeFromComparison(product.id);
      showToast(t('Removed from comparison'), 'info', 3000);
    } else {
      if (isFull) {
        showToast(t('You can only compare up to 3 products'), 'error', 3000);
        return;
      }
      addToComparison(product);
      showToast(t('Added to comparison'), 'success', 3000);
    }
  };

  return (
    <div
      data-testid="product-card"
      className="group relative"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setQuickAddOpen(false);
      }}
    >
      <div className="relative aspect-[4/5] overflow-hidden bg-mist">
        <Link to={`/product/${product.slug}`} aria-label={product.name}>
          <OptimizedImage
            src={cardImage}
            srcSet={optimizedSrcSet(cardImage, 960)}
            sizes="(min-width: 1024px) 25vw, (min-width: 768px) 33vw, 50vw"
            priority={priority}
            alt={product.name}
            className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.045]"
          />
        </Link>

        {/* Scarcity badges */}
        <div className="absolute top-3 start-3 space-y-2 flex flex-col">
          {isSoldOut && (
            <span className="block bg-navy text-white text-[10px] font-semibold tracking-widest2 uppercase px-2.5 py-1">
              {t('Sold Out')}
            </span>
          )}

          {product.badge && (
            <span className="block bg-navy text-white text-[10px] font-semibold tracking-widest2 uppercase px-2.5 py-1">
              {product.badge}
            </span>
          )}

          {!isSoldOut && isTrending && !product.badge && (
            <span className="block bg-orange-500 text-white text-[10px] font-semibold tracking-widest2 uppercase px-2.5 py-1">
              {t('Trending')}
            </span>
          )}

          {!isSoldOut && isNew && !product.badge && (
            <span className="block bg-green-600 text-white text-[10px] font-semibold tracking-widest2 uppercase px-2.5 py-1">
              {t('New')}
            </span>
          )}
        </div>

        <button
          type="button"
          aria-label={wished ? t('Remove from wishlist') : t('Add to wishlist')}
          aria-pressed={wished}
          onClick={() =>
            toggle({
              productId: product.id,
              name: product.name,
              slug: product.slug,
              image: color.image,
              price: product.price,
              category: product.category,
            })
          }
          className="absolute top-3 end-3 w-11 h-11 rounded-full bg-white/90 flex items-center justify-center transition-transform hover:scale-110"
        >
          <Heart
            size={15}
            className={wished ? 'fill-navy text-navy' : 'text-navy'}
            strokeWidth={1.75}
          />
        </button>

        {/* Quick add + Quick view — always available on touch; hover-reveal on desktop */}
        <div
          className={`absolute inset-x-0 bottom-0 flex flex-col gap-1 transition-all duration-300 ${
            hovered
              ? 'translate-y-0 opacity-100'
              : 'md:translate-y-2 md:opacity-0 md:pointer-events-none'
          }`}
        >
          {!quickAddOpen ? (
            <>
              <button
                type="button"
                onClick={() => setQuickAddOpen(true)}
                className="w-full bg-navy text-white text-xs font-semibold tracking-widest2 uppercase py-2.5 flex items-center justify-center gap-2 hover:bg-navy-2 transition-colors"
              >
                <Plus size={14} aria-hidden="true" /> {t('Quick Add')}
              </button>
              <button
                type="button"
                onClick={() => openQuickView(product)}
                className="w-full bg-navy/80 text-white text-xs font-semibold tracking-widest2 uppercase py-2.5 flex items-center justify-center gap-2 hover:bg-navy transition-colors"
              >
                <Eye size={14} aria-hidden="true" /> {t('Quick View')}
              </button>
            </>
          ) : (
            <div className="bg-navy p-2 flex flex-wrap gap-1.5">
              {product.sizes.map(s => (
                <button
                  type="button"
                  key={s.size}
                  disabled={!s.inStock}
                  onClick={() => handleQuickAdd(s.size)}
                  className="flex-1 min-w-[38px] text-[11px] font-medium py-2 border border-white/25 text-white disabled:text-white/25 disabled:border-white/10 hover:bg-white hover:text-navy transition-colors disabled:hover:bg-transparent disabled:hover:text-white/25"
                >
                  {s.size}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="pt-3 text-navy">
        <div className="flex items-start justify-between gap-2">
          <Link to={`/product/${product.slug}`}>
            <h3 className="nv-edit text-sm font-semibold uppercase tracking-wide hover:text-navy/60 transition-colors">
              {product.name}
            </h3>
          </Link>
        </div>
        <div className="flex items-center gap-2 mt-1">
          <span data-testid="product-price" className="text-sm font-medium">
            {formatEGP(product.price)}
          </span>
          {product.compareAtPrice && (
            <span className="text-sm text-navy/60 line-through">
              {formatEGP(product.compareAtPrice)}
            </span>
          )}
        </div>

        {product.colors.length > 1 && (
          <div className="flex items-center gap-1.5 mt-2">
            {product.colors.map((c, i) => (
              <button
                key={c.name}
                aria-label={`Select color: ${c.name}`}
                onClick={() => setColorIdx(i)}
                className={`w-6 h-6 rounded-full border transition-all ${
                  i === colorIdx
                    ? 'ring-1 ring-offset-2 ring-offset-white ring-navy'
                    : 'border-navy/20'
                }`}
                style={{
                  backgroundColor: c.hex,
                  borderColor: c.hex === '#FFFFFF' ? '#A7A7A7' : c.hex,
                }}
              />
            ))}
          </div>
        )}

        {/* Compare button */}
        <button
          onClick={handleToggleComparison}
          className={`w-full mt-3 text-xs font-semibold tracking-widest2 uppercase py-2 px-3 rounded flex items-center justify-center gap-2 transition-colors ${
            inComparison(product.id)
              ? 'bg-navy text-white hover:bg-navy-2'
              : 'bg-navy/10 text-navy hover:bg-navy/20'
          }`}
        >
          <BarChart3 size={14} />
          {inComparison(product.id) ? t('In Comparison') : t('Compare')}
        </button>

        {/* Find My Size button */}
        <Link
          to="/size-guide"
          className="w-full mt-2 text-xs font-semibold tracking-widest2 uppercase py-2 px-3 rounded flex items-center justify-center gap-2 transition-colors bg-mist text-navy hover:bg-mist/75"
        >
          <Ruler size={14} />
          {t('Find My Size')}
        </Link>
      </div>
    </div>
  );
});

export default ProductCard;
