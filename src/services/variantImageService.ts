/**
 * Per-size product photos.
 *
 * Source of truth: the public `product-images` Storage bucket, laid out as
 *   <product_id>/<size folder>/<file>
 * e.g. `honey-wide-leg-denim/size 32/01-front.jpeg` or
 * `heavy-ribbed-cardigan/small/02-back.jpeg`. Files directly under the
 * product folder (or in a `shared` / `common` / `all` / `general` folder)
 * belong to every size.
 *
 * The file list comes from ONE rpc call (`get_product_images`, migration 074)
 * per product, cached in memory and shared by concurrent callers, so
 * switching sizes never hits Supabase again.
 *
 * Folder names are matched to the product's size labels by normalising both
 * sides (`size 32` → `32`, `small` → `s`, `Medium`/`meduim` → `m`), so no
 * per-product mapping is stored anywhere.
 */
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { logError } from '../lib/logger';

export const PRODUCT_IMAGES_BUCKET = 'product-images';

const SHARED_FOLDERS = new Set(['shared', 'common', 'all', 'general', 'allsizes', 'default']);

/** Canonical size words. Keys are lowercase, alphanumerics only. */
const SIZE_WORDS: Record<string, string> = {
  xxs: 'xxs',
  extraextrasmall: 'xxs',
  '2xs': 'xxs',
  xs: 'xs',
  xsmall: 'xs',
  extrasmall: 'xs',
  s: 's',
  sm: 's',
  small: 's',
  m: 'm',
  md: 'm',
  med: 'm',
  medium: 'm',
  l: 'l',
  lg: 'l',
  large: 'l',
  xl: 'xl',
  xlarge: 'xl',
  extralarge: 'xl',
  xxl: 'xxl',
  '2xl': 'xxl',
  xxlarge: 'xxl',
  extraextralarge: 'xxl',
  xxxl: 'xxxl',
  '3xl': 'xxxl',
  xxxlarge: 'xxxl',
  onesize: 'os',
  os: 'os',
};

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Normalise a size label or a Storage folder name to a comparable key.
 * `Size 32` / `size_32` / `32` → `32`; `Small` / `S` → `s`; `meduim` → `m`
 * (a one-letter-swap typo in a folder name still matches, but only for long
 * words and only when exactly one size word is that close).
 */
export function normalizeSizeKey(label: string): string {
  let key = (label || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  key = key.replace(/^size/, '');
  if (/^\d+$/.test(key)) return String(Number(key));
  if (SIZE_WORDS[key]) return SIZE_WORDS[key];
  if (key.length >= 5) {
    let best: string | null = null;
    let bestDist = Infinity;
    let tie = false;
    for (const [word, canon] of Object.entries(SIZE_WORDS)) {
      if (word.length < 5) continue;
      const d = levenshtein(key, word);
      if (d < bestDist) {
        bestDist = d;
        best = canon;
        tie = false;
      } else if (d === bestDist && canon !== best) {
        tie = true;
      }
    }
    if (best && bestDist <= 2 && !tie) return best;
  }
  return key;
}

export interface ProductImageIndex {
  /** normalised size key → public image URLs, ordered by file name */
  bySize: Map<string, string[]>;
  /** photos that apply to every size */
  shared: string[];
}

const EMPTY_INDEX: ProductImageIndex = { bySize: new Map(), shared: [] };

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; promise: Promise<ProductImageIndex> }>();

