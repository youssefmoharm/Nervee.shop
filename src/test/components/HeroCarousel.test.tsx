import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HeroCarousel, { slideCta, slides } from '../../components/home/HeroCarousel';

/**
 * Three of the four slides pointed at collections with nothing on sale, so
 * their main button opened an empty page. The button now follows the catalog.
 */

afterEach(cleanup);

const none = { categories: new Set<string>(), collectionIds: new Set<string>() };
const core = slides.find(s => s.collectionId === 'core-essentials')!;

describe('slideCta', () => {
  it('keeps a slide without a collection as it is', () => {
    expect(slideCta(slides[0], none)).toEqual({
      label: 'Shop New Drop',
      link: '/shop?category=New%20Arrivals',
      isShopAll: false,
    });
  });

  it('sends an empty collection to the shop', () => {
    expect(slideCta(core, none)).toEqual({ label: 'Shop all', link: '/shop', isShopAll: true });
  });

  it('sends to the shop while the catalog is loading', () => {
    expect(slideCta(core, undefined).link).toBe('/shop');
  });

  it('opens the collection once it has products', () => {
    const f = { categories: new Set<string>(), collectionIds: new Set(['core-essentials']) };
    expect(slideCta(core, f)).toEqual({
      label: 'Shop Core',
      link: '/collections/core-essentials',
      isShopAll: false,
    });
  });

  it('keeps the collection link if the catalog could not be read', () => {
    expect(slideCta(core, null).link).toBe('/collections/core-essentials');
  });
});

describe('HeroCarousel', () => {
  const renderHero = () =>
    render(
      <MemoryRouter>
        <HeroCarousel facets={none} />
      </MemoryRouter>,
    );

  it('shows one shop button on a slide whose collection is empty', () => {
    renderHero();
    fireEvent.click(screen.getByRole('tab', { name: /Go to slide 2/ }));
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/shop');
  });

  it('loads the slide photo from the product-images bucket without logging', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { container } = renderHero();
    const img = container.querySelector('[data-testid="hero-photo-img"]');
    expect(img?.getAttribute('src')).toContain('/product-images/slider/slide%201.jpeg');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('uses the portrait slider photo on every screen until a desktop photo exists', () => {
    const { container } = renderHero();
    expect(container.querySelectorAll('[data-testid="hero-photo"] img')).toHaveLength(1);
    expect(slides[0].mobileImage).toContain('/slider/slide%201.jpeg');
    expect(slides[0].image).toBe('');
  });

  it('shows the plain hero, not a broken image, if the photo cannot load', () => {
    const { container } = renderHero();
    fireEvent.error(container.querySelector('[data-testid="hero-photo-img"]')!);
    expect(container.querySelector('[data-testid="hero-photo-img"]')).toBeNull();
    expect(container.querySelector('[data-testid="hero-photo-fallback"]')).not.toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('shows the whole photo over a blurred fill, with no pattern overlays', () => {
    const { container } = renderHero();
    const photo = container.querySelector<HTMLImageElement>('[data-testid="hero-photo-img"]')!;
    Object.defineProperty(photo, 'naturalWidth', { value: 1080 });
    Object.defineProperty(photo, 'naturalHeight', { value: 1920 });
    fireEvent.load(photo);
    // jsdom has no layout, so the frame shape is unknown and the photo is shown whole.
    expect(photo.style.objectFit).toBe('contain');
    expect(container.querySelector('[data-testid="hero-photo-backdrop"]')).not.toBeNull();
    expect(container.querySelector('.nv-checker, .nv-checker-inv, .rotate-12')).toBeNull();
  });
});
