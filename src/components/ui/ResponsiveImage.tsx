import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchPriority } from '../../lib/images';
import { optimizedSrcSet, optimizedUrl } from '../../services/variantImageService';

/**
 * Art-directed banner image: a portrait photo for phones (and portrait
 * tablets) and a landscape photo for wider screens. The version is chosen
 * with a media query before any URL is set, so the browser downloads only
 * the photo it shows (a <picture> rendered by React fetched both: React sets
 * the <img> src before the element is inside its <picture>). It follows the
 * screen when it is resized or rotated. `srcset` then picks the resolution.
 *
 * - Either version may be missing: the other one is used everywhere.
 * - `fit="auto"` (default) never stretches and never crops much. Once the
 *   photo loads its shape is compared with the frame: a close match fills
 *   the frame (cropping at most ~15%); anything else is shown whole
 *   (`contain`) over a blurred copy of itself, so a portrait photo on a
 *   laptop sits beside the text instead of being cut to a strip.
 * - The frame is sized by the caller (absolute inset or an aspect ratio), so
 *   loading never shifts the layout. The photo fades in once it has loaded.
 * - Resized WebP copies come from the image optimiser when the URL allows it;
 *   if they fail the original is tried, then `fallback` is shown.
 */

export type ImageFit = 'auto' | 'cover' | 'contain';
export type ImageVariant = 'mobile' | 'desktop';

/** Phones, plus tablets held upright, get the portrait version. */
export const MOBILE_MEDIA = '(max-width: 767px), (max-width: 1199px) and (orientation: portrait)';

/** Largest crop (as a share of the photo) that `auto` accepts before showing it whole. */
const MAX_CROP = 0.15;

/** Focus points the admin can pick; values are CSS object-position. */
export const IMAGE_POSITIONS = {
  center: 'center',
  top: 'center top',
  bottom: 'center bottom',
  left: 'left center',
  right: 'right center',
} as const;
export type ImagePosition = keyof typeof IMAGE_POSITIONS;

export function toObjectPosition(value: unknown, fallback = 'center'): string {
  return typeof value === 'string' && value in IMAGE_POSITIONS
    ? IMAGE_POSITIONS[value as ImagePosition]
    : fallback;
}

/** cover when filling the frame crops at most MAX_CROP of the photo, else contain. */
export function chooseFit(
  image: { width: number; height: number },
  frame: { width: number; height: number },
): 'cover' | 'contain' {
  if (!image.width || !image.height || !frame.width || !frame.height) return 'contain';
  const imageRatio = image.width / image.height;
  const frameRatio = frame.width / frame.height;
  const crop = 1 - Math.min(imageRatio, frameRatio) / Math.max(imageRatio, frameRatio);
  return crop <= MAX_CROP ? 'cover' : 'contain';
}

/** Which URL each screen class gets, after falling back for a missing version. */
export function resolveVariants(desktop?: string | null, mobile?: string | null) {
  const d = desktop?.trim() || '';
  const m = mobile?.trim() || '';
  return {
    desktop: d || m,
    mobile: m || d,
    desktopIsFallback: !d && !!m,
    mobileIsFallback: !m && !!d,
  };
}

/** The variant a viewport shows (for warming the next slide). */
export function currentVariant(): ImageVariant {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'desktop';
  return window.matchMedia(MOBILE_MEDIA).matches ? 'mobile' : 'desktop';
}

/** currentVariant(), kept up to date as the screen is resized or rotated. */
export function useScreenVariant(): ImageVariant {
  const [variant, setVariant] = useState<ImageVariant>(currentVariant);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_MEDIA);
    const update = () => setVariant(mq.matches ? 'mobile' : 'desktop');
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);
  return variant;
}

