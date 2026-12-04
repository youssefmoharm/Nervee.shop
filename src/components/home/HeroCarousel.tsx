import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import type { CatalogFacets } from '../../services/productService';
import { optimizedSrcSet, optimizedUrl, preloadImage } from '../../services/variantImageService';
import ResponsiveImage, {
  currentVariant,
  resolveVariants,
  toObjectPosition,
} from '../ui/ResponsiveImage';
import { CONTENT_DEFAULTS, safeLink, useSiteContent, type HeroSlide } from '../../lib/siteContent';
import ContentLink from '../ui/ContentLink';

interface CarouselSlide {
  id: string;
  eyebrow: string;
  description: string;
  ctaLabel: string;
  ctaLink: string;
  /** Collection the CTA opens; while it has no products the CTA opens the shop instead. */
  collectionId?: string;
  /** Desktop photo URL (Supabase Storage) or site path. */
  image: string;
  /** Phone photo; either photo stands in for the other. Both empty: plain navy hero. */
  mobileImage: string;
  /** CSS object-position chosen in the admin (default: centered). */
  position?: string;
}

function toSlide(s: HeroSlide, i: number): CarouselSlide {
  const link = s.cta_link;
  return {
    id: `slide-${i + 1}`,
    eyebrow: s.eyebrow,
    description: s.description ?? '',
    ctaLabel: s.cta_label || 'Shop now',
    ctaLink: link,
    collectionId: /^\/collections\/([a-z0-9-]+)\/?$/.exec(link)?.[1],
    // Only site paths and https URLs (Supabase Storage) are used as photos.
    image: safeLink(s.image) ?? '',
    mobileImage: safeLink(s.mobile_image) ?? '',
    position: s.image_position ? toObjectPosition(s.image_position) : undefined,
  };
}

/** The built-in slides (slider photos in Storage), used until Admin → Content publishes others. */
export const slides: CarouselSlide[] = CONTENT_DEFAULTS.home_hero.slides.map(toSlide);

/**
 * Editorial slides — managed in Admin → Content → Home hero. No discount
 * claims unless a live promo backs them.
 */
function useSlides(): CarouselSlide[] {
  const { slides: published } = useSiteContent('home_hero');
  const valid = published.filter(
    s => s && typeof s.eyebrow === 'string' && s.eyebrow.trim() && safeLink(s.cta_link),
  );
  return valid.length ? valid.map(toSlide) : slides;
}

/**
 * Where a slide's main button goes. A collection with nothing on sale (or
 * while the catalog is loading) sends shoppers to the shop instead of an
 * empty page; if the catalog cannot be read, the slide keeps its own link.
 */
export function slideCta(
  slide: CarouselSlide,
  facets: CatalogFacets | null | undefined,
): { label: string; link: string; isShopAll: boolean } {
  const live =
    !slide.collectionId || facets === null || !!facets?.collectionIds.has(slide.collectionId);
  return live
    ? { label: slide.ctaLabel, link: slide.ctaLink, isShopAll: false }
    : { label: 'Shop all', link: '/shop', isShopAll: true };
}

/**
 * How wide each version is drawn. A landscape desktop photo fills the
 * screen; a portrait photo standing in on a wide screen is shown whole at
 * full height, about 9/16 of the viewport height wide.
 */
function heroSizes(slide: CarouselSlide) {
  const v = resolveVariants(slide.image, slide.mobileImage);
  return {
    desktopSizes: v.desktopIsFallback ? '57vh' : '100vw',
    mobileSizes: '100vw',
  };
}

/** The photo this screen will show for a slide (to warm the next one). */
function slidePhoto(slide: CarouselSlide) {
  const v = resolveVariants(slide.image, slide.mobileImage);
  const variant = currentVariant();
  const original = variant === 'mobile' ? v.mobile : v.desktop;
  const sizes = heroSizes(slide)[variant === 'mobile' ? 'mobileSizes' : 'desktopSizes'];
  return { original, sizes, src: optimizedUrl(original, 1920), srcSet: optimizedSrcSet(original) };
}

/**
 * Where a portrait photo sits on a wide screen when shown whole: to the
 * right, clear of the text on the left (unless the admin chose a focus).
 */
function desktopPosition(slide: CarouselSlide): string {
  if (slide.position) return slide.position;
  return resolveVariants(slide.image, slide.mobileImage).desktopIsFallback
    ? 'right center'
    : 'center';
}

const AUTOPLAY_MS = 6000;

