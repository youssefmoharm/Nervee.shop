import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from './supabase';

/**
 * Storefront content managed from the admin (tables site_content /
 * site_content_drafts / site_content_versions, migration 082). The
 * storefront reads only published content and falls back to these defaults
 * when a key was never published or the request fails, so the shop always
 * renders. Content is rendered as plain text; links are restricted to site
 * paths and https URLs.
 */

export type ContentKey =
  | 'announcement_bar'
  | 'home_hero'
  | 'promo_banner'
  | 'home_sections'
  | 'footer'
  | 'contact'
  | 'social'
  | 'faq';

export type FieldKind =
  | 'text'
  | 'textarea'
  | 'link'
  | 'url'
  | 'email'
  | 'image'
  | 'boolean'
  | 'select'
  /** A product picked from the catalog; stored as its slug. */
  | 'product';

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  max?: number;
  hint?: string;
  required?: boolean;
  /** kind 'select': allowed values and their labels (first = default). */
  options?: { value: string; label: string }[];
  /** kind 'image': which screens the photo is for (drives the admin preview). */
  variant?: 'desktop' | 'mobile';
}

export interface ListDef {
  key: string;
  label: string;
  itemLabel: string;
  max: number;
  fields: FieldDef[];
  /** The on/off field this list belongs to: the editor shows the list under it. */
  toggle?: string;
  /** What the store shows while the list is empty. */
  hint?: string;
}

export interface ContentSchema {
  title: string;
  description: string;
  fields: FieldDef[];
  lists?: ListDef[];
}

export interface AnnouncementContent {
  enabled: boolean;
  text: string;
  link: string;
  link_label: string;
}
export interface HeroSlide {
  eyebrow: string;
  description: string;
  cta_label: string;
  cta_link: string;
  /**
   * Desktop / laptop photo (landscape, https URL, normally Supabase Storage).
   * Kept under its original key so published slides keep working.
   */
  image?: string;
  /** Phone (and upright tablet) photo, portrait. Either photo stands in for a missing one. */
  mobile_image?: string;
  /** Focus point kept in view when a photo is cropped (see IMAGE_POSITIONS). */
  image_position?: string;
}
export interface HeroContent {
  slides: HeroSlide[];
}
export interface PromoContent {
  enabled: boolean;
  title: string;
  text: string;
  cta_label: string;
  cta_link: string;
  /** Desktop photo; `mobile_image` is the phone version. */
  image: string;
  mobile_image: string;
  image_position: string;
}
/** A product chosen for New drop or Best sellers, with an optional thumbnail of its own. */
export interface ProductPick {
  /** Product slug. */
  product: string;
  /** Replaces the product's photo on the home page only (the product page is unchanged). */
  image?: string;
}
/** A photo tile with a link (Collections, Shop by category). */
export interface SectionTile {
  title: string;
  subtitle?: string;
  link: string;
  image?: string;
  mobile_image?: string;
  image_position?: string;
}
/** A photo in Nerve in the wild. */
export interface SocialPost {
  image: string;
  link?: string;
  caption?: string;
}
/**
 * On/off switches plus, per section, the items the admin picked. An empty
 * list keeps the automatic content (newest products, best-seller flag, the
 * collections and categories from the catalog, the Instagram placeholders).
 */
export interface HomeSectionsContent {
  show_new_drop: boolean;
  show_collections: boolean;
  show_categories: boolean;
  show_best_sellers: boolean;
  show_trust: boolean;
  show_in_the_wild: boolean;
  show_newsletter: boolean;
  new_drop_items: ProductPick[];
  collection_items: SectionTile[];
  category_items: SectionTile[];
  best_seller_items: ProductPick[];
  in_the_wild_items: SocialPost[];
}
export interface FooterContent {
  tagline: string;
}
export interface ContactContent {
  email: string;
  phone: string;
  whatsapp: string;
  hours: string;
}
export interface SocialContent {
  instagram: string;
  tiktok: string;
  facebook: string;
}
export interface FaqContent {
  items: { question: string; answer: string }[];
}

