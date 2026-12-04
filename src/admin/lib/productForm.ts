import {
  CATEGORIES,
  SIZE_LABEL_RE,
  compareSizes,
  type ProductPayload,
  type ProductStatus,
} from './api';

/**
 * Product editor state, validation and the payload sent to
 * admin_save_product. The rules mirror the database (migration 078), which
 * re-checks every one of them; checking here first gives field-level
 * messages before anything is written.
 */

/** Free-text size label (XS … XXL, 30, 32 …), as stored in product_inventory. */
export type Size = string;

export const BADGES = ['NEW', 'BEST SELLER', 'LIMITED', 'SALE', 'RESTOCKED'] as const;

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SKU_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

export const LIMITS = {
  name: 120,
  slug: 120,
  shortDescription: 300,
  description: 5000,
  subcategory: 60,
  material: 200,
  fitNotes: 500,
  careLines: 12,
  careLine: 160,
  seoTitle: 70,
  seoDescription: 170,
  tags: 20,
  tag: 40,
  gallery: 12,
  colors: 12,
  colorName: 40,
  altText: 160,
  price: 1_000_000,
  weight: 100_000,
  stock: 100_000,
  threshold: 10_000,
} as const;

/** Row shapes read from the tables (RLS: products.view / finance.view). */
export interface ProductRecord {
  id: string;
  slug: string;
  name: string;
  category: string;
  subcategory: string | null;
  collection_id: string | null;
  price: number;
  compare_at_price: number | null;
  badge: string | null;
  is_best_seller: boolean | null;
  is_featured: boolean | null;
  status: ProductStatus;
  description: string | null;
  short_description: string | null;
  material: string | null;
  care: unknown;
  fit_notes: string | null;
  sku: string | null;
  tags: string[] | null;
  seo_title: string | null;
  seo_description: string | null;
  weight_grams: number | null;
  gallery: string[] | null;
  image_alts: Record<string, string> | null;
  created_at: string | null;
  updated_at: string | null;
  published_at: string | null;
  archived_at: string | null;
}

export interface ColorRecord {
  name: string;
  hex: string;
  image: string | null;
  hover_image: string | null;
  sort_order: number | null;
}

export interface InventoryRecord {
  size: string;
  stock_quantity: number | null;
  low_stock_threshold: number | null;
}

export interface ColorDraft {
  uid: string;
  name: string;
  hex: string;
  image: string;
  hover_image: string;
}

export interface SizeDraft {
  size: Size;
  /** Already in product_inventory: stock changes go through the ledger. */
  existing: boolean;
  stock: number;
  /** Opening stock for a size that is new in this edit. */
  initial: string;
  threshold: string;
}

export interface GalleryDraft {
  uid: string;
  url: string;
  alt: string;
}

export interface ProductDraft {
  name: string;
  slug: string;
  /** False while the handle should keep following the name (new products). */
  slugEdited: boolean;
  status: ProductStatus;
  category: string;
  subcategory: string;
  collection_id: string;
  sku: string;
  price: string;
  compare_at: string;
  unit_cost: string;
  weight: string;
  description: string;
  short_description: string;
  material: string;
  care: string;
  fit_notes: string;
  tags: string[];
  seo_title: string;
  seo_description: string;
  is_featured: boolean;
  is_best_seller: boolean;
  badge: string;
  gallery: GalleryDraft[];
  colors: ColorDraft[];
  sizes: SizeDraft[];
}

/** Stable React key for a draft row (gallery image, colour, size). Not a secret. */
export function newUid(): string {
  return `u${crypto.randomUUID()}`;
}

/** "Oversized Tee — Navy" -> "oversized-tee-navy" (ASCII; may be empty for non-Latin names). */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LIMITS.slug)
    .replace(/-+$/g, '');
}

export function emptyDraft(): ProductDraft {
  return {
    name: '',
    slug: '',
    slugEdited: false,
    status: 'draft',
    category: CATEGORIES[0],
    subcategory: '',
    collection_id: '',
    sku: '',
    price: '',
    compare_at: '',
    unit_cost: '',
    weight: '',
    description: '',
    short_description: '',
    material: '',
    care: '',
    fit_notes: '',
    tags: [],
    seo_title: '',
    seo_description: '',
    is_featured: false,
    is_best_seller: false,
    badge: '',
    gallery: [],
    colors: [],
    sizes: [],
  };
}

function careLines(care: unknown): string[] {
  if (Array.isArray(care)) return care.map(c => String(c)).filter(Boolean);
  return [];
}

