import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  AlertTriangle,
  Truck,
  Banknote,
  RotateCcw,
  Ruler,
  Headphones,
  Instagram,
} from 'lucide-react';
import type { Product } from '../types';
import { productService } from '../services/productService';
import { categories } from '../data/products';
import CollectionPanels from '../components/home/CollectionPanels';
import { useCollections } from '../hooks/useCollections';
import { useSEO, useStructuredData } from '../lib/seo';
import { logError } from '../lib/sentry';
import HeroCarousel from '../components/home/HeroCarousel';
import ProductCard from '../components/product/ProductCard';
import Newsletter from '../components/home/Newsletter';
import Skeleton from '../components/ui/Skeleton';
import { SectionErrorBoundary } from '../components/ui/ErrorBoundary';
import { FREE_SHIPPING_THRESHOLD } from '../lib/storeConfig';
import { formatEGP } from '../lib/format';
import { useI18n } from '../lib/i18n';
import {
  safeLink,
  useSiteContent,
  useSiteContentState,
  type ProductPick,
} from '../lib/siteContent';
import { SocialGrid, TileGrid, usablePosts, usableTiles } from '../components/home/HomeTiles';
import ContentLink from '../components/ui/ContentLink';
import ResponsiveImage, { toObjectPosition } from '../components/ui/ResponsiveImage';
import { useCatalogFacets, withProducts } from '../hooks/useCatalogFacets';

const categoryTiles = categories
  .slice(1)
  .map(cat => ({
    name: cat,
    seed: `cat-${cat.toLowerCase().replace(/\s+/g, '-')}`,
  }))
  .slice(0, 6);

const socialTiles = [
  { id: 'ig-1', label: 'Lookbook' },
  { id: 'ig-2', label: 'Studio' },
  { id: 'ig-3', label: 'Street' },
  { id: 'ig-4', label: 'Drop day' },
  { id: 'ig-5', label: 'Fit check' },
  { id: 'ig-6', label: 'Community' },
];

/** Valid product picks, without repeats, in the admin's order. */
function pickedSlugs(items: ProductPick[]): string[] {
  const slugs = items
    .map(p => (typeof p.product === 'string' ? p.product.trim() : ''))
    .filter(slug => /^[a-z0-9][a-z0-9-]*$/.test(slug));
  return [...new Set(slugs)];
}

/** slug → admin thumbnail (only safe URLs). */
function thumbnails(items: ProductPick[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of items) {
    const img = safeLink(p.image);
    if (img && typeof p.product === 'string' && !out.has(p.product)) out.set(p.product, img);
  }
  return out;
}

/**
 * Products the admin picked, or the automatic list when none are picked. The
 * automatic list is requested at once, alongside the published content, so a
 * store without picks loads as fast as before; nothing is shown until the
 * content is known, so automatic products never flash before the picks.
 */
function useHomeProducts(
  ready: boolean,
  picks: ProductPick[],
  automatic: () => Promise<Product[]>,
  label: string,
) {
  const slugKey = pickedSlugs(picks).join(',');
  const [auto] = useState(() => {
    const p = automatic();
    p.catch(() => undefined); // handled where it is used
    return p;
  });
  const [state, setState] = useState<{ products: Product[]; loading: boolean; error: boolean }>({
    products: [],
    loading: true,
    error: false,
  });
  useEffect(() => {
    if (!ready) return;
    let mounted = true;
    const wanted = slugKey ? slugKey.split(',') : [];
    const load = wanted.length
      ? productService
          .getBySlugs(wanted)
          // Every picked product was removed or hidden: fall back to automatic.
          .then(picked => (picked.length > 0 ? picked : auto))
      : auto;
    load
      .then(data => {
        if (mounted) setState({ products: data ?? [], loading: false, error: false });
      })
      .catch(error => {
        if (!mounted) return;
        logError(`Failed to load ${label}:`, error);
        // Never substitute demo products: buyers must not see fake inventory (BUG-07).
        setState({ products: [], loading: false, error: true });
      });
    return () => {
      mounted = false;
    };
  }, [ready, slugKey, auto, label]);
  return state;
}

const productGridClass = 'grid grid-cols-2 md:grid-cols-4 gap-x-5 gap-y-10';

