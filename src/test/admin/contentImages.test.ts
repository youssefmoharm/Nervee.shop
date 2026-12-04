import { describe, expect, it } from 'vitest';
import { describeImage } from '../../admin/pages/Content';

describe('describeImage', () => {
  it('labels size and shape', () => {
    expect(describeImage({ width: 1920, height: 1080 }, 'desktop')).toEqual({
      label: '1920 × 1080 px · landscape',
    });
    expect(describeImage({ width: 1080, height: 1920 }, 'mobile')).toEqual({
      label: '1080 × 1920 px · portrait',
    });
  });

  it('warns when a photo does not suit its screens', () => {
    expect(describeImage({ width: 1080, height: 1920 }, 'desktop').warning).toMatch(
      /Not landscape/,
    );
    expect(describeImage({ width: 1920, height: 1080 }, 'mobile').warning).toMatch(/Landscape/);
    expect(describeImage({ width: 1000, height: 600 }, 'desktop').warning).toMatch(/1280/);
  });
});
