/**
 * Ad-platform pixel IDs.
 *
 * Pixel IDs are public by design: they ship in every page that loads the
 * pixel, so they are not secrets. The defaults below are the store's own
 * pixels; set VITE_META_PIXEL_ID / VITE_TIKTOK_PIXEL_ID in Vercel to override
 * them (for example, a separate test pixel on Preview deployments). Set either
 * variable to `off` to switch that pixel off without a code change.
 */

const DEFAULT_META_PIXEL_ID = '1593753536112924';
const DEFAULT_TIKTOK_PIXEL_ID = 'DC9D2BRC77U1K7VRJIGG';

function resolve(envValue: string | undefined, fallback: string): string | null {
  const value = (envValue ?? '').trim();
  if (value.toLowerCase() === 'off') return null;
  return value || fallback;
}

export const META_PIXEL_ID = resolve(import.meta.env.VITE_META_PIXEL_ID, DEFAULT_META_PIXEL_ID);
export const TIKTOK_PIXEL_ID = resolve(
  import.meta.env.VITE_TIKTOK_PIXEL_ID,
  DEFAULT_TIKTOK_PIXEL_ID,
);