export function toDraft(
  p: ProductRecord,
  colors: ColorRecord[],
  inventory: InventoryRecord[],
  unitCost: number | null,
): ProductDraft {
  const alts = p.image_alts ?? {};
  return {
    name: p.name,
    slug: p.slug,
    slugEdited: true,
    status: p.status,
    category: p.category,
    subcategory: p.subcategory ?? '',
    collection_id: p.collection_id ?? '',
    sku: p.sku ?? '',
    price: String(p.price),
    compare_at: p.compare_at_price != null ? String(p.compare_at_price) : '',
    unit_cost: unitCost != null ? String(unitCost) : '',
    weight: p.weight_grams != null ? String(p.weight_grams) : '',
    description: p.description ?? '',
    short_description: p.short_description ?? '',
    material: p.material ?? '',
    care: careLines(p.care).join('\n'),
    fit_notes: p.fit_notes ?? '',
    tags: p.tags ?? [],
    seo_title: p.seo_title ?? '',
    seo_description: p.seo_description ?? '',
    is_featured: !!p.is_featured,
    is_best_seller: !!p.is_best_seller,
    badge: p.badge ?? '',
    gallery: (p.gallery ?? []).map(url => ({ uid: newUid(), url, alt: alts[url] ?? '' })),
    colors: [...colors]
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map(c => ({
        uid: newUid(),
        name: c.name,
        hex: c.hex,
        image: c.image ?? '',
        hover_image: c.hover_image ?? '',
      })),
    // Every saved size, whatever its label: a size missing here would be
    // removed from the product on save.
    sizes: [...inventory]
      .sort((a, b) => compareSizes(a.size, b.size))
      .map(row => ({
        size: row.size,
        existing: true,
        stock: row.stock_quantity ?? 0,
        initial: '',
        threshold: String(row.low_stock_threshold ?? 5),
      })),
  };
}

/** Whole number from a text input; null when blank, NaN when not a whole number. */
export function wholeNumber(value: string): number | null {
  const t = value.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isInteger(n) ? n : Number.NaN;
}

export function discountPercent(price: number | null, compareAt: number | null): number | null {
  if (!price || !compareAt || compareAt <= price) return null;
  return Math.round(((compareAt - price) / compareAt) * 100);
}

export type DraftErrors = Record<string, string>;

/** Labels for the error summary (the messages themselves stay next to each field). */
export const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  slug: 'URL handle',
  price: 'Price',
  compare_at: 'Compare-at price',
  unit_cost: 'Cost per item',
  weight: 'Weight',
  sku: 'SKU',
  subcategory: 'Subcategory',
  short_description: 'Short description',
  description: 'Description',
  care: 'Care instructions',
  seo_title: 'SEO title',
  seo_description: 'SEO description',
  tags: 'Tags',
  gallery: 'Images',
  colors: 'Colors',
  sizes: 'Sizes',
};

export function fieldLabel(key: string): string {
  if (key.startsWith('color:')) return 'Colors';
  if (key.startsWith('size:')) return `Size ${key.slice(5)}`;
  return FIELD_LABELS[key] ?? key;
}

