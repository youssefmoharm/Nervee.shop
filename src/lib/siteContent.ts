import { useEffect, useState } from 'react';
import { supabase } from './supabase';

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
  | 'select';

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

export interface ContentSchema {
  title: string;
  description: string;
  fields: FieldDef[];
  list?: { key: string; label: string; itemLabel: string; max: number; fields: FieldDef[] };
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
export interface HomeSectionsContent {
  show_new_drop: boolean;
  show_collections: boolean;
  show_categories: boolean;
  show_best_sellers: boolean;
  show_trust: boolean;
  show_in_the_wild: boolean;
  show_newsletter: boolean;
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
    list: {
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
    description: 'Turn home page sections on or off.',
    fields: [
      { key: 'show_new_drop', label: 'New drop', kind: 'boolean' },
      { key: 'show_collections', label: 'Collections', kind: 'boolean' },
      { key: 'show_categories', label: 'Shop by category', kind: 'boolean' },
      { key: 'show_best_sellers', label: 'Best sellers', kind: 'boolean' },
      { key: 'show_trust', label: 'Shipping and returns highlights', kind: 'boolean' },
      { key: 'show_in_the_wild', label: 'Nerve in the wild (Instagram)', kind: 'boolean' },
      { key: 'show_newsletter', label: 'Newsletter sign-up', kind: 'boolean' },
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
    list: {
      key: 'items',
      label: 'Questions',
      itemLabel: 'Question',
      max: 30,
      fields: [
        { key: 'question', label: 'Question', kind: 'text', max: 160, required: true },
        { key: 'answer', label: 'Answer', kind: 'textarea', max: 1200, required: true },
      ],
    },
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
    else if (s && f.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
      errors[path] = 'Enter a valid email address.';
  };
  for (const f of schema.fields) check(f, value[f.key], f.key);
  if (schema.list) {
    const items = Array.isArray(value[schema.list.key])
      ? (value[schema.list.key] as Record<string, unknown>[])
      : [];
    if (items.length > schema.list.max)
      errors[schema.list.key] = `At most ${schema.list.max} ${schema.list.label.toLowerCase()}.`;
    items.forEach((item, i) =>
      schema.list!.fields.forEach(f => check(f, item[f.key], `${schema.list!.key}.${i}.${f.key}`)),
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

/** Storefront hook: defaults first, then published content once loaded (one request per page load). */
export function useSiteContent<K extends ContentKey>(key: K): ContentMap[K] {
  const [value, setValue] = useState<ContentMap[K]>(CONTENT_DEFAULTS[key]);
  useEffect(() => {
    let alive = true;
    void loadPublished().then(all => {
      if (alive && all[key] !== undefined) setValue(mergeContent(key, all[key]));
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return value;
}

/** Test hook: forget the cached content. */
export function resetSiteContentCache() {
  cache = null;
}
