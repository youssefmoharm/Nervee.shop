/**
 * Per-size product photos: folder names in the product-images bucket are
 * matched to the product's sizes, and the gallery never shows another size's
 * photos without saying so. Paths below are the bucket's real layout.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpcMock = vi.fn();

vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: (...args: unknown[]) => rpcMock(...args),
    storage: {
      from: () => ({
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `${BASE}${encodeURI(path)}` },
        }),
      }),
    },
  },
}));
vi.mock('../../lib/logger', () => ({ logError: vi.fn() }));

const BASE = 'https://proj.supabase.co/storage/v1/object/public/product-images/';

import {
  __clearVariantImageCache,
  buildImageIndex,
  getProductImageIndex,
  normalizeSizeKey,
  resolveGallery,
  storagePathFromUrl,
} from '../../services/variantImageService';

const url = (p: string) => `${BASE}${encodeURI(p)}`;

const DENIM = [
  'honey-wide-leg-denim/size 30/01-front.jpg',
  'honey-wide-leg-denim/size 30/02-back.jpg',
  'honey-wide-leg-denim/size 30/03-side.jpeg',
  'honey-wide-leg-denim/size 32/01-front.jpeg',
  'honey-wide-leg-denim/size 32/02-back.jpeg',
  'honey-wide-leg-denim/size 32/03-side.jpeg',
  'honey-wide-leg-denim/size 36/01-front.jpeg',
  'honey-wide-leg-denim/size 36/02-back.jpeg',
  'honey-wide-leg-denim/size 36/03-side.jpeg',
  'honey-wide-leg-denim/size 38/01-front.jpeg',
  'honey-wide-leg-denim/size 38/02-back.jpeg',
  'honey-wide-leg-denim/size 38/03-side.jpeg',
];
const CARDIGAN = [
  'heavy-ribbed-cardigan/large/01-front.jpeg',
  'heavy-ribbed-cardigan/large/02-back.jpeg',
  'heavy-ribbed-cardigan/large/03-side.jpeg',
  'heavy-ribbed-cardigan/meduim/01-front.jpeg',
  'heavy-ribbed-cardigan/meduim/02-back.jpeg',
  'heavy-ribbed-cardigan/meduim/03-side.jpeg',
  'heavy-ribbed-cardigan/small/02-back.jpeg',
  'heavy-ribbed-cardigan/small/01-front.jpeg',
  'heavy-ribbed-cardigan/small/03-side.jpeg',
];
const DENIM_SIZES = ['30', '32', '34', '36', '38'];
const DENIM_DEFAULT = [url('honey-wide-leg-denim/size 32/01-front.jpeg')];

describe('normalizeSizeKey', () => {
  it.each([
    ['size 30', '30'],
    ['Size_32', '32'],
    ['30', '30'],
    ['small', 's'],
    ['S', 's'],
    ['Medium', 'm'],
    ['meduim', 'm'], // the folder name as uploaded
    ['large', 'l'],
    ['XL', 'xl'],
    ['x-large', 'xl'],
    ['extra large', 'xl'],
    ['2XL', 'xxl'],
  ])('%s → %s', (input, key) => {
    expect(normalizeSizeKey(input)).toBe(key);
  });

  it('does not guess for short or unrelated words', () => {
    expect(normalizeSizeKey('lg2')).toBe('lg2');
    expect(normalizeSizeKey('petite')).toBe('petite');
  });
});

describe('buildImageIndex', () => {
  it('groups photos by size folder, in file order', () => {
    const idx = buildImageIndex('heavy-ribbed-cardigan', CARDIGAN, url);
    expect([...idx.bySize.keys()].sort()).toEqual(['l', 'm', 's']);
    expect(idx.bySize.get('s')).toEqual([
      url('heavy-ribbed-cardigan/small/01-front.jpeg'),
      url('heavy-ribbed-cardigan/small/02-back.jpeg'),
      url('heavy-ribbed-cardigan/small/03-side.jpeg'),
    ]);
    expect(idx.shared).toEqual([]);
  });

  it('treats root files and shared folders as photos for every size', () => {
    const idx = buildImageIndex(
      'p',
      ['p/00-detail.jpg', 'p/shared/05-label.jpg', 'p/s/01.jpg', 'other/s/01.jpg', 'p/s/.x.jpg'],
      url,
    );
    expect(idx.shared).toEqual([url('p/00-detail.jpg'), url('p/shared/05-label.jpg')]);
    expect(idx.bySize.get('s')).toEqual([url('p/s/01.jpg')]);
  });
});

describe('resolveGallery', () => {
  const idx = buildImageIndex('honey-wide-leg-denim', DENIM, url);
  const base = { index: idx, sizeLabels: DENIM_SIZES, defaultImages: DENIM_DEFAULT };

  it.each(['30', '32', '36', '38'])('size %s shows only its own photos', s => {
    const g = resolveGallery({ ...base, selectedSize: s });
    expect(g.source).toBe('size');
    expect(g.shownSize).toBe(s);
    expect(g.images).toHaveLength(3);
    g.images.forEach(u => expect(storagePathFromUrl(u)).toMatch(new RegExp(`/size ${s}/`)));
  });

  it('opens on the size the main product photo belongs to', () => {
    const g = resolveGallery({ ...base, selectedSize: null });
    expect(g.shownSize).toBe('32');
    expect(g.images[0]).toBe(DENIM_DEFAULT[0]);
    expect(g.images).toHaveLength(3);
  });

  it('a size without photos falls back to the default photos and says which size', () => {
    const g = resolveGallery({ ...base, selectedSize: '34' });
    expect(g.isFallback).toBe(true);
    expect(g.fallbackFromSize).toBe('32');
    expect(g.shownSize).toBeNull();
    expect(g.images).toEqual(idx.bySize.get('32'));
  });

  it('a size without photos uses shared photos when there are some', () => {
    const shared = buildImageIndex('p', ['p/a.jpg', 'p/32/b.jpg'], url);
    const g = resolveGallery({
      index: shared,
      selectedSize: '34',
      sizeLabels: ['32', '34'],
      defaultImages: [url('p/32/b.jpg')],
    });
    expect(g).toMatchObject({ source: 'shared', isFallback: false, images: [url('p/a.jpg')] });
  });

  it('adds shared photos after the size photos', () => {
    const shared = buildImageIndex('p', ['p/z.jpg', 'p/32/b.jpg'], url);
    const g = resolveGallery({
      index: shared,
      selectedSize: '32',
      sizeLabels: ['32'],
      defaultImages: [],
    });
    expect(g.images).toEqual([url('p/32/b.jpg'), url('p/z.jpg')]);
  });

  it('keeps the existing photos when there is no per-size data', () => {
    const g = resolveGallery({
      index: { bySize: new Map(), shared: [] },
      selectedSize: '30',
      sizeLabels: DENIM_SIZES,
      defaultImages: DENIM_DEFAULT,
    });
    expect(g).toMatchObject({ images: DENIM_DEFAULT, isFallback: false, source: 'default' });
  });

  it('matches S/M/L sizes to small/meduim/large folders', () => {
    const c = buildImageIndex('heavy-ribbed-cardigan', CARDIGAN, url);
    const labels = ['S', 'M', 'L'];
    const dflt = [url('heavy-ribbed-cardigan/meduim/01-front.jpeg')];
    expect(
      resolveGallery({ index: c, selectedSize: null, sizeLabels: labels, defaultImages: dflt })
        .shownSize,
    ).toBe('M');
    for (const [label, folder] of [
      ['S', 'small'],
      ['M', 'meduim'],
      ['L', 'large'],
    ]) {
      const g = resolveGallery({
        index: c,
        selectedSize: label,
        sizeLabels: labels,
        defaultImages: dflt,
      });
      g.images.forEach(u => expect(storagePathFromUrl(u)).toContain(`/${folder}/`));
    }
  });
});

describe('getProductImageIndex', () => {
  beforeEach(() => {
    __clearVariantImageCache();
    rpcMock.mockReset();
  });

  it('makes one request per product and shares it', async () => {
    rpcMock.mockResolvedValue({ data: DENIM.map(path => ({ path })), error: null });
    const [a, b] = await Promise.all([
      getProductImageIndex('honey-wide-leg-denim'),
      getProductImageIndex('honey-wide-leg-denim'),
    ]);
    await getProductImageIndex('honey-wide-leg-denim');
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith('get_product_images', {
      p_product_id: 'honey-wide-leg-denim',
    });
    expect(a).toBe(b);
    expect(a.bySize.get('30')).toHaveLength(3);
  });

  it('never rejects, and retries on the next visit after an error', async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: new Error('boom') });
    const idx = await getProductImageIndex('x');
    expect(idx.bySize.size).toBe(0);
    rpcMock.mockResolvedValueOnce({ data: [{ path: 'x/s/1.jpg' }], error: null });
    expect((await getProductImageIndex('x')).bySize.get('s')).toHaveLength(1);
    expect(rpcMock).toHaveBeenCalledTimes(2);
  });
});