function ProductGridSkeleton() {
  return (
    <div className={productGridClass} aria-hidden="true">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="space-y-3">
          <Skeleton className="aspect-[4/5] w-full" />
          <Skeleton variant="text" count={2} height="h-3" />
        </div>
      ))}
    </div>
  );
}

function SectionHeading({
  id,
  eyebrow,
  title,
  href,
  linkLabel,
  eyebrowClass = 'text-navy/70',
  titleClass = '',
}: {
  id?: string;
  eyebrow: string;
  title: string;
  href?: string;
  linkLabel?: string;
  eyebrowClass?: string;
  titleClass?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-end justify-between gap-4 mb-10 md:mb-14">
      <div>
        <p className={`nv-eyebrow mb-2 ${eyebrowClass}`}>{t(eyebrow)}</p>
        <h2 id={id} className={`nv-heading text-4xl md:text-6xl ${titleClass}`}>
          {t(title)}
        </h2>
      </div>
      {href && linkLabel && (
        <Link
          to={href}
          className="hidden sm:inline-flex nv-eyebrow items-center gap-2 hover:opacity-60 shrink-0"
        >
          {t(linkLabel)} <ArrowRight size={14} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

const trustItems = [
  {
    id: 'shipping',
    icon: Truck,
    titleKey: 'Free shipping over threshold',
    bodyKey: 'Free standard shipping on orders over',
    link: '/shipping',
    linkKey: 'Shipping',
  },
  {
    id: 'cod',
    icon: Banknote,
    titleKey: 'Cash on Delivery',
    bodyKey: 'Cash on delivery across Egypt',
    link: '/faq',
    linkKey: 'FAQ',
  },
  {
    id: 'returns',
    icon: RotateCcw,
    titleKey: 'Easy returns',
    bodyKey: 'Free returns within 7 days of delivery on unworn items.',
    link: '/returns',
    linkKey: 'Returns',
  },
  {
    id: 'size',
    icon: Ruler,
    titleKey: 'Size Guide',
    bodyKey: 'Find your fit before you order',
    link: '/size-guide',
    linkKey: 'Size Guide',
  },
  {
    id: 'support',
    icon: Headphones,
    titleKey: 'Need help?',
    bodyKey: 'Real people, based in Alexandria',
    link: '/contact',
    linkKey: 'Contact',
  },
] as const;

/** Admin-managed campaign banner; renders nothing unless published and enabled. */
function PromoBanner() {
  const promo = useSiteContent('promo_banner');
  if (!promo.enabled || !promo.title.trim()) return null;
  const image = safeLink(promo.image) ?? '';
  const mobileImage = safeLink(promo.mobile_image) ?? '';
  const cta = safeLink(promo.cta_link);
  return (
    <section
      className="bg-mist text-navy px-5 md:px-8 py-10 md:py-14"
      aria-labelledby="promo-banner-heading"
      data-testid="promo-banner"
    >
      <div className="mx-auto max-w-[1600px] flex flex-col md:flex-row md:items-center gap-6 md:gap-10">
        {(image || mobileImage) && (
          <ResponsiveImage
            desktopSrc={image}
            mobileSrc={mobileImage}
            alt=""
            position={toObjectPosition(promo.image_position)}
            desktopSizes="(min-width: 1024px) 480px, 40vw"
            mobileSizes="calc(100vw - 40px)"
            maxWidth={1280}
            className="w-full aspect-[4/5] sm:aspect-[4/3] md:w-[40%] md:max-w-[480px] md:shrink-0"
            testId="promo-image"
          />
        )}
        <div className="flex-1">
          <h2 id="promo-banner-heading" className="nv-heading text-3xl md:text-5xl mb-3">
            {promo.title}
          </h2>
          {promo.text && <p className="text-navy/70 max-w-2xl mb-5">{promo.text}</p>}
          {cta && promo.cta_label && (
            <ContentLink
              to={cta}
              className="inline-flex items-center gap-2 bg-navy text-white nv-eyebrow px-7 py-3.5 hover:bg-navy-2 transition-colors"
            >
              {promo.cta_label} <ArrowRight size={14} aria-hidden="true" />
            </ContentLink>
          )}
        </div>
      </div>
    </section>
  );
}

export default function Home() {
  const { t } = useI18n();
  // Section toggles, promo banner and social links: Admin → Content.
  const { value: sections, ready: sectionsReady } = useSiteContentState('home_sections');
  const instagram = safeLink(useSiteContent('social').instagram);
  const instagramLabel = (() => {
    try {
      const seg = instagram ? new URL(instagram).pathname.split('/').filter(Boolean)[0] : '';
      return seg ? `@${seg}` : 'Instagram';
    } catch {
      return 'Instagram';
    }
  })();
  useSEO({
    title: 'NERVE — Cool but Chic | Contemporary Egyptian Concept Store',
    description:
      'A contemporary concept store built around individuality, movement, and the pieces that become part of your everyday identity. Cool but chic. EST 2026.',
    keywords: 'fashion, streetwear, concept store, contemporary clothing, Egyptian fashion',
    ogImage: 'https://www.nerveey.shop/og-image.png',
  });

  const {
    products: newDrop,
    loading: loadingNewDrop,
    error: newDropError,
  } = useHomeProducts(
    sectionsReady,
    sections.new_drop_items,
    () => productService.getNewDrop(),
    'new drop',
  );
  const {
    products: bestSellers,
    loading: loadingBestSellers,
    error: bestSellersError,
  } = useHomeProducts(
    sectionsReady,
    sections.best_seller_items,
    () => productService.getBestSellers(),
    'best sellers',
  );
  const newDropThumbs = thumbnails(sections.new_drop_items);
  const bestSellerThumbs = thumbnails(sections.best_seller_items);
  const collectionTiles = usableTiles(sections.collection_items);
  const pickedCategoryTiles = usableTiles(sections.category_items);
  const wildPosts = usablePosts(sections.in_the_wild_items);
  // Category tiles that would open an empty page are left out; empty
  // collections stay, marked Coming soon.
  const facets = useCatalogFacets();
  const collectionList = useCollections();
  const visibleCategories = withProducts(
    categoryTiles,
    facets,
    c => c.name,
    f => f.categories,
  );

  useStructuredData({
    '@type': 'ItemList',
    name: 'NERVE New Drop',
    itemListElement: newDrop.slice(0, 8).map((p, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: p.name,
      url: `https://www.nerveey.shop/product/${p.slug}`,
    })),
  });

  return (
    <>
      {/* 1 — Hero */}
      <HeroCarousel facets={facets} />

      {/* Campaign banner — Admin → Content → Promo banner */}
      <PromoBanner />

      {/* 2 — New Drop / featured product grid */}
      {sections.show_new_drop && (
        <section
          className="bg-white text-navy py-16 md:py-24 px-5 md:px-8"
          aria-labelledby="new-drop-heading"
        >
          <div className="mx-auto max-w-[1600px]">
            <div className="flex items-end justify-between mb-10 md:mb-14">
              <div>
                <p className="nv-eyebrow text-navy/70 mb-2">{t('Just Landed')}</p>
                <h2 id="new-drop-heading" className="nv-heading text-4xl md:text-6xl">
                  {t('The New Drop')}
                </h2>
              </div>
              <Link
                to="/shop"
                className="hidden sm:inline-flex nv-eyebrow items-center gap-2 hover:opacity-60"
              >
                {t('View All')} <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>

            <SectionErrorBoundary
              fallback={
                <div className="text-center py-12">
                  <AlertTriangle className="w-8 h-8 text-navy/30 mx-auto mb-3" aria-hidden="true" />
                  <p className="text-navy/60 text-sm">
                    {t('Unable to load products. Please try refreshing.')}
                  </p>
                </div>
              }
            >
              {loadingNewDrop ? (
                <ProductGridSkeleton />
              ) : newDropError ? (
                <div className="text-center py-12">
                  <AlertTriangle className="w-8 h-8 text-navy/30 mx-auto mb-3" aria-hidden="true" />
                  <p className="text-navy/60 text-sm">
                    {t('Unable to load products. Please try refreshing.')}
                  </p>
                </div>
              ) : newDrop.length > 0 ? (
                <div className={productGridClass}>
                  {newDrop.slice(0, 8).map(p => (
                    <ProductCard key={p.id} product={p} thumbnail={newDropThumbs.get(p.slug)} />
                  ))}
                </div>
              ) : (
                <div className="text-center py-12">
                  <p className="text-navy/60 text-sm">{t('No products yet')}</p>
                  <p className="text-navy/60 text-sm mt-1">
                    {t('Check back soon — new drops land regularly.')}
                  </p>
                </div>
              )}
            </SectionErrorBoundary>

            <div className="mt-10 sm:hidden">
              <Link
                to="/shop"
                className="nv-eyebrow inline-flex items-center gap-2 hover:opacity-60"
              >
                {t('View All')} <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* 3 — The three collections, photos from storage, each opening its products */}
      {sections.show_collections && (
        <section className="bg-navy py-16 md:py-24" aria-labelledby="home-collections">
          <div className="mx-auto max-w-[1600px]">
            <div className="px-5 md:px-8">
              <p className="nv-eyebrow text-white/70 mb-2">{t('Curated Edits')}</p>
              <h2 id="home-collections" className="nv-heading text-4xl md:text-6xl mb-10 md:mb-14">
                {t('Collections')}
              </h2>
            </div>
            <div className="px-1 md:px-8">
              {!sectionsReady ? (
                <div className="grid grid-cols-1 gap-1 sm:grid-cols-3" aria-hidden="true">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="aspect-[3/4] animate-pulse bg-navy-2" />
                  ))}
                </div>
              ) : collectionTiles.length > 0 ? (
                <TileGrid
                  tiles={collectionTiles}
                  gridClass="grid grid-cols-1 gap-1 sm:grid-cols-3"
                  aspectClass="aspect-[3/4]"
                  sizes="(min-width: 640px) 33vw, 100vw"
                  testId="home-collection-tiles"
                  tone="dark"
                />
              ) : (
                <CollectionPanels collections={collectionList} facets={facets} />
              )}
            </div>
          </div>
        </section>
      )}

      {/* 5 — Shop by category */}
      {sections.show_categories &&
        sectionsReady &&
        (pickedCategoryTiles.length > 0 || visibleCategories.length > 0) && (
          <section
            className="bg-white text-navy py-16 md:py-24 px-5 md:px-8"
            aria-labelledby="categories-heading"
          >
            <div className="mx-auto max-w-[1600px]">
              <SectionHeading
                id="categories-heading"
                eyebrow="Browse"
                title="Shop by Category"
                href="/shop"
                linkLabel="Shop all"
              />
              {pickedCategoryTiles.length > 0 ? (
                <TileGrid
                  tiles={pickedCategoryTiles}
                  gridClass="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4"
                  aspectClass="aspect-[3/4]"
                  sizes="(min-width: 1024px) 16vw, (min-width: 768px) 33vw, 50vw"
                  testId="home-category-tiles"
                />
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                  {visibleCategories.map((c, i) => (
                    <Link
                      key={c.name}
                      to={`/shop?category=${encodeURIComponent(c.name)}`}
                      className="group relative aspect-[3/4] overflow-hidden block bg-navy focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:outline-offset-4"
                    >
                      <div
                        className={`absolute inset-0 ${
                          i % 2 === 0 ? 'nv-checker-inv' : 'nv-checker'
                        } opacity-25`}
                        aria-hidden="true"
                      />
                      <div
                        className="absolute inset-0 bg-navy/70 group-hover:bg-navy/45 transition-colors duration-500"
                        aria-hidden="true"
                      />
                      <div className="absolute inset-0 flex items-end p-4">
                        <span className="nv-heading text-xl md:text-2xl text-white leading-tight">
                          {c.name}
                        </span>
                      </div>
                      <span
                        className="absolute bottom-4 end-4 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                        aria-hidden="true"
                      >
                        <ArrowRight size={16} />
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

      {/* 6 — Best sellers */}
      {sections.show_best_sellers && (
        <section
          className="bg-white text-navy border-t border-navy/10 py-16 md:py-24 px-5 md:px-8"
          aria-labelledby="best-sellers-heading"
        >
          <div className="mx-auto max-w-[1600px]">
            <div className="flex items-end justify-between mb-10 md:mb-14">
              <div>
                <p className="nv-eyebrow text-navy/70 mb-2">{t('Fan Favorites')}</p>
                <h2 id="best-sellers-heading" className="nv-heading text-4xl md:text-6xl">
                  {t('Best Sellers')}
                </h2>
              </div>
              <Link
                to="/shop?sort=best-selling"
                className="hidden sm:inline-flex nv-eyebrow items-center gap-2 hover:opacity-60"
              >
                {t('View All')} <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>

            <SectionErrorBoundary
              fallback={
                <div className="text-center py-12">
                  <AlertTriangle className="w-8 h-8 text-navy/30 mx-auto mb-3" aria-hidden="true" />
                  <p className="text-navy/60 text-sm">
                    {t('Unable to load products. Please try refreshing.')}
                  </p>
                </div>
              }
            >
              {loadingBestSellers ? (
                <ProductGridSkeleton />
              ) : bestSellersError ? (
                <div className="text-center py-12">
                  <AlertTriangle className="w-8 h-8 text-navy/30 mx-auto mb-3" aria-hidden="true" />
                  <p className="text-navy/60 text-sm">
                    {t('Unable to load products. Please try refreshing.')}
                  </p>
                </div>
              ) : bestSellers.length > 0 ? (
                <div className={productGridClass}>
                  {bestSellers.slice(0, sections.best_seller_items.length > 0 ? 8 : 4).map(p => (
                    <ProductCard key={p.id} product={p} thumbnail={bestSellerThumbs.get(p.slug)} />
                  ))}
                </div>
              ) : (
                <div className="text-center py-12">
                  <p className="text-navy/60 text-sm">{t('No products yet')}</p>
                </div>
              )}
            </SectionErrorBoundary>
          </div>
        </section>
      )}

      {/* 7 — Trust / service */}
      {sections.show_trust && (
        <section
          className="bg-mist text-navy py-14 md:py-20 px-5 md:px-8"
          aria-labelledby="trust-heading"
        >
          <div className="mx-auto max-w-[1600px]">
            <h2 id="trust-heading" className="sr-only">
              {t('Shop with confidence')}
            </h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-6">
              {trustItems.map(item => {
                const Icon = item.icon;
                return (
                  <li key={item.id} className="flex flex-col gap-2">
                    <Icon size={22} strokeWidth={1.5} className="text-navy" aria-hidden="true" />
                    <h3 className="nv-eyebrow text-navy">{t(item.titleKey)}</h3>
                    <p className="text-sm text-navy/70 leading-snug">
                      {item.id === 'shipping'
                        ? `${t(item.bodyKey)} ${formatEGP(FREE_SHIPPING_THRESHOLD)}`
                        : t(item.bodyKey)}
                    </p>
                    <Link
                      to={item.link}
                      className="text-xs nv-eyebrow underline underline-offset-4 hover:opacity-60 mt-1"
                    >
                      {t(item.linkKey)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}

      {/* 8 — Social proof → honest Instagram path (no fabricated UGC photos) */}
      {sections.show_in_the_wild && sectionsReady && (instagram || wildPosts.length > 0) && (
        <section className="bg-navy py-16 md:py-24 px-5 md:px-8">
          <div className="mx-auto max-w-[1600px]">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
              <div>
                <p className="nv-eyebrow text-white mb-2">{t('On Instagram')}</p>
                <h2 className="nv-heading text-4xl md:text-6xl">{t('Nerve in the Wild')}</h2>
              </div>
              {instagram && (
                <a
                  href={instagram}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex nv-eyebrow items-center gap-2 hover:opacity-60"
                >
                  <Instagram size={16} aria-hidden="true" /> {instagramLabel}{' '}
                  <ArrowRight size={14} aria-hidden="true" />
                </a>
              )}
            </div>
            {wildPosts.length > 0 ? (
              <SocialGrid posts={wildPosts} profile={instagram} />
            ) : (
              <ul className="grid grid-cols-3 md:grid-cols-6 gap-1.5">
                {socialTiles.map((tile, i) => (
                  <li key={tile.id}>
                    <a
                      href={instagram ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="group aspect-square overflow-hidden block bg-navy-2 relative focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                      aria-label={`${t('Nerve in the Wild')} — ${tile.label} (${t(
                        'Open Instagram',
                      )})`}
                    >
                      <div
                        className={`absolute inset-0 ${
                          i % 2 === 0 ? 'nv-checker-inv' : 'nv-checker'
                        } opacity-20 group-hover:opacity-40 transition-opacity`}
                        aria-hidden="true"
                      />
                      <div className="absolute inset-0 flex items-center justify-center text-white/80 group-hover:text-white transition-colors">
                        <Instagram size={22} strokeWidth={1.5} aria-hidden="true" />
                      </div>
                      <span className="absolute bottom-2 start-2 text-[11px] nv-eyebrow text-white">
                        {tile.label}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* 9 — Newsletter */}
      {sections.show_newsletter && <Newsletter />}
    </>
  );
}