export default function HeroCarousel({ facets }: { facets?: CatalogFacets | null }) {
  const { t } = useI18n();
  const slides = useSlides();
  const count = slides.length;
  const [rawSlide, setCurrentSlide] = useState(0);
  const currentSlide = rawSlide % count;
  const [isPaused, setIsPaused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const clearResumeTimer = () => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  };

  useEffect(() => () => clearResumeTimer(), []);

  const goToSlide = useCallback((index: number) => {
    setCurrentSlide(index);
    clearResumeTimer();
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null;
    }, AUTOPLAY_MS);
  }, []);

  const nextSlide = useCallback(() => {
    setCurrentSlide(prev => (prev + 1) % count);
    clearResumeTimer();
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null;
    }, AUTOPLAY_MS);
  }, [count]);

  const prevSlide = useCallback(() => {
    setCurrentSlide(prev => (prev - 1 + count) % count);
    clearResumeTimer();
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null;
    }, AUTOPLAY_MS);
  }, [count]);

  const autoplayActive = !prefersReducedMotion && !isPaused && !userPaused;

  useEffect(() => {
    if (!autoplayActive) return;
    const interval = setInterval(() => {
      setCurrentSlide(prev => (prev + 1) % count);
    }, AUTOPLAY_MS);
    return () => clearInterval(interval);
  }, [autoplayActive, count]);

  // Attach interaction handlers via the ref (section is non-interactive in JSX —
  // arrow keys / hover pause only apply while the hero itself is engaged).
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        prevSlide();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        nextSlide();
      }
    };
    const onPointerEnter = () => setIsPaused(true);
    const onPointerLeave = () => setIsPaused(false);
    const onFocusIn = () => setIsPaused(true);
    const onFocusOut = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) setIsPaused(false);
    };

    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('pointerenter', onPointerEnter);
    el.addEventListener('pointerleave', onPointerLeave);
    el.addEventListener('focusin', onFocusIn);
    el.addEventListener('focusout', onFocusOut);
    return () => {
      el.removeEventListener('keydown', onKeyDown);
      el.removeEventListener('pointerenter', onPointerEnter);
      el.removeEventListener('pointerleave', onPointerLeave);
      el.removeEventListener('focusin', onFocusIn);
      el.removeEventListener('focusout', onFocusOut);
    };
  }, [nextSlide, prevSlide]);

  const slide = slides[currentSlide];
  const cta = slideCta(slide, facets);

  // Warm the next slide's photo so the switch does not show an empty frame.
  useEffect(() => {
    const next = slidePhoto(slides[(currentSlide + 1) % count]);
    if (next.original) {
      void preloadImage(next.src, { srcSet: next.srcSet, sizes: next.sizes, timeoutMs: 10000 });
    }
  }, [currentSlide, count, slides]);

  return (
    <section
      ref={sectionRef}
      className="relative w-full min-h-[100svh] overflow-hidden bg-navy text-paper"
      aria-roledescription="carousel"
      aria-label={t('Featured collections')}
    >
      {/*
        Phones (and upright tablets) get the portrait photo, wider screens the
        landscape one. A photo is never stretched: if its shape is far from
        the screen's it is shown whole over a blurred copy of itself.
      */}
      <ResponsiveImage
        key={slide.id}
        desktopSrc={slide.image}
        mobileSrc={slide.mobileImage}
        alt=""
        priority={currentSlide === 0}
        position={desktopPosition(slide)}
        mobilePosition={slide.position ?? 'center'}
        {...heroSizes(slide)}
        className="absolute inset-0"
        testId="hero-photo"
      />

      {/* Readability: darken behind the text only (bottom on phones, left on wider screens) */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-navy/80 via-navy/20 to-transparent md:bg-gradient-to-r md:from-navy/70 md:via-navy/25 md:to-transparent"
        aria-hidden="true"
      />

      {/* Slide indicator bar */}
      <div
        className="absolute top-0 start-0 h-1 bg-white/15"
        aria-hidden="true"
        style={{
          width: `${((currentSlide + 1) / slides.length) * 100}%`,
          transition: 'width 0.5s ease',
        }}
      />

      <div className="relative z-10 mx-auto max-w-[1600px] min-h-[100svh] px-5 md:px-8 pt-24 md:pt-28 pb-10 flex flex-col justify-end">
        <div className="max-w-xl md:max-w-2xl" aria-live="polite" aria-atomic="true">
          <p className="nv-eyebrow text-white mb-4">{t(slide.eyebrow)}</p>
          {/* Single stable H1 — does not swap with slide content (SEO + a11y) */}
          <h1 className="nv-heading text-5xl sm:text-6xl md:text-7xl lg:text-8xl leading-[0.92] mb-5">
            Cool but Chic
          </h1>
          <p key={slide.id} className="text-base md:text-lg text-white max-w-md mb-8">
            {t(slide.description)}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <ContentLink
              to={cta.link}
              className="inline-flex items-center justify-center bg-white text-navy nv-eyebrow px-7 py-3.5 hover:bg-mist transition-colors"
            >
              {t(cta.label)}
            </ContentLink>
            {!cta.isShopAll && (
              <Link
                to="/shop"
                className="inline-flex items-center justify-center border border-white/40 text-white nv-eyebrow px-7 py-3.5 hover:bg-white/10 transition-colors"
              >
                {t('Shop all')}
              </Link>
            )}
          </div>
        </div>

        {/* Bottom controls */}
        <div className="mt-12 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2" role="tablist" aria-label={t('Slide controls')}>
            {slides.map((s, index) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={index === currentSlide}
                aria-label={`${t('Go to slide')} ${index + 1}`}
                onClick={() => goToSlide(index)}
                className="h-1.5 transition-all duration-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-4"
                style={{
                  width: index === currentSlide ? '36px' : '12px',
                  backgroundColor: index === currentSlide ? '#FFFFFF' : 'rgba(255,255,255,0.35)',
                }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1">
            {!prefersReducedMotion && (
              <button
                type="button"
                onClick={() => setUserPaused(p => !p)}
                aria-label={userPaused ? t('Play slideshow') : t('Pause slideshow')}
                aria-pressed={userPaused}
                className="p-2 text-white/70 hover:text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              >
                {userPaused ? (
                  <Play size={18} strokeWidth={1.5} />
                ) : (
                  <Pause size={18} strokeWidth={1.5} />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={prevSlide}
              aria-label={t('Previous slide')}
              className="p-2 text-white/70 hover:text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              <ChevronLeft size={22} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={nextSlide}
              aria-label={t('Next slide')}
              className="p-2 text-white/70 hover:text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              <ChevronRight size={22} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
