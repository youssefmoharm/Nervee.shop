/**
 * Guards against seed/placeholder image hosts rendering in production.
 *
 * The catalog was seeded with picsum.photos stand-ins (supabase/seed.sql).
 * Until real photography is uploaded, production swaps those URLs for the
 * local branded fallback instead of showing random stock photos as products.
 * Development keeps the placeholders so flows stay previewable.
 */

const PLACEHOLDER_HOSTS = [
  'picsum.photos',
  'loremflickr.com',
  'placeholder.com',
  'placehold.co',
  'via.placeholder.com',
  'dummyimage.com',
];

export const PRODUCT_FALLBACK_IMAGE = '/placeholder-product.svg';

export function isPlaceholderSrc(src?: string | null): boolean {
  if (!src) return false;
  const lower = src.toLowerCase();
  return PLACEHOLDER_HOSTS.some(host => lower.includes(host));
}

/**
 * Returns a safe URL for rendering: placeholder hosts map to the local fallback
 * in prod. Handles edge cases including empty strings and non-HTTP URLs.
 *
 * Edge cases handled:
 * - null/undefined: returns fallback
 * - empty string: returns fallback
 * - whitespace only: returns fallback
 * - data URLs: allowed (inline images)
 * - blob URLs: allowed (uploaded images)
 * - relative paths: allowed (local URLs)
 * - non-HTTPS URLs in production: returns fallback for security
 */
export function safeImageSrc(src?: string | null): string {
  // Handle null, undefined, or empty strings
  if (!src || typeof src !== 'string' || src.trim() === '') {
    return PRODUCT_FALLBACK_IMAGE;
  }

  const trimmed = src.trim();

  // Allow data URLs and blob URLs (legitimate inline/dynamic images)
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  // Handle legacy placeholder naming
  if (trimmed.endsWith('/placeholder-product.jpg') || trimmed === 'placeholder-product.jpg') {
    return PRODUCT_FALLBACK_IMAGE;
  }

  // Handle relative paths (local images)
  if (!trimmed.includes('://')) {
    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  }

  // For HTTP(S) URLs: check if it's a placeholder host
  if (isPlaceholderSrc(trimmed)) {
    return PRODUCT_FALLBACK_IMAGE;
  }

  // In production, reject non-HTTPS URLs for security (mixed content)
  if (import.meta.env.PROD && trimmed.startsWith('http://')) {
    console.warn(`Image URL uses HTTP in production, using fallback: ${trimmed}`);
    return PRODUCT_FALLBACK_IMAGE;
  }

  // All other URLs are considered safe
  return trimmed;
}
