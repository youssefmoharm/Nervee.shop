import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
vi.mock('../../services/variantImageService', () => ({
  // Stand-in for the image optimiser so the retry of the original is visible.
  optimizedUrl: (url: string, w: number) =>
    url.includes('/no-opt/') ? url : `/_vercel/image?url=${encodeURIComponent(url)}&w=${w}`,
  optimizedSrcSet: (url: string) =>
    url.includes('/no-opt/')
      ? undefined
      : `/_vercel/image?url=${encodeURIComponent(url)}&w=640 640w`,
}));

import ResponsiveImage, {
  MOBILE_MEDIA,
  chooseFit,
  resolveVariants,
  toObjectPosition,
} from '../../components/ui/ResponsiveImage';

const originalMatchMedia = window.matchMedia;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
});

/** Pretend the screen matches MOBILE_MEDIA (or not); returns a way to flip it. */
function screenIs(mobile: boolean) {
  const listeners = new Set<() => void>();
  const mq = {
    matches: mobile,
    media: MOBILE_MEDIA,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (q: string) =>
      (q === MOBILE_MEDIA ? mq : { ...mq, matches: false }) as unknown as MediaQueryList,
  });
  return (next: boolean) => {
    mq.matches = next;
    act(() => listeners.forEach(fn => fn()));
  };
}

const imgSrc = (c: HTMLElement) => decodeURIComponent(c.querySelector('img')!.getAttribute('src')!);

const DESKTOP = 'https://abc.supabase.co/storage/v1/object/public/content-images/site/wide.jpg';
const MOBILE = 'https://abc.supabase.co/storage/v1/object/public/content-images/site/tall.jpg';

function loadAs(img: HTMLImageElement, width: number, height: number) {
  Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
  fireEvent.load(img);
}

describe('resolveVariants', () => {
  it('uses each photo for its own screens', () => {
    expect(resolveVariants(DESKTOP, MOBILE)).toEqual({
      desktop: DESKTOP,
      mobile: MOBILE,
      desktopIsFallback: false,
      mobileIsFallback: false,
    });
  });

  it('lets one photo stand in for a missing one', () => {
    expect(resolveVariants('', MOBILE)).toMatchObject({
      desktop: MOBILE,
      mobile: MOBILE,
      desktopIsFallback: true,
    });
    expect(resolveVariants(DESKTOP, null)).toMatchObject({
      desktop: DESKTOP,
      mobile: DESKTOP,
      mobileIsFallback: true,
    });
    expect(resolveVariants(' ', undefined).desktop).toBe('');
  });
});

describe('chooseFit', () => {
  it('fills the frame when the shapes nearly match', () => {
    expect(chooseFit({ width: 1920, height: 1080 }, { width: 1920, height: 1080 })).toBe('cover');
    // 16:9 photo on a 16:10 laptop hero crops ~10%.
    expect(chooseFit({ width: 1920, height: 1080 }, { width: 1440, height: 900 })).toBe('cover');
    // 9:16 photo on a 375×667 phone.
    expect(chooseFit({ width: 1080, height: 1920 }, { width: 375, height: 667 })).toBe('cover');
  });

  it('shows the photo whole when filling would crop a lot', () => {
    // 9:16 photo on a 390×844 phone would lose 18% of its width.
    expect(chooseFit({ width: 1080, height: 1920 }, { width: 390, height: 844 })).toBe('contain');
    // Portrait photo on a desktop screen.
    expect(chooseFit({ width: 1080, height: 1920 }, { width: 1440, height: 900 })).toBe('contain');
    // Unknown sizes never crop.
    expect(chooseFit({ width: 0, height: 0 }, { width: 100, height: 100 })).toBe('contain');
  });
});

describe('toObjectPosition', () => {
  it('maps admin focus values and ignores anything else', () => {
    expect(toObjectPosition('top')).toBe('center top');
    expect(toObjectPosition('right')).toBe('right center');
    expect(toObjectPosition('javascript:alert(1)')).toBe('center');
    expect(toObjectPosition(undefined, 'left center')).toBe('left center');
  });
});