export interface ContentMap {
  announcement_bar: AnnouncementContent;
  home_hero: HeroContent;
  promo_banner: PromoContent;
  home_sections: HomeSectionsContent;
  footer: FooterContent;
  contact: ContactContent;
  social: SocialContent;
  faq: FaqContent;
}

/**
 * The hero photos the owner keeps in Storage: product-images/slider/slide N.jpeg.
 * They are portrait phone photos, so they are the mobile versions; until a
 * landscape desktop photo is uploaded, wide screens show them whole.
 */
const SLIDER_BASE =
  'https://gfmxvvjqlhrnmidutjwx.supabase.co/storage/v1/object/public/product-images/slider';
const sliderImage = (n: number) => `${SLIDER_BASE}/${encodeURIComponent(`slide ${n}.jpeg`)}`;

const SUPPORT_EMAIL =
  (import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) || 'nerveey.shop58@gmail.com';

/** What the shop shows when nothing has been published (today's built-in copy). */
export const CONTENT_DEFAULTS: ContentMap = {
  announcement_bar: { enabled: false, text: '', link: '', link_label: '' },
  home_hero: {
    slides: [
      {
        eyebrow: 'New Season',
        description: 'The pieces that become part of who you are. Shop the new collection.',
        cta_label: 'Shop New Drop',
        cta_link: '/shop?category=New%20Arrivals',
        mobile_image: sliderImage(1),
      },
      {
        eyebrow: 'Core Essentials',
        description: 'Heavyweight cotton staples you reach for first. Cool but chic, always.',
        cta_label: 'Shop Core',
        cta_link: '/collections/core-essentials',
        mobile_image: sliderImage(2),
      },
      {
        eyebrow: 'Nerve Archive',
        description: 'Numbered releases. Small batches. Never coming back.',
        cta_label: 'Shop Archive',
        cta_link: '/collections/nerve-archive',
        mobile_image: sliderImage(3),
      },
      {
        eyebrow: 'Street Form',
        description: 'Technical cuts built for the pace of the city.',
        cta_label: 'Shop Street Form',
        cta_link: '/collections/street-form',
        mobile_image: sliderImage(4),
      },
    ],
  },
  promo_banner: {
    enabled: false,
    title: '',
    text: '',
    cta_label: '',
    cta_link: '',
    image: '',
    mobile_image: '',
    image_position: 'center',
  },
  home_sections: {
    show_new_drop: true,
    show_collections: true,
    show_categories: true,
    show_best_sellers: true,
    show_trust: true,
    show_in_the_wild: true,
    show_newsletter: true,
    new_drop_items: [],
    collection_items: [],
    category_items: [],
    best_seller_items: [],
    in_the_wild_items: [],
  },
  footer: { tagline: '' },
  contact: {
    email: SUPPORT_EMAIL,
    phone: '',
    whatsapp: '',
    hours: 'Saturday to Thursday, 10 AM – 10 PM',
  },
  social: {
    instagram: 'https://www.instagram.com/gotthenerve58/',
    tiktok: 'https://www.tiktok.com/@user795916160817',
    facebook: '',
  },
  faq: { items: [] },
};

/** Focus point for cropped photos; values match IMAGE_POSITIONS in ResponsiveImage. */
const POSITION_FIELD: FieldDef = {
  key: 'image_position',
  label: 'Image focus',
  kind: 'select',
  hint: 'The part of the photo kept in view if a screen crops it slightly.',
  options: [
    { value: 'center', label: 'Center' },
    { value: 'top', label: 'Top' },
    { value: 'bottom', label: 'Bottom' },
    { value: 'left', label: 'Left' },
    { value: 'right', label: 'Right' },
  ],
};

const PRODUCT_PICK_FIELDS: FieldDef[] = [
  {
    key: 'product',
    label: 'Product',
    kind: 'product',
    required: true,
    max: 200,
  },
  {
    key: 'image',
    label: 'Thumbnail (optional)',
    kind: 'image',
    hint: 'Shown on the home page instead of the product photo. Best: portrait 4:5. Empty: the product photo.',
  },
];