export function validateDraft(
  d: ProductDraft,
  opts: { status: ProductStatus; includeCost: boolean; isNew: boolean; canAddStock: boolean },
): DraftErrors {
  const e: DraftErrors = {};
  const name = d.name.trim();
  if (name.length < 2 || name.length > LIMITS.name) e.name = 'Enter a name of 2–120 characters.';

  if (!d.slug) e.slug = 'Enter a URL handle (letters a–z, numbers and hyphens).';
  else if (!SLUG_RE.test(d.slug) || d.slug.length > LIMITS.slug)
    e.slug = 'Use lowercase letters, numbers and single hyphens only.';

  const price = wholeNumber(d.price);
  if (price === null || Number.isNaN(price) || price < 1 || price > LIMITS.price)
    e.price = 'Enter a whole price between 1 and 1,000,000 EGP.';

  const compare = wholeNumber(d.compare_at);
  if (compare !== null) {
    if (Number.isNaN(compare) || compare < 1)
      e.compare_at = 'Enter a whole amount in EGP, or leave it empty.';
    else if (price !== null && !Number.isNaN(price) && compare <= price)
      e.compare_at = 'Compare-at price must be higher than the selling price.';
  }

  if (opts.includeCost) {
    const cost = wholeNumber(d.unit_cost);
    if (cost !== null && (Number.isNaN(cost) || cost < 0 || cost > LIMITS.price))
      e.unit_cost = 'Enter a whole cost between 0 and 1,000,000 EGP, or leave it empty.';
  }

  const weight = wholeNumber(d.weight);
  if (weight !== null && (Number.isNaN(weight) || weight < 0 || weight > LIMITS.weight))
    e.weight = 'Enter a whole weight in grams (0–100,000).';

  if (d.sku.trim() && !SKU_RE.test(d.sku.trim()))
    e.sku =
      'Use letters, numbers, dots, dashes or underscores (max 64), starting with a letter or number.';

  if (d.subcategory.trim().length > LIMITS.subcategory)
    e.subcategory = 'Keep the subcategory under 60 characters.';
  if (d.short_description.trim().length > LIMITS.shortDescription)
    e.short_description = 'Keep the short description under 300 characters.';
  if (d.seo_title.trim().length > LIMITS.seoTitle)
    e.seo_title = 'Keep the SEO title under 70 characters.';
  if (d.seo_description.trim().length > LIMITS.seoDescription)
    e.seo_description = 'Keep the SEO description under 170 characters.';

  const care = d.care
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  if (care.length > LIMITS.careLines || care.some(l => l.length > LIMITS.careLine))
    e.care = 'Use at most 12 care lines of up to 160 characters each.';

  if (d.tags.length > LIMITS.tags || d.tags.some(t => t.length > LIMITS.tag))
    e.tags = 'Use at most 20 tags of up to 40 characters each.';
  if (d.gallery.length > LIMITS.gallery) e.gallery = 'Use at most 12 additional images.';

  const seen = new Set<string>();
  for (const c of d.colors) {
    const n = c.name.trim();
    if (n.length < 1 || n.length > LIMITS.colorName)
      e[`color:${c.uid}`] = 'Name each color (up to 40 characters).';
    else if (seen.has(n.toLowerCase())) e[`color:${c.uid}`] = `"${n}" is listed twice.`;
    else if (!HEX_RE.test(c.hex)) e[`color:${c.uid}`] = 'Pick a swatch color (#RRGGBB).';
    seen.add(n.toLowerCase());
  }

  const seenSizes = new Set<string>();
  for (const s of d.sizes) {
    // Saved labels are kept as they are; new ones must match the database rule.
    if (!s.existing && !SIZE_LABEL_RE.test(s.size)) {
      e[`size:${s.size}`] = 'Use 1–12 letters, numbers, spaces or . / + - for a size.';
      continue;
    }
    if (seenSizes.has(s.size.toUpperCase())) {
      e[`size:${s.size}`] = `Size ${s.size} is listed twice.`;
      continue;
    }
    seenSizes.add(s.size.toUpperCase());
    const threshold = wholeNumber(s.threshold);
    if (
      threshold === null ||
      Number.isNaN(threshold) ||
      threshold < 0 ||
      threshold > LIMITS.threshold
    ) {
      e[`size:${s.size}`] = 'Low-stock alert must be a whole number from 0 to 10,000.';
      continue;
    }
    if (!s.existing) {
      const qty = wholeNumber(s.initial);
      if (qty !== null && (Number.isNaN(qty) || qty < 0 || qty > LIMITS.stock))
        e[`size:${s.size}`] = 'Opening stock must be a whole number from 0 to 100,000.';
      else if (qty && qty > 0 && !opts.isNew && !opts.canAddStock)
        e[`size:${s.size}`] = 'Your role cannot add stock. Leave opening stock at 0.';
    }
  }

  if (opts.status === 'active') {
    if (d.description.trim().length < 10)
      e.description = 'Add a description of at least 10 characters before publishing.';
    if (d.colors.length === 0) e.colors = 'Add at least one color with a photo before publishing.';
    else if (d.colors.some(c => !c.image))
      e.colors = 'Every color needs a photo before publishing.';
    if (d.sizes.length === 0) e.sizes = 'Add at least one size before publishing.';
  }
  return e;
}

export function buildPayload(
  d: ProductDraft,
  opts: { id?: string; status: ProductStatus; includeCost: boolean },
): ProductPayload {
  const trimOrNull = (v: string) => (v.trim() ? v.trim() : null);
  const altEntries = d.gallery.filter(g => g.alt.trim()).map(g => [g.url, g.alt.trim()] as const);
  const payload: ProductPayload = {
    ...(opts.id ? { id: opts.id } : {}),
    name: d.name.trim(),
    slug: d.slug,
    status: opts.status,
    price: Number(d.price),
    compare_at_price: wholeNumber(d.compare_at),
    weight_grams: wholeNumber(d.weight),
    sku: trimOrNull(d.sku)?.toUpperCase() ?? null,
    category: d.category,
    subcategory: trimOrNull(d.subcategory),
    collection_id: d.collection_id || null,
    badge: d.badge || null,
    is_best_seller: d.is_best_seller,
    is_featured: d.is_featured,
    description: d.description.trim(),
    short_description: trimOrNull(d.short_description),
    material: d.material.trim(),
    care: d.care
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean),
    fit_notes: trimOrNull(d.fit_notes),
    tags: d.tags,
    seo_title: trimOrNull(d.seo_title),
    seo_description: trimOrNull(d.seo_description),
    gallery: d.gallery.map(g => g.url),
    image_alts: Object.fromEntries(altEntries),
    colors: d.colors.map(c => ({
      name: c.name.trim(),
      hex: c.hex.toLowerCase(),
      image: c.image,
      hover_image: c.hover_image || null,
    })),
    sizes: d.sizes.map(s =>
      s.existing
        ? { size: s.size, low_stock_threshold: Number(s.threshold) }
        : {
            size: s.size,
            initial_quantity: wholeNumber(s.initial) ?? 0,
            low_stock_threshold: Number(s.threshold),
          },
    ),
  };
  if (opts.includeCost) payload.unit_cost = wholeNumber(d.unit_cost);
  return payload;
}

/** Stable comparison for the unsaved-changes guard (ignores generated ids). */
export function draftSignature(d: ProductDraft): string {
  return JSON.stringify({
    ...d,
    slugEdited: undefined,
    gallery: d.gallery.map(g => [g.url, g.alt]),
    colors: d.colors.map(c => [c.name, c.hex, c.image, c.hover_image]),
  });
}