describe('ResponsiveImage', () => {
  it('gives phones the portrait photo and wider screens the landscape one, one file each', () => {
    const resize = screenIs(true);
    const { container } = render(
      <ResponsiveImage desktopSrc={DESKTOP} mobileSrc={MOBILE} alt="New season" />,
    );
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(imgSrc(container)).toContain('tall.jpg');
    expect(container.innerHTML).not.toContain('wide.jpg');
    expect(container.querySelector('img')).toHaveAttribute('alt', 'New season');
    resize(false);
    expect(imgSrc(container)).toContain('wide.jpg');
    expect(container.innerHTML).not.toContain('tall.jpg');
  });

  it('uses one photo everywhere when only one exists', () => {
    screenIs(false);
    const { container } = render(<ResponsiveImage mobileSrc={MOBILE} alt="" />);
    expect(imgSrc(container)).toContain('tall.jpg');
  });

  it('lazy-loads by default and loads hero photos eagerly with high priority', () => {
    const { container, rerender } = render(<ResponsiveImage desktopSrc={DESKTOP} alt="" />);
    let img = container.querySelector('img')!;
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).not.toHaveAttribute('fetchpriority');
    rerender(<ResponsiveImage desktopSrc={DESKTOP} alt="" priority />);
    img = container.querySelector('img')!;
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveAttribute('fetchpriority', 'high');
  });

  it('stays invisible until loaded, then never stretches', () => {
    const { container } = render(<ResponsiveImage desktopSrc={DESKTOP} alt="" />);
    const img = container.querySelector('img')!;
    expect(img.className).toContain('opacity-0');
    loadAs(img, 1920, 1080);
    expect(img.className).toContain('opacity-100');
    expect(['cover', 'contain']).toContain(img.style.objectFit);
  });

  it('fills a frame of the same shape and keeps the chosen focus', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 1600,
      height: 900,
    } as DOMRect);
    const { container, getByTestId } = render(
      <ResponsiveImage desktopSrc={DESKTOP} alt="" position="center top" />,
    );
    const img = container.querySelector('img')!;
    loadAs(img, 1920, 1080);
    expect(img.style.objectFit).toBe('cover');
    expect(img.style.objectPosition).toBe('center top');
    expect(getByTestId('responsive-image')).toHaveAttribute('data-fit', 'cover');
    expect(container.querySelector('[data-testid="responsive-image-backdrop"]')).toBeNull();
  });

  it('shows a portrait photo whole on a wide frame, over a blurred copy', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 1440,
      height: 900,
    } as DOMRect);
    const { container } = render(<ResponsiveImage mobileSrc={MOBILE} alt="" />);
    const img = container.querySelector('img')!;
    loadAs(img, 1080, 1920);
    expect(img.style.objectFit).toBe('contain');
    expect(container.querySelector('[data-testid="responsive-image-backdrop"]')).not.toBeNull();
  });

  it('honours a fixed fit', () => {
    const { container } = render(<ResponsiveImage desktopSrc={DESKTOP} alt="" fit="cover" />);
    expect(container.querySelector('img')!.style.objectFit).toBe('cover');
  });

  it('retries the original file, then shows the fallback', () => {
    screenIs(false);
    const { container, getByText } = render(
      <ResponsiveImage desktopSrc={DESKTOP} alt="" fallback={<span>NERVE</span>} />,
    );
    expect(container.querySelector('img')!.getAttribute('src')).toContain('/_vercel/image');
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')!.getAttribute('src')).toBe(DESKTOP);
    expect(container.querySelector('img')).not.toHaveAttribute('srcset');
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(getByText('NERVE')).toBeInTheDocument();
  });

  it('renders the fallback when there is no photo', () => {
    const { getByTestId } = render(
      <ResponsiveImage desktopSrc="" mobileSrc={null} alt="" testId="banner" />,
    );
    expect(getByTestId('banner-fallback')).toBeInTheDocument();
  });

  it('can be pinned to one version for admin previews', () => {
    const { container } = render(
      <ResponsiveImage desktopSrc={DESKTOP} mobileSrc={MOBILE} alt="" forceVariant="mobile" />,
    );
    expect(imgSrc(container)).toContain('tall.jpg');
  });
});