const TILE_FIELDS: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', max: 40, required: true },
  { key: 'subtitle', label: 'Subtitle', kind: 'text', max: 80 },
  {
    key: 'link',
    label: 'Link',
    kind: 'link',
    max: 300,
    required: true,
    hint: 'A site path like /collections/core-essentials or an https:// address.',
  },
  {
    key: 'image',
    label: 'Desktop thumbnail',
    kind: 'image',
    hint: 'Tablets and laptops. Best: portrait 3:4. Empty: the mobile thumbnail, or a plain tile.',
  },
  {
    key: 'mobile_image',
    label: 'Mobile thumbnail',
    kind: 'image',
    variant: 'mobile',
    hint: 'Phones. Best: portrait 3:4. Empty: the desktop thumbnail.',
  },
];

export const CONTENT_SCHEMAS: Record<ContentKey, ContentSchema> = {
  announcement_bar: {
    title: 'Announcement bar',
    description: 'A thin bar above the header on every page.',
    fields: [
      { key: 'enabled', label: 'Show the bar', kind: 'boolean' },
      { key: 'text', label: 'Message', kind: 'text', max: 140, required: true },
      {
        key: 'link',
        label: 'Link (optional)',
        kind: 'link',
        max: 300,
        hint: 'A site path like /shop or an https:// address.',
      },
      { key: 'link_label', label: 'Link text', kind: 'text', max: 40 },
    ],
  },
  home_hero: {
    title: 'Home hero',
    description: 'The rotating slides at the top of the home page.',
    fields: [],
    lists: [
      {
        key: 'slides',
        label: 'Slides',
        itemLabel: 'Slide',
        max: 6,
        fields: [
          { key: 'eyebrow', label: 'Heading', kind: 'text', max: 40, required: true },
          { key: 'description', label: 'Text', kind: 'textarea', max: 160, required: true },
          { key: 'cta_label', label: 'Button text', kind: 'text', max: 30, required: true },
          { key: 'cta_link', label: 'Button link', kind: 'link', max: 300, required: true },
          {
            key: 'image',
            label: 'Desktop image',
            kind: 'image',
            variant: 'desktop',
            hint: 'Tablets in landscape, laptops and desktops. Best: landscape 16:9, at least 1920 px wide. Empty: the mobile image is used.',
          },
          {
            key: 'mobile_image',
            label: 'Mobile image',
            kind: 'image',
            variant: 'mobile',
            hint: 'Phones and upright tablets. Best: portrait 9:16, at least 1080 px wide. Empty: the desktop image is used.',
          },
          POSITION_FIELD,
        ],
      },
    ],
  },
  promo_banner: {
    title: 'Promo banner',
    description:
      'A banner below the hero for a campaign. Only advertise discounts that a live discount code backs.',
    fields: [
      { key: 'enabled', label: 'Show the banner', kind: 'boolean' },
      { key: 'title', label: 'Title', kind: 'text', max: 60, required: true },
      { key: 'text', label: 'Text', kind: 'textarea', max: 200 },
      { key: 'cta_label', label: 'Button text', kind: 'text', max: 30 },
      { key: 'cta_link', label: 'Button link', kind: 'link', max: 300 },
      {
        key: 'image',
        label: 'Desktop image',
        kind: 'image',
        variant: 'desktop',
        hint: 'Laptops and desktops. Empty: the mobile image is used.',
      },
      {
        key: 'mobile_image',
        label: 'Mobile image',
        kind: 'image',
        variant: 'mobile',
        hint: 'Phones and upright tablets. Empty: the desktop image is used.',
      },
      POSITION_FIELD,
    ],
  },
  home_sections: {
    title: 'Home page sections',
    description:
      'Turn home page sections on or off and choose what each one shows. A section with no items keeps its automatic content.',
    fields: [
      { key: 'show_new_drop', label: 'New drop', kind: 'boolean' },
      { key: 'show_collections', label: 'Collections', kind: 'boolean' },
      { key: 'show_categories', label: 'Shop by category', kind: 'boolean' },
      { key: 'show_best_sellers', label: 'Best sellers', kind: 'boolean' },
      { key: 'show_trust', label: 'Shipping and returns highlights', kind: 'boolean' },
      { key: 'show_in_the_wild', label: 'Nerve in the wild (Instagram)', kind: 'boolean' },
      { key: 'show_newsletter', label: 'Newsletter sign-up', kind: 'boolean' },
    ],
    lists: [
      {
        key: 'new_drop_items',
        toggle: 'show_new_drop',
        label: 'New drop products',
        itemLabel: 'Product',
        max: 8,
        hint: 'No products picked: the 8 newest products show.',
        fields: PRODUCT_PICK_FIELDS,
      },
      {
        key: 'collection_items',
        toggle: 'show_collections',
        label: 'Collection tiles',
        itemLabel: 'Tile',
        max: 6,
        hint: 'No tiles: the store collections and their photos show.',
        fields: [...TILE_FIELDS, POSITION_FIELD],
      },
      {
        key: 'category_items',
        toggle: 'show_categories',
        label: 'Category tiles',
        itemLabel: 'Tile',
        max: 12,
        hint: 'No tiles: the built-in category tiles show.',
        fields: [...TILE_FIELDS, POSITION_FIELD],
      },
      {
        key: 'best_seller_items',
        toggle: 'show_best_sellers',
        label: 'Best seller products',
        itemLabel: 'Product',
        max: 8,
        hint: 'No products picked: products marked as best sellers show.',
        fields: PRODUCT_PICK_FIELDS,
      },
      {
        key: 'in_the_wild_items',
        toggle: 'show_in_the_wild',
        label: 'Instagram photos',
        itemLabel: 'Photo',
        max: 12,
        hint: 'No photos: plain tiles that open the Instagram profile show.',
        fields: [
          {
            key: 'image',
            label: 'Photo',
            kind: 'image',
            required: true,
            hint: 'Square photos look best.',
          },
          { key: 'caption', label: 'Caption', kind: 'text', max: 40 },
          {
            key: 'link',
            label: 'Post link (optional)',
            kind: 'url',
            max: 300,
            hint: 'The Instagram post. Empty: the Instagram profile from Social links.',
          },
        ],
      },
    ],
  },
  footer: {
    title: 'Footer',
    description: 'Text in the site footer.',
    fields: [
      {
        key: 'tagline',
        label: 'Tagline',
        kind: 'textarea',
        max: 200,
        hint: 'Leave empty to keep the built-in text.',
      },
    ],
  },
  contact: {
    title: 'Contact details',
    description: 'Shown in the footer and on the contact page.',
    fields: [
      { key: 'email', label: 'Support email', kind: 'email', max: 120, required: true },
      { key: 'phone', label: 'Phone', kind: 'text', max: 30 },
      {
        key: 'whatsapp',
        label: 'WhatsApp number',
        kind: 'text',
        max: 30,
        hint: 'International format, e.g. 201001234567.',
      },
      { key: 'hours', label: 'Support hours', kind: 'text', max: 80 },
    ],
  },
  social: {
    title: 'Social links',
    description: 'Footer social icons. Leave a field empty to hide that icon.',
    fields: [
      { key: 'instagram', label: 'Instagram', kind: 'url', max: 300 },
      { key: 'tiktok', label: 'TikTok', kind: 'url', max: 300 },
      { key: 'facebook', label: 'Facebook', kind: 'url', max: 300 },
    ],
  },
  faq: {
    title: 'FAQ',
    description:
      'Extra questions shown on the FAQ page after the built-in shipping, returns and sizing answers.',
    fields: [],
    lists: [
      {
        key: 'items',
        label: 'Questions',
        itemLabel: 'Question',
        max: 30,
        fields: [
          { key: 'question', label: 'Question', kind: 'text', max: 160, required: true },
          { key: 'answer', label: 'Answer', kind: 'textarea', max: 1200, required: true },
        ],
      },
    ],
  },
};