export interface ResponsiveImageProps {
  desktopSrc?: string | null;
  mobileSrc?: string | null;
  /** Empty for decorative photos (the text beside them carries the meaning). */
  alt: string;
  fit?: ImageFit;
  /** object-position for the desktop and mobile versions (CSS value). */
  position?: string;
  mobilePosition?: string;
  /** Above the fold: load eagerly with high priority. */
  priority?: boolean;
  /** `sizes` per version (how wide each one is drawn). */
  desktopSizes?: string;
  mobileSizes?: string;
  /** Largest resized width to request. */
  maxWidth?: number;
  /** Show a blurred copy behind a photo that is shown whole. */
  backdrop?: boolean;
  /** Always show one version (admin previews), whatever the screen. */
  forceVariant?: ImageVariant;
  /** Classes for the frame; it must have a size (e.g. absolute inset-0 or aspect-*). */
  className?: string;
  /** Rendered when there is no photo or every source failed. */
  fallback?: ReactNode;
  testId?: string;
}

export default function ResponsiveImage({
  desktopSrc,
  mobileSrc,
  alt,
  fit = 'auto',
  position = 'center',
  mobilePosition,
  priority = false,
  desktopSizes = '100vw',
  mobileSizes = '100vw',
  maxWidth = 1920,
  backdrop = true,
  forceVariant,
  className = '',
  fallback = null,
  testId = 'responsive-image',
}: ResponsiveImageProps) {
  const v = resolveVariants(desktopSrc, mobileSrc);
  const screen = useScreenVariant();
  const variant: ImageVariant = forceVariant ?? screen;
  const original = v[variant];
  // 0 = resized copies, 1 = original file, 2 = give up (fallback).
  const [stage, setStage] = useState(0);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  // A new photo starts again from the resized copy, hidden until it loads.
  useEffect(() => {
    setStage(0);
    setNatural(null);
  }, [original]);

  const hasImage = !!original && stage < 2;
  // Re-decide the fit when the frame changes shape (rotation, resize).
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setFrame(prev =>
        prev && prev.width === r.width && prev.height === r.height
          ? prev
          : { width: r.width, height: r.height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasImage]);

  // The blurred backdrop is absolutely positioned inside the frame.
  const frameClass = `overflow-hidden ${
    /\b(absolute|fixed)\b/.test(className) ? '' : 'relative '
  }${className}`;

  if (!hasImage) {
    return (
      <div className={frameClass} data-testid={`${testId}-fallback`}>
        {fallback}
      </div>
    );
  }

  const optimise = stage === 0;
  const src = optimise ? optimizedUrl(original, maxWidth) : original;
  const srcSet = optimise ? optimizedSrcSet(original, maxWidth) : undefined;
  const sizes = variant === 'mobile' ? mobileSizes : desktopSizes;

  const loaded = natural !== null;
  const resolvedFit: 'cover' | 'contain' =
    fit === 'auto' ? (natural && frame ? chooseFit(natural, frame) : 'contain') : fit;
  const objectPosition = variant === 'mobile' ? mobilePosition ?? position : position;
  const backdropSrc =
    backdrop && resolvedFit === 'contain' && loaded
      ? optimise
        ? optimizedUrl(original, 256)
        : original
      : null;

  return (
    <div
      ref={frameRef}
      className={frameClass}
      data-testid={testId}
      data-fit={loaded ? resolvedFit : undefined}
      data-variant={variant}
    >
      {backdropSrc && (
        <img
          src={backdropSrc}
          alt=""
          aria-hidden="true"
          decoding="async"
          data-testid={`${testId}-backdrop`}
          className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl brightness-75"
        />
      )}
      <img
        key={`${original}|${stage}`}
        src={src}
        srcSet={srcSet}
        sizes={srcSet ? sizes : undefined}
        alt={alt}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        {...fetchPriority(priority ? 'high' : undefined)}
        onLoad={e =>
          setNatural({
            width: e.currentTarget.naturalWidth,
            height: e.currentTarget.naturalHeight,
          })
        }
        onError={() => {
          setNatural(null);
          setStage(st => (optimise && src !== original ? st + 1 : 2));
        }}
        data-testid={`${testId}-img`}
        style={{ objectFit: resolvedFit, objectPosition }}
        className={`relative h-full w-full transition-opacity duration-500 motion-reduce:transition-none ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}
