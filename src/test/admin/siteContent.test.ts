import { describe, expect, it } from 'vitest';
import { CONTENT_DEFAULTS, mergeContent, safeLink, validateContent } from '../../lib/siteContent';

describe('safeLink', () => {
  it('allows site paths and https URLs only', () => {
    expect(safeLink('/shop')).toBe('/shop');
    expect(safeLink('https://instagram.com/x')).toBe('https://instagram.com/x');
    expect(safeLink('//evil.example')).toBeNull();
    expect(safeLink('javascript:alert(1)')).toBeNull();
    expect(safeLink('http://plain.example')).toBeNull();
    expect(safeLink('data:text/html,hi')).toBeNull();
    expect(safeLink('')).toBeNull();
    expect(safeLink(42)).toBeNull();
  });
});

describe('validateContent', () => {
  it('requires the message only when the bar is enabled', () => {
    expect(validateContent('announcement_bar', { enabled: false, text: '' })).toEqual({});
    expect(validateContent('announcement_bar', { enabled: true, text: '' }).text).toBeDefined();
  });

  it('rejects unsafe links and long text', () => {
    const e = validateContent('announcement_bar', {
      enabled: true,
      text: 'x'.repeat(141),
      link: 'javascript:x',
    });
    expect(e.text).toContain('140');
    expect(e.link).toBeDefined();
  });

  it('checks list items and list length', () => {
    const slide = { eyebrow: 'New', description: 'Text', cta_label: 'Shop', cta_link: '/shop' };
    expect(validateContent('home_hero', { slides: [slide] })).toEqual({});
    expect(
      validateContent('home_hero', { slides: [{ ...slide, cta_link: 'ftp://x' }] })[
        'slides.0.cta_link'
      ],
    ).toBeDefined();
    expect(validateContent('home_hero', { slides: Array(7).fill(slide) }).slides).toBeDefined();
  });

  it('validates emails and https-only social URLs', () => {
    expect(validateContent('contact', { email: 'not-an-email' }).email).toBeDefined();
    expect(validateContent('social', { instagram: '/local' }).instagram).toBeDefined();
  });
});

describe('mergeContent', () => {
  it('falls back to defaults for missing or malformed content', () => {
    expect(mergeContent('footer', null)).toEqual(CONTENT_DEFAULTS.footer);
    expect(mergeContent('footer', [])).toEqual(CONTENT_DEFAULTS.footer);
  });

  it('keeps known keys of the right type and ignores the rest', () => {
    const merged = mergeContent('home_sections', {
      show_trust: false,
      show_new_drop: 'no',
      injected: true,
    });
    expect(merged.show_trust).toBe(false);
    expect(merged.show_new_drop).toBe(true);
    expect('injected' in merged).toBe(false);
  });
});

describe('responsive banner images', () => {
  const slide = {
    eyebrow: 'New',
    description: 'Text',
    cta_label: 'Shop',
    cta_link: '/shop',
  };

  it('accepts separate desktop and mobile photos and a known focus point', () => {
    expect(
      validateContent('home_hero', {
        slides: [
          {
            ...slide,
            image: 'https://x.supabase.co/a.jpg',
            mobile_image: 'https://x.supabase.co/b.jpg',
            image_position: 'top',
          },
        ],
      }),
    ).toEqual({});
  });

  it('allows either photo to be left empty', () => {
    expect(
      validateContent('home_hero', { slides: [{ ...slide, image: '', mobile_image: '' }] }),
    ).toEqual({});
  });

  it('refuses unsafe photo URLs and unknown focus values', () => {
    const errors = validateContent('home_hero', {
      slides: [{ ...slide, mobile_image: 'javascript:alert(1)', image_position: 'diagonal' }],
    });
    expect(errors['slides.0.mobile_image']).toBeDefined();
    expect(errors['slides.0.image_position']).toBeDefined();
  });

  it('keeps the built-in slider photos as the mobile versions', () => {
    for (const s of CONTENT_DEFAULTS.home_hero.slides) {
      expect(s.mobile_image).toMatch(/product-images\/slider\/slide%20\d\.jpeg$/);
      expect(s.image).toBeUndefined();
    }
  });

  it('keeps a promo banner published before the mobile field existed', () => {
    const merged = mergeContent('promo_banner', {
      enabled: true,
      title: 'Drop',
      image: 'https://x.supabase.co/a.jpg',
    });
    expect(merged.image).toBe('https://x.supabase.co/a.jpg');
    expect(merged.mobile_image).toBe('');
    expect(merged.image_position).toBe('center');
  });
});