/** Site path ("/shop") or https URL; anything else (javascript:, data:, http:) is refused. */
export function safeLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v) return null;
  if (v.startsWith('/') && !v.startsWith('//')) return v;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Field-level problems for one content key (empty object = valid). */
export function validateContent(
  key: ContentKey,
  value: Record<string, unknown>,
): Record<string, string> {
  const schema = CONTENT_SCHEMAS[key];
  const errors: Record<string, string> = {};
  const enabled = value.enabled !== false;
  const check = (f: FieldDef, v: unknown, path: string) => {
    if (f.kind === 'boolean') return;
    if (f.kind === 'select') {
      if (v !== undefined && v !== '' && !f.options?.some(o => o.value === v))
        errors[path] = `${f.label}: choose one of the options.`;
      return;
    }
    const s = typeof v === 'string' ? v.trim() : '';
    if (f.required && enabled && !s) errors[path] = `${f.label} is required.`;
    else if (f.max && s.length > f.max) errors[path] = `${f.label}: ${f.max} characters at most.`;
    else if (s && (f.kind === 'link' || f.kind === 'image') && !safeLink(s))
      errors[path] = 'Use a site path (/…) or an https:// address.';
    else if (s && f.kind === 'url' && !/^https:\/\//i.test(s))
      errors[path] = 'Use an https:// address.';
    else if (s && f.kind === 'product' && !/^[a-z0-9][a-z0-9-]*$/.test(s))
      errors[path] = 'Pick a product from the list.';
    else if (s && f.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
      errors[path] = 'Enter a valid email address.';
  };
  for (const f of schema.fields) check(f, value[f.key], f.key);
  for (const list of schema.lists ?? []) {
    const items = Array.isArray(value[list.key])
      ? (value[list.key] as Record<string, unknown>[])
      : [];
    if (items.length > list.max)
      errors[list.key] = `At most ${list.max} ${list.label.toLowerCase()}.`;
    items.forEach((item, i) =>
      list.fields.forEach(f => check(f, item?.[f.key], `${list.key}.${i}.${f.key}`)),
    );
  }
  return errors;
}

/** Published content merged over the defaults (unknown keys and wrong types are ignored). */
export function mergeContent<K extends ContentKey>(key: K, raw: unknown): ContentMap[K] {
  const base = CONTENT_DEFAULTS[key] as unknown as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return CONTENT_DEFAULTS[key];
  const out: Record<string, unknown> = { ...base };
  for (const [k, def] of Object.entries(base)) {
    const v = (raw as Record<string, unknown>)[k];
    if (v === undefined || v === null) continue;
    if (typeof def === 'boolean' && typeof v === 'boolean') out[k] = v;
    else if (typeof def === 'string' && typeof v === 'string') out[k] = v;
    else if (Array.isArray(def) && Array.isArray(v))
      out[k] = v.filter(x => x && typeof x === 'object');
  }
  return out as unknown as ContentMap[K];
}

let cache: Promise<Partial<Record<ContentKey, unknown>>> | null = null;

function loadPublished(): Promise<Partial<Record<ContentKey, unknown>>> {
  if (!cache) {
    cache = (async () => {
      // No backend configured (local preview, CI): the defaults stand, no request.
      if (!isSupabaseConfigured) return {};
      const { data, error } = await supabase.from('site_content').select('key, content');
      if (error) return {};
      const out: Partial<Record<ContentKey, unknown>> = {};
      for (const row of (data ?? []) as { key: ContentKey; content: unknown }[])
        out[row.key] = row.content;
      return out;
    })().catch(() => ({}));
  }
  return cache;
}

/**
 * Storefront hook with a loaded flag: defaults first, then published content
 * (one request per page load). `ready` turns true once the published content
 * was read, or the read failed and the defaults stand, so a section whose
 * items the admin may have picked can wait instead of flashing the defaults.
 */
export function useSiteContentState<K extends ContentKey>(
  key: K,
): { value: ContentMap[K]; ready: boolean } {
  const [state, setState] = useState<{ value: ContentMap[K]; ready: boolean }>({
    value: CONTENT_DEFAULTS[key],
    ready: false,
  });
  useEffect(() => {
    let alive = true;
    void loadPublished().then(all => {
      if (!alive) return;
      setState({
        value: all[key] !== undefined ? mergeContent(key, all[key]) : CONTENT_DEFAULTS[key],
        ready: true,
      });
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return state;
}

/** Storefront hook: defaults first, then published content once loaded (one request per page load). */
export function useSiteContent<K extends ContentKey>(key: K): ContentMap[K] {
  return useSiteContentState(key).value;
}

/** Test hook: forget the cached content. */
export function resetSiteContentCache() {
  cache = null;
}
