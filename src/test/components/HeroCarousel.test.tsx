import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HeroCarousel, { slideCta, slides } from '../../components/HeroCarousel';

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
    const img = container.querySelector('[data-testid="hero-photo"]');
    expect(img?.getAttribute('src')).toContain('/product-images/slider/slide%201.jpeg');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('falls back to the original photo if the resized one fails', () => {
    const { container } = renderHero();
    const img = container.querySelector('[data-testid="hero-photo"]')!;
    fireEvent.error(img);
    expect(container.querySelector('[data-testid="hero-photo"]')?.getAttribute('src')).toContain(
      '/storage/v1/object/public/product-images/slider/',
    );
  });

  it('shows the whole photo over a blurred fill, with no pattern overlays', () => {
    const { container } = renderHero();
    const photo = container.querySelector('[data-testid="hero-photo"]')!;
    expect(photo.className).toContain('object-contain');
    expect(photo.className).not.toContain('object-cover');
    expect(container.querySelector('[data-testid="hero-backdrop"]')).not.toBeNull();
    expect(container.querySelector('.nv-checker, .nv-checker-inv, .rotate-12')).toBeNull();
  });
});