/** Public URL for an object path, same encoding as the stored product_colors URLs. */
export function publicImageUrl(path: string): string {
  return supabase.storage.from(PRODUCT_IMAGES_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** `…/object/public/product-images/<path>` → decoded `<path>`, or null for other URLs. */
export function storagePathFromUrl(url?: string | null): string | null {
  if (!url) return null;
  const marker = `/object/public/${PRODUCT_IMAGES_BUCKET}/`;
  const i = url.indexOf(marker);
  if (i === -1) return null;
  const raw = url.slice(i + marker.length).split(/[?#]/)[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Build the index from object paths (`<product>/<folder>/<file>` or `<product>/<file>`). */
export function buildImageIndex(
  productId: string,
  paths: string[],
  toUrl: (path: string) => string = publicImageUrl,
): ProductImageIndex {
  const bySize = new Map<string, string[]>();
  const shared: string[] = [];
  const sorted = [...paths].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const path of sorted) {
    if (!path.startsWith(`${productId}/`)) continue;
    const parts = path.slice(productId.length + 1).split('/');
    const file = parts[parts.length - 1];
    if (!file || file.startsWith('.')) continue;
    if (parts.length === 1) {
      shared.push(toUrl(path));
      continue;
    }
    if (parts.length !== 2) continue; // deeper nesting is not part of the layout
    const folderKey = normalizeSizeKey(parts[0]);
    if (SHARED_FOLDERS.has(folderKey)) {
      shared.push(toUrl(path));
      continue;
    }
    const list = bySize.get(folderKey) ?? [];
    list.push(toUrl(path));
    bySize.set(folderKey, list);
  }
  return { bySize, shared };
}

async function fetchIndex(productId: string): Promise<ProductImageIndex> {
  const { data, error } = await supabase.rpc('get_product_images', { p_product_id: productId });
  if (error) throw error;
  const rows = (data as { path: string }[] | null) ?? [];
  return buildImageIndex(
    productId,
    rows.map(r => r.path),
  );
}

/**
 * Per-size photos for a product. One request per product per 10 minutes;
 * concurrent callers share the in-flight request. Never rejects: on error the
 * page keeps its existing product images.
 */
export function getProductImageIndex(productId: string): Promise<ProductImageIndex> {
  if (!isSupabaseConfigured || !productId) return Promise.resolve(EMPTY_INDEX);
  const hit = cache.get(productId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = fetchIndex(productId).catch(err => {
    logError('variantImageService: could not load per-size photos', err);
    cache.delete(productId); // let a later visit retry
    return EMPTY_INDEX;
  });
  cache.set(productId, { at: Date.now(), promise });
  return promise;
}

/** Test hook. */
export function __clearVariantImageCache(): void {
  cache.clear();
}

export type GallerySource = 'size' | 'shared' | 'default';

export interface ResolvedGallery {
  images: string[];
  /** size whose own photos are shown (null when none) */
  shownSize: string | null;
  source: GallerySource;
  /**
   * The selected size has no photos of its own and the default product photos
   * are shown instead; `fallbackFromSize` is the size those photos belong to
   * (if known), so the page can say so.
   */
  isFallback: boolean;
  fallbackFromSize: string | null;
}

/** Size label (from the product's sizes) whose folder holds `url`, if any. */
export function sizeOfImage(
  index: ProductImageIndex,
  url: string | undefined,
  sizeLabels: string[],
): string | null {
  const path = storagePathFromUrl(url);
  if (!path) return null;
  const parts = path.split('/');
  if (parts.length !== 3) return null;
  const key = normalizeSizeKey(parts[1]);
  if (!index.bySize.has(key)) return null;
  return sizeLabels.find(s => normalizeSizeKey(s) === key) ?? null;
}

/**
 * Pick the photos for a size.
 * - selected size with its own photos → those photos, then shared ones
 * - selected size without photos → shared photos if any, else the product's
 *   default photos, flagged as a fallback (never silently another size)
 * - no size selected → the size the product's main photo belongs to
 *   (the photo the shop already shows on cards), else the default photos
 */
export function resolveGallery(params: {
  index: ProductImageIndex;
  selectedSize: string | null;
  sizeLabels: string[];
  defaultImages: string[];
}): ResolvedGallery {
  const { index, selectedSize, sizeLabels, defaultImages } = params;
  const own = (label: string | null) =>
    label ? index.bySize.get(normalizeSizeKey(label)) ?? [] : [];
  const withShared = (list: string[]) => [...list, ...index.shared.filter(u => !list.includes(u))];
  const defaultSize = sizeOfImage(index, defaultImages[0], sizeLabels);

  if (selectedSize) {
    const mine = own(selectedSize);
    if (mine.length > 0) {
      return {
        images: withShared(mine),
        shownSize: selectedSize,
        source: 'size',
        isFallback: false,
        fallbackFromSize: null,
      };
    }
    if (index.shared.length > 0) {
      return {
        images: [...index.shared],
        shownSize: null,
        source: 'shared',
        isFallback: false,
        fallbackFromSize: null,
      };
    }
    const fallbackImages = defaultSize ? withShared(own(defaultSize)) : defaultImages;
    return {
      images: fallbackImages,
      shownSize: null,
      source: 'default',
      isFallback: index.bySize.size > 0 && fallbackImages.length > 0,
      fallbackFromSize: defaultSize,
    };
  }

  if (defaultSize) {
    return {
      images: withShared(own(defaultSize)),
      shownSize: defaultSize,
      source: 'size',
      isFallback: false,
      fallbackFromSize: null,
    };
  }
  return {
    images: defaultImages,
    shownSize: null,
    source: 'default',
    isFallback: false,
    fallbackFromSize: null,
  };
}

// ---------------------------------------------------------------------------
// Optimised delivery. The originals are 2–4 MB phone photos and the Supabase
// project is on the free plan (no Storage image transforms), so production
// resizes them through Vercel Image Optimization (`images` in vercel.json).
// The widths must match vercel.json `images.sizes`.
// ---------------------------------------------------------------------------

export const OPTIMIZED_WIDTHS = [256, 640, 960, 1280, 1920] as const;
const OPTIMIZED_QUALITY = 75;

function optimizationEnabled(): boolean {
  return (
    import.meta.env.PROD &&
    import.meta.env.MODE !== 'test' &&
    import.meta.env.VITE_DISABLE_IMAGE_OPTIMIZATION !== 'true'
  );
}

/** Public buckets that vercel.json `images.remotePatterns` lets the optimiser fetch. */
const OPTIMIZABLE_URL =
  /^https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/(product-images|content-images|collection-images)\/[^?#]+$/;

/** True for public Storage URLs (product, content and collection photos) the optimiser may fetch. */
export function isOptimizableUrl(url?: string | null): boolean {
  return !!url && OPTIMIZABLE_URL.test(url);
}

export function optimizedUrl(url: string, width: number): string {
  if (!optimizationEnabled() || !isOptimizableUrl(url)) return url;
  return `/_vercel/image?url=${encodeURIComponent(url)}&w=${width}&q=${OPTIMIZED_QUALITY}`;
}

/** srcset over the allowed widths, up to `maxWidth`; undefined when not optimisable. */
export function optimizedSrcSet(url: string, maxWidth = 1920): string | undefined {
  if (!optimizationEnabled() || !isOptimizableUrl(url)) return undefined;
  return OPTIMIZED_WIDTHS.filter(w => w <= maxWidth)
    .map(w => `${optimizedUrl(url, w)} ${w}w`)
    .join(', ');
}

const warmed = new Set<string>();

/**
 * Fetch and decode an image ahead of time (same src/srcset/sizes the page
 * will use, so the browser picks the same candidate). Resolves on success,
 * failure or timeout; never rejects.
 */
export function preloadImage(
  src: string,
  opts: { srcSet?: string; sizes?: string; timeoutMs?: number } = {},
): Promise<void> {
  if (typeof Image === 'undefined' || !src) return Promise.resolve();
  const key = `${src}|${opts.sizes ?? ''}`;
  if (warmed.has(key)) return Promise.resolve();
  return new Promise(resolve => {
    const img = new Image();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      if (ok) warmed.add(key);
      resolve();
    };
    const timer = setTimeout(() => finish(false), opts.timeoutMs ?? 2500);
    img.decoding = 'async';
    if (opts.sizes) img.sizes = opts.sizes;
    if (opts.srcSet) img.srcset = opts.srcSet;
    img.src = src;
    const settle = (ok: boolean) => {
      clearTimeout(timer);
      finish(ok);
    };
    if (typeof img.decode === 'function') {
      img.decode().then(
        () => settle(true),
        () => settle(false),
      );
    } else {
      img.onload = () => settle(true);
      img.onerror = () => settle(false);
    }
  });
}
